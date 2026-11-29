'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {CycleStore,status,progress,sharedProjectId}=require('../src/ba-independent-cycle-store');
const {QUESTIONS}=require('../src/ba-discovery');
const clone=x=>structuredClone(x);
function fixture(){
 let next=0;const pages=new Map(),files=new Map();
 const io={
  async createPage({spaceId,title,bodyHtml}){
   if([...pages.values()].some(x=>x.title===title))throw Error('duplicate title');
   const id=String(++next),page={id,spaceId:String(spaceId),title,status:'current',version:{number:1},body:{storage:{value:bodyHtml}}};
   pages.set(id,page);return clone(page);
  },
  async readPage(id){const p=pages.get(String(id));if(!p)throw Error('missing page');return clone(p);},
  async updatePage({pageId,title,bodyHtml,version}){
   const p=pages.get(pageId);if(p.version.number!==version)throw Error('Confluence version conflict');
   p.title=title;p.body.storage.value=bodyHtml;p.version.number++;return clone(p);
  },
  async listPages(space){return [...pages.values()].filter(p=>p.spaceId===space).map(clone);},
  async attachments(id){return [...(files.get(id)||new Map()).keys()].map(title=>({id:title,title}));},
  async upload(id,title,bytes){if(!files.has(id))files.set(id,new Map());files.get(id).set(title,Buffer.from(bytes));return {id:title,title};},
  async download(id,entry){return Buffer.from(files.get(id).get(entry.title));}
 };
 const store=(actor,projectId='demo',spaceId='1')=>new CycleStore({projectId,spaceId,identity:async()=>({me:actor,scope:'jira-confluence'}),...io});
 return {store,pages,files,io};
}
const bytes=Buffer.from('verified source document');
const answers=Object.fromEntries(QUESTIONS.map(([key])=>[key,key==='questions'?'NONE':'Source-backed '+key]));
const requirement={title:'Person names',objective:'Maintain names',scope:'Create and edit person names',acceptanceCriteria:'Saved names are visible',features:[]};
test('ten analysts can create cycles concurrently; the same analyst can own multiple unfinished cycles',async()=>{
 const {store}=fixture();
 const rows=await Promise.all(Array.from({length:10},(_,i)=>store('ba-'+i).create()));
 const another=await store('ba-0').create();
 assert.equal(new Set([...rows,another].map(r=>r.state.id)).size,11);
 assert.ok(rows.every(r=>r.revision===1&&status(r.state)==='Upload'));
 const list=await store('ba-0').list();
 assert.equal(list.rows.length,11);assert.equal(list.rows.filter(r=>r.mine).length,2);
 assert.equal(list.errors.length,0);
});
test('source, discovery, confirmed review and generated requirements are isolated by cycle',async()=>{
 const {store,files}=fixture(),a=store('a'),b=store('b');
 let x=await a.create();const y=await b.create();
 x=await a.attach(x.pageId,x.revision,'requirements.pdf',bytes);
 assert.equal(x.state.source.checksum,crypto.createHash('sha256').update(bytes).digest('hex'));
 assert.deepEqual(await a.original(x),bytes);
 assert.equal(files.has(y.pageId),false);
 x=await a.save(x.pageId,x.revision,'discovery',{answers});
 x=await a.save(x.pageId,x.revision,'review',{text:'Reviewed source-backed requirements.'});
 assert.equal(status(x.state),'Confirm AI Review');
 await assert.rejects(a.save(x.pageId,x.revision,'generate',{requirements:[requirement]}),/Confirm/);
 x=await a.save(x.pageId,x.revision,'confirm-review');
 x=await a.save(x.pageId,x.revision,'generate',{requirements:[requirement]});
 assert.equal(progress(x.state),75);
 assert.equal(x.state.requirements[0].id,x.state.id+'/R-001');
 assert.deepEqual((await b.read(y.pageId)).state,y.state);
 x=await a.save(x.pageId,x.revision,'discovery',{answers:{...answers,scope:'Revised scope'}});
 assert.equal(x.state.review,null);assert.deepEqual(x.state.requirements,[]);
});
test('stale writers and unauthorized users cannot change an independent cycle',async()=>{
 const {store}=fixture(),a=store('a'),b=store('b');
 let x=await a.create();const y=await b.create();
 await assert.rejects(b.attach(x.pageId,x.revision,'wrong.pdf',bytes),/Read-only/);
 x=await a.attach(x.pageId,x.revision,'correct.pdf',bytes);
 const stale=x.revision;
 await a.save(x.pageId,stale,'discovery',{answers});
 await assert.rejects(a.save(x.pageId,stale,'discovery',{answers:{}}),/changed/);
 await assert.rejects(b.save(x.pageId,stale+1,'discovery',{answers:{}}),/Read-only/);
 assert.deepEqual((await b.read(y.pageId)).state,y.state);
 await assert.rejects(store('a','different-project').read(x.pageId),/identity/);
});
test('pending transfers affect only the selected cycle and rejection, cancellation and acceptance are explicit',async()=>{
 const {store}=fixture(),a=store('a'),b=store('b'),c=store('c');
 let x=await a.create(),y=await a.create();
 x=await a.save(x.pageId,x.revision,'transfer',{to:'b',eligible:true});
 await assert.rejects(a.attach(x.pageId,x.revision,'source.pdf',bytes),/pending/);
 y=await a.attach(y.pageId,y.revision,'source.pdf',bytes);
 assert.ok(y.state.source);
 await assert.rejects(c.save(x.pageId,x.revision,'accept',{eligible:true}),/cannot respond/);
 await assert.rejects(b.save(x.pageId,x.revision,'accept',{eligible:false}),/verified Business Analyst/);
 x=await b.save(x.pageId,x.revision,'reject');
 assert.equal(x.state.ownerId,'a');assert.equal(x.state.transfer,null);
 x=await a.save(x.pageId,x.revision,'transfer',{to:'b',eligible:true});
 x=await a.save(x.pageId,x.revision,'cancel');
 assert.equal(x.state.transfer,null);
 x=await a.save(x.pageId,x.revision,'transfer',{to:'b',eligible:true});
 x=await b.save(x.pageId,x.revision,'accept',{eligible:true});
 assert.equal(x.state.ownerId,'b');
 await assert.rejects(a.attach(x.pageId,x.revision,'source.pdf',bytes),/Read-only/);
 x=await b.attach(x.pageId,x.revision,'source.pdf',bytes);assert.ok(x.state.source);
});
test('one malformed page is isolated from the valid worklist; a restart recovers saved remote state',async()=>{
 const {store,pages}=fixture(),a=store('a');
 let x=await a.create();const y=await a.create();
 x=await a.attach(x.pageId,x.revision,'source.pdf',bytes);
 pages.get(y.pageId).body.storage.value='broken state';
 const reopened=store('a');
 assert.deepEqual((await reopened.read(x.pageId)).state,x.state);
 const list=await reopened.list();assert.equal(list.rows.length,1);assert.equal(list.errors.length,1);
});
test('two simultaneous writes to the same cycle permit only one Confluence revision update',async()=>{
 const {store}=fixture(),a=store('a');
 let x=await a.create();x=await a.attach(x.pageId,x.revision,'source.pdf',bytes);
 const results=await Promise.allSettled([a.save(x.pageId,x.revision,'discovery',{answers}),a.save(x.pageId,x.revision,'discovery',{answers:{...answers,scope:'Other edit'}})]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 assert.equal(results.filter(r=>r.status==='rejected').length,1);
});
test('cached or offline account cannot create, and failed attachment verification preserves the blank cycle',async()=>{
 const {store,io}=fixture();
 const offline=new CycleStore({projectId:'demo',spaceId:'1',identity:async()=>({me:'a',scope:'jira-confluence',cached:true}),...io});
 await assert.rejects(offline.create(),/live verified/);
 const a=store('a'),x=await a.create();
 const corrupt=new CycleStore({projectId:'demo',spaceId:'1',identity:async()=>({me:'a',scope:'jira-confluence'}),...io,download:async()=>Buffer.from('different data')});
 await assert.rejects(corrupt.attach(x.pageId,x.revision,'source.pdf',bytes),/verified/);
 assert.equal((await a.read(x.pageId)).state.source,null);
});

test('shared scope is independent of local project names and isolates different remote projects and spaces',()=>{
 const scope=sharedProjectId('https://demo.atlassian.net','101','https://demo.atlassian.net/wiki','202');
 assert.equal(scope,sharedProjectId('https://DEMO.atlassian.net/','101','https://demo.atlassian.net/wiki/','202'));
 assert.notEqual(scope,sharedProjectId('https://demo.atlassian.net','102','https://demo.atlassian.net/wiki','202'));
 assert.notEqual(scope,sharedProjectId('https://demo.atlassian.net','101','https://demo.atlassian.net/wiki','203'));
 assert.notEqual(scope,sharedProjectId('https://other.atlassian.net','101','https://demo.atlassian.net/wiki','202'));
 assert.throws(()=>sharedProjectId('https://demo.atlassian.net','TC','https://demo.atlassian.net/wiki','202'),/numeric/);
});
test('replacing one BR source preserves its verified original and does not modify another cycle',async()=>{
 const {store,files}=fixture(),a=store('a'),b=store('b');
 let x=await a.create();const y=await b.create();
 x=await a.attach(x.pageId,x.revision,'old.pdf',bytes);
 const old=x.state.source;
 x=await a.save(x.pageId,x.revision,'discovery',{answers});
 await assert.rejects(a.attach(x.pageId,x.revision,'same.pdf',bytes,'a',{replace:true}),/identical bytes/);
 await assert.rejects(b.attach(x.pageId,x.revision,'other.pdf',Buffer.from('new verified document'),'b',{replace:true}),/Read-only/);
 x=await a.attach(x.pageId,x.revision,'updated.pdf',Buffer.from('updated verified document'),'a',{replace:true});
 assert.equal(x.state.sourceHistory[0].checksum,old.checksum);
 assert.deepEqual(files.get(x.pageId).get(old.attachment),bytes);
 assert.equal(x.state.review,null);
 assert.equal(Object.values(x.state.answers).some(Boolean),false);
 assert.deepEqual((await b.read(y.pageId)).state,y.state);
});
