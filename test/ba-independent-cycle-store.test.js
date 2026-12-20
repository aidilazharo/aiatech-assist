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
 assert.equal(status(x.state),'Finalize AI draft review');
 await assert.rejects(a.save(x.pageId,x.revision,'generate',{requirements:[requirement]}),/Confirm/);
 x=await a.save(x.pageId,x.revision,'complete-ai-review');
 assert.equal(x.state.review.confirmationSource,'automated-draft-review');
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

test('requirement identity survives regeneration and reordering without recycling changed content',async()=>{
 const {store}=fixture(),a=store('a');
 let x=await a.create();x=await a.attach(x.pageId,x.revision,'source.pdf',bytes);
 x=await a.save(x.pageId,x.revision,'discovery',{answers});
 x=await a.save(x.pageId,x.revision,'review',{text:'Reviewed'});x=await a.save(x.pageId,x.revision,'confirm-review');
 const second={...requirement,title:'Search names'};
 x=await a.save(x.pageId,x.revision,'generate',{requirements:[requirement,second]});
 const [firstId,secondId]=x.state.requirements.map(r=>r.id);
 await assert.rejects(a.save(x.pageId,x.revision,'generate',{requirements:[second,requirement]}),/already checkpointed/);
 assert.deepEqual((await a.read(x.pageId)).state.requirements.map(r=>r.id),[firstId,secondId]);
 x=await a.save(x.pageId,x.revision,'review',{text:'Reviewed for regeneration'});
 x=await a.save(x.pageId,x.revision,'confirm-review');
 x=await a.save(x.pageId,x.revision,'generate',{requirements:[second,requirement]});
 assert.deepEqual(x.state.requirements.map(r=>r.id),[secondId,firstId]);
 x=await a.save(x.pageId,x.revision,'discovery',{answers:{...answers,scope:'Updated scope'}});
 x=await a.save(x.pageId,x.revision,'review',{text:'Reviewed changes'});x=await a.save(x.pageId,x.revision,'confirm-review');
 await assert.rejects(a.save(x.pageId,x.revision,'generate',{requirements:[second,second]}),/Duplicate identical/);
 x=await a.save(x.pageId,x.revision,'generate',{requirements:[second,{...requirement,scope:'Changed scope'}]});
 assert.deepEqual(x.state.requirements.map(r=>r.id),[secondId,x.state.id+'/R-003']);
});
test('owner may archive and restore a draft without deleting evidence or affecting another cycle',async()=>{
 const {store}=fixture(),a=store('a'),b=store('b');
 let x=await a.create();const y=await b.create();x=await a.attach(x.pageId,x.revision,'source.pdf',bytes);
 await assert.rejects(b.save(x.pageId,x.revision,'archive'),/Read-only/);
 x=await a.save(x.pageId,x.revision,'archive');
 assert.equal(status(x.state),'Archived draft');
 assert.deepEqual(await a.original(x),bytes);
 await assert.rejects(a.save(x.pageId,x.revision,'discovery',{answers}),/archived/);
 await assert.rejects(b.save(x.pageId,x.revision,'restore'),/Only the owner/);
 x=await a.save(x.pageId,x.revision,'restore');assert.equal(x.state.archivedAt,undefined);
 assert.equal(status(x.state),'Discovery');assert.deepEqual((await b.read(y.pageId)).state,y.state);
});
test('explicit owner-confirmed migration renames the original page and preserves attachments and discovery',async()=>{
 const {store,pages}=fixture(),legacy=store('a'),shared=store('a','shared-'+'a'.repeat(40)),foreign=store('b','shared-'+'a'.repeat(40));
 let x=await legacy.create();x=await legacy.attach(x.pageId,x.revision,'source.pdf',bytes);
 x=await legacy.save(x.pageId,x.revision,'discovery',{answers});
 await assert.rejects(shared.migrateFrom(legacy,x.pageId,x.revision,{expectedActor:'a'}),/Confirmed/);
 await assert.rejects(foreign.migrateFrom(store('b'),x.pageId,x.revision,{confirmed:true,expectedActor:'b'}),/Read-only/);
 const migrated=await shared.migrateFrom(legacy,x.pageId,x.revision,{confirmed:true,expectedActor:'a'});
 assert.equal(migrated.pageId,x.pageId);assert.equal(migrated.state.id,x.state.id);
 assert.equal(migrated.state.migratedFrom,'demo');assert.equal(migrated.state.ownerId,'a');
 assert.deepEqual(migrated.state.answers,x.state.answers);assert.deepEqual(await shared.original(migrated),bytes);
 assert.equal(pages.size,1);assert.equal((await legacy.list()).rows.length,0);
 assert.equal((await shared.list()).rows.length,1);
});

test('non-overlapping manual discovery edits merge, same-answer and concurrent review conflicts fail closed',async()=>{
 const {store}=fixture(),a=store('a');let x=await a.create();
 x=await a.attach(x.pageId,x.revision,'source.pdf',bytes);
 const base=x,keys=QUESTIONS.filter(([k])=>k!=='questions').map(([k])=>k);
 const patch=(row,key,value)=>({key,value,previousValue:row.state.answers[key],sourceChecksum:row.state.source.checksum,sourceHistoryLength:(row.state.sourceHistory||[]).length,baseUnreviewed:!row.state.review&&!row.state.requirements.length});
 x=await a.editAnswer(x.pageId,base.revision,patch(base,keys[0],'First answer'),'a');
 x=await a.editAnswer(x.pageId,base.revision,patch(base,keys[1],'Second answer'),'a');
 assert.equal(x.state.answers[keys[0]],'First answer');assert.equal(x.state.answers[keys[1]],'Second answer');
 await assert.rejects(a.editAnswer(x.pageId,base.revision,patch(base,keys[0],'Conflicting answer'),'a'),/selected answer changed/);
 x=await a.save(x.pageId,x.revision,'discovery',{answers});const beforeReview=x;
 x=await a.save(x.pageId,x.revision,'review',{text:'Concurrent review'});
 await assert.rejects(a.editAnswer(x.pageId,beforeReview.revision,patch(beforeReview,keys[0],'Stale edit'),'a'),/review or BR revision changed/);
 assert.equal((await a.read(x.pageId)).state.review.text,'Concurrent review');
});

test('logical Jira preview and approval are isolated, revision-bound and never publish',async()=>{
 const preview=require('../src/ba-independent-jira-preview');
 const {store}=fixture(),a=store('a'),b=store('b');
 let x=await a.create();const y=await b.create();
 x=await a.attach(x.pageId,x.revision,'source.pdf',bytes);
 x=await a.save(x.pageId,x.revision,'discovery',{answers});
 x=await a.save(x.pageId,x.revision,'review',{text:'Reviewed'});
 x=await a.save(x.pageId,x.revision,'confirm-review');
 x=await a.save(x.pageId,x.revision,'generate',{requirements:[requirement]});
 const plan=preview.prepare(x.state);
 assert.equal(plan.assessment.eligible,true);
 assert.equal(plan.items[0].path,x.state.requirements[0].id);
 assert.match(plan.items[0].marker,/^atgv-[a-f0-9]{24}$/);
 assert.match(preview.markdown(x.state,plan),/not published/);
 await assert.rejects(a.save(x.pageId,x.revision,'approve-jira-plan',{binding:plan.binding,warningsAccepted:true}),/stale/);
 await assert.rejects(b.save(x.pageId,x.revision,'prepare-jira',{binding:plan.binding}),/Read-only/);
 x=await a.save(x.pageId,x.revision,'prepare-jira',{binding:plan.binding});
 assert.equal(progress(x.state),85);
 await assert.rejects(a.save(x.pageId,x.revision,'approve-jira-plan',{binding:plan.binding}),/acknowledge/);
 x=await a.save(x.pageId,x.revision,'approve-jira-plan',{binding:plan.binding,warningsAccepted:true});
 assert.equal(progress(x.state),90);
 assert.equal(status(x.state),'Jira plan approved · publication pending');
 assert.deepEqual((await b.read(y.pageId)).state,y.state);
 x=await a.save(x.pageId,x.revision,'discovery',{answers:{...answers,scope:'New scope'}});
 assert.equal(x.state.jiraPlan,undefined);assert.equal(x.state.jiraPlanApproval,undefined);
});
test('logical Jira preview rejects duplicate child paths',()=>{
 const preview=require('../src/ba-independent-jira-preview');
 const feature={id:'F-001',title:'Feature',description:'Feature description',stories:[]};
 const state={projectId:'demo',id:'BR-DRAFT-test',ownerId:'a',source:{checksum:'a'.repeat(64)},answers,review:{confirmed:true},requirements:[{...requirement,id:'BR-DRAFT-test/R-001',features:[feature,feature]}]};
 const plan=preview.prepare(state);
 assert.equal(plan.assessment.eligible,false);
 assert.ok(plan.assessment.errors.some(x=>/Duplicate/.test(x.problem)));
});

 test('independent Jira preflight evidence persists, rejects stale or foreign results and invalidates on transfer',async()=>{
 const {store,pages}=fixture(),a=store('a'),b=store('b'),preview=require('../src/ba-independent-jira-preview');
 let x=await a.create();x=await a.attach(x.pageId,x.revision,'source.pdf',bytes);
 x=await a.save(x.pageId,x.revision,'discovery',{answers});
 x=await a.save(x.pageId,x.revision,'review',{text:'Reviewed source-backed requirements.'});
 x=await a.save(x.pageId,x.revision,'confirm-review');
 x=await a.save(x.pageId,x.revision,'generate',{requirements:[requirement]});
 const plan=preview.prepare(x.state);
 x=await a.save(x.pageId,x.revision,'prepare-jira',{binding:plan.binding});
 x=await a.save(x.pageId,x.revision,'approve-jira-plan',{binding:plan.binding,warningsAccepted:true});
 const report={binding:plan.binding,actor:'a',projectId:'101',projectKey:'DEMO',checkedAt:new Date().toISOString(),checksPassed:true,publicationEnabled:false,errors:[],rows:plan.items.map(i=>({path:i.path,marker:i.marker,parent:i.parent,kind:i.kind,issueTypeId:'1',issueType:'Epic',subtask:false,schema:{},fields:[],blocking:[],existing:[]}))};
 await assert.rejects(b.save(x.pageId,x.revision,'record-jira-preflight',{report}),/Read-only/);
 await assert.rejects(a.save(x.pageId,x.revision,'record-jira-preflight',{report:{...report,checkedAt:'2000-01-01T00:00:00.000Z'}}),/fresh/);
 await assert.rejects(a.save(x.pageId,x.revision,'record-jira-preflight',{report:{...report,rows:report.rows.map(r=>({...r,existing:[{}]}))}}),/candidate/);
 x=await a.save(x.pageId,x.revision,'record-jira-preflight',{report});
 assert.equal(x.state.publicationIntent.status,'prepared-only');
 assert.equal((await a.read(x.pageId)).state.publicationIntent.fingerprint,x.state.publicationIntent.fingerprint);
 assert.equal(status(x.state),'Jira preflight saved · publication pending');
 // Reproduce the deletion error: an intact saved preflight whose logical plan
 // no longer matches its old approval must not hold an unpublished draft hostage.
 const {removeOverviewRecord}=require('../src/ba-independent-cycle-workspace');
 const {body}=require('../src/ba-independent-cycle-store');
 const page=pages.get(x.pageId);
 page.body.storage.value=body({...x.state,review:{...x.state.review,text:'Updated review after old preflight'}});
 await assert.rejects(a.startPublicationJournal(x.pageId,x.revision,{expectedActor:'a',verifyReservations:()=>assert.fail('stale approval cannot start a journal')}),/current approved Jira plan/);
 await assert.rejects(removeOverviewRecord({store:a,actor:'b',request:{pageId:x.pageId,id:x.state.id,revision:x.revision},confirm:()=>assert.fail('not owner')}),/Read-only/);
 const staleArchived=await removeOverviewRecord({store:a,actor:'a',request:{pageId:x.pageId,id:x.state.id,revision:x.revision},
  confirm:async()=>true,deletePublished:()=>assert.fail('unpublished archive must never touch Jira')});
 assert.equal(staleArchived.archived,true);
 const archived=await a.read(x.pageId);
 assert.equal(archived.state.publicationJournal,undefined);
 assert.equal(archived.state.publicationIntent.fingerprint,x.state.publicationIntent.fingerprint);
 assert.deepEqual(await a.original(archived),bytes);
 // Restore the test's valid snapshot before checking the ordinary archive path.
 page.body.storage.value=body(x.state);
 page.version.number=x.revision;
 const savedIntent=clone(x.state.publicationIntent);
 x=await a.save(x.pageId,x.revision,'archive-overview');
 assert.ok(x.state.archivedAt);assert.deepEqual((await a.read(x.pageId)).state.publicationIntent,savedIntent);
 assert.throws(()=>preview.prepare(x.state),/Restore the draft/);
 assert.throws(()=>require('../src/ba-independent-publication-intent').prepare(x.state,report,'a'),/Restore the draft/);
 assert.equal(preview.prepare(x.state,{validateArchived:true}).binding,plan.binding);
 x=await a.save(x.pageId,x.revision,'restore');assert.deepEqual(x.state.publicationIntent,savedIntent);
 x=await a.save(x.pageId,x.revision,'transfer',{to:'b',eligible:true});
 assert.equal(x.state.publicationIntent,undefined);
});

test('durable journal persists exact transitions and blocks edits or stale writers',async()=>{
 const {store}=fixture(),a=store('a'),b=store('b'),preview=require('../src/ba-independent-jira-preview');
 let x=await a.create();x=await a.attach(x.pageId,x.revision,'source.pdf',bytes);
 x=await a.save(x.pageId,x.revision,'discovery',{answers});
 x=await a.save(x.pageId,x.revision,'review',{text:'Reviewed source-backed requirements.'});
 x=await a.save(x.pageId,x.revision,'confirm-review');
 x=await a.save(x.pageId,x.revision,'generate',{requirements:[requirement]});
 const plan=preview.prepare(x.state);
 x=await a.save(x.pageId,x.revision,'prepare-jira',{binding:plan.binding});
 x=await a.save(x.pageId,x.revision,'approve-jira-plan',{binding:plan.binding,warningsAccepted:true});
 const report={binding:plan.binding,actor:'a',projectId:'101',projectKey:'DEMO',checkedAt:new Date().toISOString(),checksPassed:true,publicationEnabled:false,errors:[],rows:plan.items.map(i=>({path:i.path,marker:i.marker,parent:i.parent,kind:i.kind,issueTypeId:'1',issueType:'Epic',subtask:false,schema:{},fields:[],blocking:[],existing:[]}))};
 x=await a.save(x.pageId,x.revision,'record-jira-preflight',{report});
 const verifyReservations=async({roots})=>roots.map(root=>({root,brId:'BR-021'}));
 await assert.rejects(b.startPublicationJournal(x.pageId,x.revision,{expectedActor:'a',verifyReservations}),/host/);
 x=await a.startPublicationJournal(x.pageId,x.revision,{expectedActor:'a',verifyReservations});
 const root=plan.items[0].path,attemptId='attempt-0000000001',rev=x.revision;
 await assert.rejects(a.save(x.pageId,rev,'transfer',{to:'b',eligible:true}),/journal exists/);
 x=await a.advancePublicationJournal(x.pageId,rev,{expectedActor:'a',action:'begin',path:root,attemptId});
 assert.equal((await a.read(x.pageId)).state.publicationJournal.items[0].status,'in-flight');
 await assert.rejects(a.advancePublicationJournal(x.pageId,rev,{expectedActor:'a',action:'begin',path:root,attemptId}),/revision/);
 x=await a.advancePublicationJournal(x.pageId,x.revision,{expectedActor:'a',action:'uncertain',path:root,attemptId});
 await assert.rejects(a.save(x.pageId,x.revision,'archive-overview'),/require verified Jira deletion/);
 await assert.rejects(a.save(x.pageId,x.revision,'archive-published-deleted',{
  fingerprint:x.state.publicationJournal.fingerprint,verifiedUnavailable:false
 }),/Verified published Jira deletion evidence required/);
 assert.deepEqual(await a.read(x.pageId),x);
 await assert.rejects(a.advancePublicationJournal(x.pageId,rev,{expectedActor:'a',action:'begin',path:root,attemptId}),/ownership or revision/);
 await assert.rejects(a.advancePublicationJournal(x.pageId,x.revision,{expectedActor:'a',action:'begin',path:root,attemptId}),/already attempted/);
 await assert.rejects(a.advancePublicationJournal(x.pageId,x.revision,{expectedActor:'a',action:'confirm',path:root,attemptId}),/verification required/);
 x=await a.advancePublicationJournal(x.pageId,x.revision,{expectedActor:'a',action:'confirm',path:root,attemptId,verifyIssue:async()=>({verified:true,attemptId,projectId:'101',reporterId:'a',issueTypeId:'1',key:'DEMO-21',markers:[plan.items[0].marker],parentKey:''})});
 assert.equal((await a.read(x.pageId)).state.publicationJournal.items[0].key,'DEMO-21');
 // Complete the same publication, then exercise the actual versioned store
 // with a whole-document transfer and unchanged original publication evidence.
 for(const [i,item] of x.state.publicationJournal.items.entries()){
  if(item.status==='confirmed')continue;
  const attemptId='attempt-transfer-'+String(i).padStart(6,'0');
  x=await a.advancePublicationJournal(x.pageId,x.revision,{expectedActor:'a',action:'begin',path:item.path,attemptId});
  const parent=x.state.publicationJournal.items.find(r=>r.path===item.parent);
  x=await a.advancePublicationJournal(x.pageId,x.revision,{expectedActor:'a',action:'confirm',path:item.path,attemptId,verifyIssue:async()=>({verified:true,attemptId,projectId:'101',reporterId:'a',issueTypeId:item.issueTypeId,key:'DEMO-'+(100+i),markers:[item.marker],parentKey:parent?.key||''})});
 }
 const snapshot=clone(x.state);
 await assert.rejects(b.save(x.pageId,x.revision,'transfer',{to:'a',eligible:true}),/current owner/);
 x=await a.save(x.pageId,x.revision,'transfer',{to:'b',eligible:true});
 await assert.rejects(b.save(x.pageId,x.revision,'accept',{eligible:true,reportersVerified:true}),/Verify all/);
 x=await b.save(x.pageId,x.revision,'reject');
 assert.equal(x.state.ownerId,'a');
 x=await a.save(x.pageId,x.revision,'transfer',{to:'b',eligible:true});
 x=await a.save(x.pageId,x.revision,'cancel');
 x=await a.save(x.pageId,x.revision,'transfer',{to:'b',eligible:true});
 x=await b.save(x.pageId,x.revision,'begin-transfer-acceptance',{eligible:true});
 await assert.rejects(a.save(x.pageId,x.revision,'cancel'),/synchronizing/);
 await assert.rejects(b.save(x.pageId,x.revision,'accept',{eligible:true}),/Verify all/);
 x=await b.save(x.pageId,x.revision,'accept',{eligible:true,reportersVerified:true});
 assert.equal(x.state.ownerId,'b');assert.equal(x.state.createdBy,'a');assert.equal(x.state.transfer,null);
 for(const key of ['requirements','source','jiraPlan','jiraPlanApproval','publicationIntent','publicationJournal'])assert.deepEqual(x.state[key],snapshot[key]);
 assert.equal((await b.read(x.pageId)).state.ownerId,'b');
 await assert.rejects(a.save(x.pageId,x.revision,'transfer',{to:'b',eligible:true}),/current owner/);
 x=await b.save(x.pageId,x.revision,'transfer',{to:'a',eligible:true});
 assert.equal(x.state.transfer.to,'a');
});

test('automatic empty BR cleanup archives only untouched owned records and preserves attached or started drafts',async()=>{
 const {store,io}=fixture(),a=store('a'),b=store('b');
 const empty=await a.create(),foreign=await b.create(),uploading=await a.create(),started=await a.create(),transfer=await a.create();
 await io.upload(uploading.pageId,'source-pending.pdf',bytes);
 await a.attach(started.pageId,started.revision,'source.pdf',bytes);
 await a.save(transfer.pageId,transfer.revision,'transfer',{to:'b',eligible:true});
 assert.equal(await a.archiveEmpty(empty,'a',{minAgeMs:120000}),null);
 assert.equal(await a.archiveEmpty(foreign,'a'),null);
 assert.equal(await a.archiveEmpty(uploading,'a'),null);
 assert.equal(await a.archiveEmpty(started,'a'),null);
 assert.equal(await a.archiveEmpty(transfer,'a'),null);
 const archived=await a.archiveEmpty(empty,'a');
 assert.ok(archived.state.archivedAt);
 assert.equal(archived.state.history.at(-1).action,'auto-archive-empty');
 assert.equal((await a.read(foreign.pageId)).state.archivedAt,undefined);
 assert.equal((await a.read(started.pageId)).state.archivedAt,undefined);
 assert.equal((await a.read(uploading.pageId)).state.archivedAt,undefined);
});

test('local preparation synchronizes in one version-checked write and cannot approve publication',async()=>{
 const {store}=fixture(),a=store('a'),b=store('b');
 let row=await a.create();row=await a.attach(row.pageId,row.revision,'source.pdf',bytes);
 const base=row.revision,sourceChecksum=row.state.source.checksum;
 const actions=[{action:'discovery',payload:{answers}},{action:'review',payload:{text:'Reviewed source.'}},{action:'complete-ai-review',payload:{}},{action:'generate',payload:{requirements:[requirement]}}];
 const payload={sourceChecksum,actions,preparePlan:false};
 await assert.rejects(b.syncPreparation(row.pageId,base,payload,'b'),/Read-only/);
 await assert.rejects(a.syncPreparation(row.pageId,base,{...payload,actions:[{action:'archive',payload:{}}]},'a'),/action order/);
 assert.equal((await a.read(row.pageId)).revision,base);
 const saved=await a.syncPreparation(row.pageId,base,payload,'a');
 assert.equal(saved.revision,base+1);
 assert.equal(saved.state.requirements.length,1);
 assert.equal(saved.state.review.confirmed,true);
 assert.ok(!saved.state.jiraPlanApproval&&!saved.state.publicationJournal);
 await assert.rejects(a.syncPreparation(row.pageId,base,payload,'a'),/Remote BR changed/);
 assert.equal((await a.read(row.pageId)).revision,base+1);
});

test('stale decision binding does not hide a saved BR and only safe drafts can be recovered',async()=>{
 const {store,pages}=fixture(),a=store('a'),b=store('b');
 const {body}=require('../src/ba-independent-cycle-store');
 let x=await a.create();x=await a.attach(x.pageId,x.revision,'source.pdf',bytes);
 x=await a.save(x.pageId,x.revision,'discovery',{answers:{...answers,questions:'Who approves?'}});
 const stale={...x.state,decisionDraft:{binding:'f'.repeat(64)}};
 pages.get(x.pageId).body.storage.value=body(stale);
 await assert.rejects(a.read(x.pageId),/Stale generalized/);
 const visible=await a.readForView(x.pageId);assert.equal(visible.decisionRecovery,true);assert.deepEqual(visible.state.answers,stale.answers);
 assert.equal((await a.list({viewOnly:true})).rows.length,1);
 await assert.rejects(b.recoverDecisionDraft(x.pageId,x.revision,'b'),/not writable/);
 const saved=await a.recoverDecisionDraft(x.pageId,x.revision,'a');
 assert.equal(saved.state.decisionDraft,undefined);assert.deepEqual(saved.state.answers,stale.answers);assert.deepEqual(await a.original(saved),bytes);
});
test('historical key ordering validates only identical decision evidence',()=>{
 const g=require('../src/ba-discovery-decision-resolution');
 const current={...answers,questions:'Who approves?'};
 const reordered=Object.fromEntries(Object.entries(current).reverse());
 assert.equal(g.matchesBinding(reordered,g.binding(current)),true);
 assert.equal(g.matchesBinding({...reordered,scope:'Changed'},g.binding(current)),false);
});

// Recovery removal must not rehash requirements or enable normal writes.
test('identity mismatch is removable only through the verified owner archive path',async()=>{
 const {store,pages}=fixture(),a=store('a'),b=store('b');
 let x=await a.create();const other=await a.create();
 x=await a.attach(x.pageId,x.revision,'requirements.pdf',bytes);
 x=await a.save(x.pageId,x.revision,'discovery',{answers});
 x=await a.save(x.pageId,x.revision,'review',{text:'Reviewed source-backed requirements.'});
 x=await a.save(x.pageId,x.revision,'complete-ai-review');
 x=await a.save(x.pageId,x.revision,'generate',{requirements:[requirement]});
 const damaged=clone(x.state);damaged.requirementIdentities[0].hash='0'.repeat(64);
 pages.get(x.pageId).body.storage.value=require('../src/ba-independent-cycle-store').body(damaged);
 await assert.rejects(a.read(x.pageId),/Current requirement identity/);
 await assert.rejects(a.save(x.pageId,x.revision,'archive-overview',{},'a'),/Current requirement identity/);
 const list=await a.list({viewOnly:true,recoveryOverview:true});
 const recovery=list.rows.find(r=>r.pageId===x.pageId);assert.equal(recovery.identityRecovery,true);assert.equal(list.errors.length,0);
 await assert.rejects(b.archiveIdentityMismatch(x.pageId,x.revision,'b',x.state.id),/Read-only/);
 await assert.rejects(a.archiveIdentityMismatch(x.pageId,x.revision+1,'a',x.state.id),/changed/);
 await assert.rejects(a.archiveIdentityMismatch(x.pageId,x.revision,'a',other.state.id),/changed/);
 const saved=await a.archiveIdentityMismatch(x.pageId,x.revision,'a',x.state.id);
 assert.equal(saved.state.identityMismatchArchive.actor,'a');assert.deepEqual(saved.state.requirementIdentities,damaged.requirementIdentities);
 assert.deepEqual(saved.state.requirements,damaged.requirements);assert.deepEqual(await a.original(saved),bytes);
 assert.deepEqual((await a.read(other.pageId)).state,other.state);
 await assert.rejects(a.save(x.pageId,saved.revision,'restore',{},'a'),/cannot be restored/);
});

test('overview archives a mismatched published recovery row without rewriting its Jira evidence',async()=>{
 const {store,pages}=fixture(),a=store('a'),b=store('b'),preview=require('../src/ba-independent-jira-preview');
 const {body}=require('../src/ba-independent-cycle-store');
 const {removeOverviewRecord,overviewRows,publishedInventory}=require('../src/ba-independent-cycle-workspace');
 let row=await a.create();
 row=await a.attach(row.pageId,row.revision,'source.pdf',bytes);
 row=await a.save(row.pageId,row.revision,'discovery',{answers});
 row=await a.save(row.pageId,row.revision,'review',{text:'Reviewed'});
 row=await a.save(row.pageId,row.revision,'confirm-review');
 row=await a.save(row.pageId,row.revision,'generate',{requirements:[requirement]});
 const plan=preview.prepare(row.state);
 row=await a.save(row.pageId,row.revision,'prepare-jira',{binding:plan.binding});
 row=await a.save(row.pageId,row.revision,'approve-jira-plan',{binding:plan.binding,warningsAccepted:true});
 const [root]=plan.items;
 const report={binding:plan.binding,actor:'a',projectId:'101',projectKey:'DEMO',checkedAt:new Date().toISOString(),checksPassed:true,publicationEnabled:false,errors:[],rows:[{path:root.path,marker:root.marker,parent:null,kind:'Epic',issueTypeId:'1',issueType:'Epic',subtask:false,schema:{},fields:[],blocking:[],existing:[]}]};
 row=await a.save(row.pageId,row.revision,'record-jira-preflight',{report});
 row=await a.startPublicationJournal(row.pageId,row.revision,{expectedActor:'a',verifyReservations:async()=>[{root:root.path,brId:'BR-021'}]});
 const attemptId='attempt-recovery-0001',path=root.path;
 row=await a.advancePublicationJournal(row.pageId,row.revision,{expectedActor:'a',action:'begin',path,attemptId});
 row=await a.advancePublicationJournal(row.pageId,row.revision,{expectedActor:'a',action:'confirm',path,attemptId,verifyIssue:async()=>({verified:true,attemptId,projectId:'101',reporterId:'a',issueTypeId:'1',key:'DEMO-21',markers:[root.marker],parentKey:''})});
 const damaged=clone(row.state);
 damaged.requirements[0].title='Different title no longer matching the saved plan and history';
 const page=pages.get(row.pageId);
 page.body.storage.value=body(damaged);
 const request={pageId:row.pageId,id:row.state.id,revision:row.revision};
 const opts={request,store:a,actor:'a',confirm:async message=>{assert.match(message,/no Jira issue will be deleted/);return true;},deletePublished:()=>assert.fail('recovery archive must not call Jira deletion')};
 assert.equal((await a.readForRemoval(row.pageId)).identityRecovery,true);
 await assert.rejects(removeOverviewRecord({...opts,store:b,actor:'b'}),/Read-only/);
 await assert.rejects(removeOverviewRecord({...opts,request:{...request,revision:request.revision-1}}),/changed/);
 page.body.storage.value=body({...damaged,publicationIntent:{...damaged.publicationIntent,fingerprint:'0'.repeat(64)}});
 await assert.rejects(removeOverviewRecord(opts),/fingerprint mismatch/);
 page.body.storage.value=body(damaged);
 const result=await removeOverviewRecord(opts);
 assert.deepEqual(result,{archived:true,recoveryArchived:true,pageId:row.pageId});
 const saved=await a.read(row.pageId);
 assert.equal(saved.revision,row.revision+1);
 assert.equal(saved.state.identityMismatchArchive.actor,'a');
 assert.deepEqual(saved.state.requirements,damaged.requirements);
 assert.deepEqual(saved.state.publicationIntent,damaged.publicationIntent);
 assert.deepEqual(saved.state.publicationJournal,damaged.publicationJournal);
 assert.deepEqual(await a.original(saved),bytes);
 assert.equal(overviewRows([saved],'a').length,0);
 const inventory=publishedInventory([saved],[],'101','DEMO');
 assert.equal(inventory.incomplete,true);
 assert.deepEqual(inventory.roots,[]);
 await assert.rejects(a.save(row.pageId,saved.revision,'restore',{},'a'),/cannot be restored/);
 await assert.rejects(a.advancePublicationJournal(row.pageId,saved.revision,{expectedActor:'a',action:'begin',path,attemptId}),/ownership or revision/);
});

test('Grill verifies a delayed Confluence read-back without repeating the write',async()=>{
 const {store,io}=fixture(),owner=store('owner');
 let row=await owner.create();
 row=await owner.attach(row.pageId,row.revision,'requirements.pdf',bytes);
 let stale,writes=0;
 const lagged=new CycleStore({...io,projectId:'demo',spaceId:'1',identity:async()=>({me:'owner',scope:'jira-confluence'}),
  async updatePage(args){writes++;stale=await io.readPage(args.pageId);return io.updatePage(args);},
  async readPage(id){if(stale){const page=stale;stale=null;return page;}return io.readPage(id);}
 });
 const saved=await lagged.save(row.pageId,row.revision,'grill-questions',{sourceChecksum:row.state.source.checksum,questions:[{key:'scope',question:'Who can approve?'}]},'owner');
 assert.equal(writes,1);
 assert.equal(saved.revision,row.revision+1);
 assert.equal(saved.state.grill.questions[0].question,'Who can approve?');
});

test('Grill tolerates JSON key ordering but refuses changed saved content',async()=>{
 const {store,pages,io}=fixture(),owner=store('owner');
 let row=await owner.create();
 row=await owner.attach(row.pageId,row.revision,'requirements.pdf',bytes);
 const body=require('../src/ba-independent-cycle-store').body;
 let altered=false;
 const provider=new CycleStore({...io,projectId:'demo',spaceId:'1',identity:async()=>({me:'owner',scope:'jira-confluence'}),
  async updatePage(args){
   await io.updatePage(args);
   const actual=(await owner.read(args.pageId)).state;
   if(altered)actual.grill.answers[0]='Different stored answer';
   pages.get(args.pageId).body.storage.value=body(Object.fromEntries(Object.entries(actual).reverse()));
  }
 });
 const checksum=row.state.source.checksum;
 row=await provider.save(row.pageId,row.revision,'grill-questions',{sourceChecksum:checksum,questions:[{key:'scope',question:'Who can approve?'}]},'owner');
 altered=true;
 await assert.rejects(provider.save(row.pageId,row.revision,'grill-save',{sourceChecksum:checksum,answers:['Owner approves']},'owner'),/Grill checkpoint could not be verified/);
});

test('Jira preview edits are durable, owner-only and force fresh approval of exactly the edited payload',async()=>{
 const preview=require('../src/ba-independent-jira-preview'),{planFields}=require('../src/jira-field-preflight');
 const {store}=fixture(),a=store('a'),other=store('other');
 let x=await a.create();
 x=await a.attach(x.pageId,x.revision,'source.pdf',bytes);
 x=await a.save(x.pageId,x.revision,'discovery',{answers});
 x=await a.save(x.pageId,x.revision,'review',{text:'Reviewed'});
 x=await a.save(x.pageId,x.revision,'confirm-review');
 x=await a.save(x.pageId,x.revision,'generate',{requirements:[requirement]});
 const first=preview.prepare(x.state);
 x=await a.save(x.pageId,x.revision,'prepare-jira',{binding:first.binding});
 assert.equal(x.state.jiraPlan.grillHandoffScope,'ba-only');
 x=await a.save(x.pageId,x.revision,'approve-jira-plan',{binding:first.binding,warningsAccepted:true});
 const edit={path:first.editorItems[0].path,summary:'Updated work item',description:'Reviewed description',acceptanceCriteria:'A verified outcome',definitionOfDone:'Evidence attached'};
 const change={binding:first.binding,edits:[edit]};
 await assert.rejects(other.save(x.pageId,x.revision,'save-jira-preview-edits',change),/Read-only/);
 await assert.rejects(a.save(x.pageId,x.revision,'save-jira-preview-edits',{...change,edits:[{...edit,parent:'another'}]}),/Invalid Jira work item edit/);
 await assert.rejects(a.save(x.pageId,x.revision,'save-jira-preview-edits',{...change,edits:[{...edit,path:'foreign'}]}),/work item changed/i);
 await assert.rejects(a.save(x.pageId,x.revision,'save-jira-preview-edits',{...change,edits:[{...edit,summary:'X'.repeat(254)}]}),/blockers/);
 x=await a.save(x.pageId,x.revision,'save-jira-preview-edits',change);
 x=await a.read(x.pageId);
 const revised=preview.prepare(x.state);
 assert.notEqual(revised.binding,first.binding);
 assert.equal(revised.binding,x.state.jiraPlan.binding);
 assert.equal(x.state.jiraPlan.grillHandoffScope,'ba-only');
 assert.equal(x.state.jiraPlanApproval,undefined);assert.equal(x.state.publicationIntent,undefined);assert.equal(x.state.publicationJournal,undefined);
 assert.equal(revised.items[0].title,edit.path+': '+edit.summary);
 assert.equal(revised.items[0].marker,first.items[0].marker);
 assert.equal(revised.items[0].parent,null);
 const payload=planFields(revised.items[0],[{id:'description',name:'Description'}],{approvedBR:x.state.requirements[0]});
 assert.deepEqual(payload.blocking,[]);
 for(const text of [edit.description,edit.acceptanceCriteria,edit.definitionOfDone])assert.ok(payload.description.includes(text));
 await assert.rejects(a.save(x.pageId,x.revision,'approve-jira-plan',{binding:first.binding,warningsAccepted:true}),/stale/);
 await assert.rejects(a.save(x.pageId,x.revision,'save-jira-preview-edits',change),/preview changed/);
 x=await a.save(x.pageId,x.revision,'discovery',{answers:{...answers,scope:'New scope'}});
 assert.equal(x.state.jiraPreviewEdits,undefined);
});

async function preparedDecisionDraft(a,open=true){
 const decision=require('../src/ba-discovery-decision-resolution'),jira=require('../src/ba-independent-jira-preview');
 let x=await a.create();
 x=await a.attach(x.pageId,x.revision,'requirements.pdf',bytes);
 const evidence={...answers,questions:'Who approves?'};
 x=await a.save(x.pageId,x.revision,'discovery',{answers:evidence});
 if(open)x=await a.save(x.pageId,x.revision,'generalize-decisions',{answers:evidence,decisionDraft:{binding:decision.binding(evidence)}});
 else x=await a.save(x.pageId,x.revision,'discovery',{answers});
 x=await a.save(x.pageId,x.revision,'review',{text:'Verified saved requirements.'});
 x=await a.save(x.pageId,x.revision,'complete-ai-review');
 x=await a.save(x.pageId,x.revision,'generate',{requirements:[requirement]});
 const plan=jira.prepare(x.state);
 x=await a.save(x.pageId,x.revision,'prepare-jira',{binding:plan.binding});
 const fields=plan.editorItems[0];
 return a.save(x.pageId,x.revision,'save-jira-preview-edits',{binding:plan.binding,edits:[{path:fields.path,summary:'Edited title',description:fields.description,acceptanceCriteria:fields.acceptanceCriteria,definitionOfDone:fields.definitionOfDone}]});
}
test('recover stale decision for a prepared BR only when its exact plan proves the current evidence',async()=>{
 const {store,pages}=fixture(),a=store('a'),b=store('b');
 const {body}=require('../src/ba-independent-cycle-store');
 const x=await preparedDecisionDraft(a);
 const page=pages.get(x.pageId);
 page.body.storage.value=body({...x.state,decisionDraft:{binding:'f'.repeat(64)}});
 assert.equal((await a.readForView(x.pageId)).decisionRecovery,true);
 await assert.rejects(b.recoverDecisionDraft(x.pageId,x.revision,'b'),/not writable/);
 const recovery=await a.recoverDecisionDraft(x.pageId,x.revision,'a');
 assert.equal(recovery.revision,x.revision+1);
 for(const field of ['source','answers','review','requirements','jiraPreviewEdits','jiraPlan','decisionDraft']){
  assert.deepEqual(recovery.state[field],x.state[field]);
 }
 assert.equal(recovery.state.jiraPlanApproval,undefined);
 assert.equal(recovery.state.publicationJournal,undefined);
});
test('changed answers block stale repair, but unchanged approved evidence survives it',async()=>{
 const {store,pages}=fixture(),a=store('a');
 const {body}=require('../src/ba-independent-cycle-store');
 let x=await preparedDecisionDraft(a);
 let page=pages.get(x.pageId);
 page.body.storage.value=body({...x.state,answers:{...x.state.answers,scope:'Changed scope'}});
 assert.equal((await a.recoverDecisionDraft(x.pageId,x.revision,'a')).decisionRecovery,true);
 assert.equal(page.version.number,x.revision);
 page.body.storage.value=body(x.state);
 x=await a.save(x.pageId,x.revision,'approve-jira-plan',{binding:x.state.jiraPlan.binding,warningsAccepted:true});
 const plan=require('../src/ba-independent-jira-preview').prepare(x.state);
 const report={binding:plan.binding,actor:'a',projectId:'101',projectKey:'DEMO',checkedAt:new Date().toISOString(),checksPassed:true,publicationEnabled:false,errors:[],rows:plan.items.map(i=>({path:i.path,marker:i.marker,parent:i.parent,kind:i.kind,issueTypeId:'1',issueType:'Epic',subtask:false,schema:{},fields:[],blocking:[],existing:[]}))};
 x=await a.save(x.pageId,x.revision,'record-jira-preflight',{report});
 const verifyReservations=async({roots})=>roots.map(root=>({root,brId:'BR-021'}));
 x=await a.startPublicationJournal(x.pageId,x.revision,{expectedActor:'a',verifyReservations});
 x=await a.advancePublicationJournal(x.pageId,x.revision,{expectedActor:'a',action:'begin',path:plan.items[0].path,attemptId:'recovery-attempt-01'});
 page.body.storage.value=body({...x.state,decisionDraft:{binding:'f'.repeat(64)}});
 assert.equal((await a.recoverDecisionDraft(x.pageId,x.revision,'a',{expectedBinding:'e'.repeat(64)})).decisionRecovery,true);
 assert.equal(page.version.number,x.revision);
 const recovered=await a.recoverDecisionDraft(x.pageId,x.revision,'a',{expectedBinding:plan.binding});
 assert.equal(recovered.revision,x.revision+1);
 assert.equal(recovered.decisionRecovery,undefined);
 for(const field of ['decisionDraft','answers','requirements','requirementIdentities','jiraPlan','jiraPlanApproval','publicationIntent','publicationJournal'])
  assert.deepEqual(recovered.state[field],x.state[field]);
 assert.equal(recovered.state.publicationJournal.items[0].status,'in-flight');
});

test('stale decision recovery reopens a 60% draft without accepting its old review confirmation',async()=>{
 const {store,pages}=fixture(),a=store('a');
 const {body}=require('../src/ba-independent-cycle-store');
 const g=require('../src/ba-discovery-decision-resolution');
 let x=await a.create();x=await a.attach(x.pageId,x.revision,'requirements.sources.txt',bytes);
 const unresolved={...answers,questions:'Who approves?'};
 x=await a.save(x.pageId,x.revision,'discovery',{answers:unresolved});
 x=await a.save(x.pageId,x.revision,'generalize-decisions',{answers:unresolved,decisionDraft:{binding:g.binding(unresolved)}});
 x=await a.save(x.pageId,x.revision,'review',{text:'Keep this saved review.'});
 x=await a.save(x.pageId,x.revision,'complete-ai-review');
 assert.equal(progress(x.state),60);
 pages.get(x.pageId).body.storage.value=body({...x.state,decisionDraft:{binding:'f'.repeat(64)}});
 const result=await a.recoverDecisionDraft(x.pageId,x.revision,'a');
 assert.equal(result.decisionRecovery,undefined);
 assert.equal(result.state.decisionDraft,undefined);
 assert.deepEqual(result.state.answers,x.state.answers);
 assert.equal(result.state.review.text,x.state.review.text);
 assert.equal(result.state.review.confirmed,false);
 assert.equal(result.state.review.confirmedAt,undefined);
 assert.equal(result.state.review.confirmationSource,undefined);
 await assert.rejects(a.save(result.pageId,result.revision,'complete-ai-review'),/generalized decisions/);
 assert.equal(result.state.jiraPlan,undefined);
 assert.deepEqual(await a.original(result),bytes);
});

test('pre-upgrade Jira handoff reconstructs the exact prepared payload without rewriting it',async()=>{
 const preview=require('../src/ba-independent-jira-preview'),{body}=require('../src/ba-independent-cycle-store');
 const {store,pages}=fixture(),a=store('a');
 let row=await a.create();
 row=await a.attach(row.pageId,row.revision,'source.pdf',bytes);
 row=await a.save(row.pageId,row.revision,'discovery',{answers});
 row=await a.save(row.pageId,row.revision,'review',{text:'Reviewed'});
 row=await a.save(row.pageId,row.revision,'confirm-review');
 row=await a.save(row.pageId,row.revision,'generate',{requirements:[requirement]});
 const old={...row.state,jiraRoleCoverageVersion:3,grill:{sourceChecksum:row.state.source.checksum,completed:true,questions:[],answers:[],deferred:[{key:'scope',question:'Which API endpoint is required?',roleId:'software-developer'},{key:'scope',question:'Which font family is required?',roleId:'business-analyst'}]}};
 const drafted=preview.prepare(old);
 const historical=preview.prepare({...old,jiraPlan:{}},{preserveSaved:true});
 assert.notEqual(historical.binding,drafted.binding);
 assert.match(historical.items[0].description,/Which API endpoint/);
 assert.match(historical.items[0].description,/\[business-analyst\] Which font family/);
 assert.doesNotMatch(drafted.items[0].description,/Which API endpoint|Which font family/);
 old.jiraPlan={binding:historical.binding,preparedBy:'a',itemCount:historical.items.length,at:new Date().toISOString()};
 pages.get(row.pageId).body.storage.value=body(old);
 const reloaded=await a.read(row.pageId);
 assert.deepEqual(preview.prepare(reloaded.state,{preserveSaved:true}),historical);
 assert.deepEqual(preview.prepare(reloaded.state),drafted);
 await assert.rejects(a.save(row.pageId,row.revision,'approve-jira-plan',{binding:drafted.binding,warningsAccepted:true}),/stale/);
 await assert.rejects(a.save(row.pageId,row.revision,'approve-jira-plan',{binding:historical.binding,warningsAccepted:true}),/stale/);
 const updated=await a.save(row.pageId,row.revision,'prepare-jira',{binding:drafted.binding});
 assert.equal(updated.state.jiraRoleCoverageVersion,preview.BA_SCOPE_VERSION);
 const approved=await a.save(row.pageId,updated.revision,'approve-jira-plan',{binding:drafted.binding,warningsAccepted:true});
 assert.equal(approved.state.jiraPlanApproval.binding,drafted.binding);
});

test('new Jira plan hashes ignore JSON key order and historical approved hashes remain verifiable',async()=>{
 const preview=require('../src/ba-independent-jira-preview');
 const crypto=require('node:crypto');
 const {store}=fixture(),a=store('a'),row=await preparedDecisionDraft(a);
 const state=row.state,plan=preview.prepare(state);
 const reverse=(value)=>Array.isArray(value)?value.map(reverse):value&&typeof value==='object'?
  Object.fromEntries(Object.entries(value).reverse().map(([key,item])=>[key,reverse(item)])):value;
 assert.equal(preview.prepare(reverse(state)).binding,plan.binding);
 assert.notEqual(preview.prepare({...state,answers:{...state.answers,scope:'Materially changed'}}).binding,plan.binding);
 const legacy=crypto.createHash('sha256').update(JSON.stringify({
  schema:1,projectId:state.projectId,cycleId:state.id,ownerId:state.ownerId,source:state.source,answers:state.answers,
  review:state.review,requirements:state.requirements,items:plan.items,warnings:plan.assessment.warnings
 })).digest('hex');
 assert.notEqual(legacy,plan.binding);
 assert.equal(preview.prepare({...state,jiraPlan:{...state.jiraPlan,binding:legacy}}).binding,legacy);
});

test('legacy requirement hashes survive reordered nested fields and Jira placement',async()=>{
 const {store,pages}=fixture(),a=store('a');
 let x=await a.create();x=await a.attach(x.pageId,x.revision,'source.pdf',bytes);
 x=await a.save(x.pageId,x.revision,'discovery',{answers});
 x=await a.save(x.pageId,x.revision,'review',{text:'Reviewed source.'});
 x=await a.save(x.pageId,x.revision,'complete-ai-review');
 x=await a.save(x.pageId,x.revision,'generate',{requirements:[{...requirement,jiraPlacement:'Existing Epic',features:[{title:'Profile',description:'Manage profile',stories:[]}]}]});
 const legacy=structuredClone(x.state);
 const {id,title,objective,scope,acceptanceCriteria,features,jiraPlacement}=legacy.requirements[0];
 const oldOrder={title,objective,scope,acceptanceCriteria,features,jiraPlacement};
 const oldHash=crypto.createHash('sha256').update(JSON.stringify(oldOrder)).digest('hex');
 legacy.requirementIdentities[0].hash=oldHash;
 legacy.requirements[0]={id,...Object.fromEntries(Object.entries(oldOrder).reverse())};
 legacy.requirements[0].features=features.map(feature=>Object.fromEntries(Object.entries(feature).reverse()));
 const page=pages.get(x.pageId);
 page.body.storage.value=require('../src/ba-independent-cycle-store').body(legacy);
 const read=await a.read(x.pageId);
 assert.equal(read.state.requirementIdentities[0].hash,oldHash);
 assert.equal(read.state.requirements[0].jiraPlacement,'Existing Epic');
 const altered=structuredClone(legacy);altered.requirements[0].scope='Different scope';
 page.body.storage.value=require('../src/ba-independent-cycle-store').body(altered);
 await assert.rejects(a.read(x.pageId),{code:'ATGV_REQUIREMENT_IDENTITY_MISMATCH'});
});
test('new requirement identities use a stable recursive JSON order',async()=>{
 const {store}=fixture(),a=store('a');
 let x=await a.create();x=await a.attach(x.pageId,x.revision,'source.pdf',bytes);
 x=await a.save(x.pageId,x.revision,'discovery',{answers});
 x=await a.save(x.pageId,x.revision,'review',{text:'Reviewed source.'});
 x=await a.save(x.pageId,x.revision,'complete-ai-review');
 x=await a.save(x.pageId,x.revision,'generate',{requirements:[requirement]});
 const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
 const {id,...content}=x.state.requirements[0];
 assert.equal(x.state.requirementIdentities[0].hash,crypto.createHash('sha256').update(JSON.stringify(canonical(content))).digest('hex'));
});
test('owned unpublished mismatches can be recovered without rewriting historical identities',async()=>{
 const records=require('../src/ba-independent-cycle-store');
 const {store,pages}=fixture(),a=store('a');
 let x=await preparedDecisionDraft(a);
 const original=structuredClone(x.state),changed=structuredClone(x.state);
 changed.requirements[0].scope='Updated scope after saving';
 pages.get(x.pageId).body.storage.value=records.body(changed);
 const broken=await a.readForDraftRecovery(x.pageId);
 assert.equal(broken.identityRecovery,true);
 assert.equal(records.canRecoverUnpublishedHistory(broken,'a'),true);
 assert.equal(records.canRecoverUnpublishedHistory(broken,'other'),false);
 for(const field of ['publicationIntent','publicationJournal','transfer','archivedAt']){
  const protectedRow=structuredClone(broken);protectedRow.state[field]={};
  assert.equal(records.canRecoverUnpublishedHistory(protectedRow,'a'),false);
 }
 await assert.rejects(store('other').recoverUnpublishedHistory(broken,'other',()=>{}),/cannot be recovered/);
 await assert.rejects(a.recoverUnpublishedHistory({...broken,revision:broken.revision+1},'a',()=>{}),/changed/);
 const recovered=await a.recoverUnpublishedHistory(broken,'a',()=>{});
 assert.ok(!recovered.identityRecovery);
 assert.deepEqual(recovered.state.requirementIdentities.slice(0,original.requirementIdentities.length),original.requirementIdentities);
 assert.notEqual(recovered.state.requirements[0].id,original.requirements[0].id);
 assert.equal(recovered.state.requirements[0].scope,'Updated scope after saving');
 assert.equal(recovered.state.jiraPlanApproval,undefined);
 assert.equal(recovered.state.jiraPlan,undefined);
 assert.equal(recovered.state.history.at(-1).action,'recover-unpublished-requirement-history');
 assert.deepEqual((await a.read(x.pageId)).state,recovered.state);
});
