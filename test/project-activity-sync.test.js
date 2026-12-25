'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {ProjectActivitySync,projectKey,pageTitle,empty,encode,decode,merge,contextText}=require('../src/project-activity-sync');

const cfg={get:key=>({
 'jira.baseUrl':'https://example.atlassian.net',
 'confluence.baseUrl':'https://example.atlassian.net/wiki',
 'confluence.spaceKey':'TEST',
 'jira.email':'ba@example.com',
 'jira.projectKey':'TC'
}[key]||'')};
function harness(){
 let saved=null,version=0,createCount=0,writeCount=0,conflicts=0;
 const request=async(url,options={})=>{
  if(url.endsWith('/rest/api/3/myself'))return {accountId:'account-abc',displayName:'Verified BA'};
  if(url.includes('/rest/api/3/search/jql'))return {issues:[
   {key:'TC-100',fields:{status:{name:'In Progress',statusCategory:{key:'indeterminate'}},summary:'Implement API',assignee:{displayName:'Developer A'},updated:'2026-11-21T10:00:00Z'}},
   {key:'WRONG-8',fields:{status:{name:'In Progress',statusCategory:{key:'indeterminate'}},summary:'Other project'}}
  ]};
  if(url.includes('/api/v2/pages?'))return {results:saved?[{id:'55',title:pageTitle('TC'),status:'current'}]:[]};
  if(url.includes('/api/v2/pages/55?'))return {id:'55',spaceId:'10',title:pageTitle('TC'),
   version:{number:version},body:{storage:{value:saved}}};
  if(options.method==='POST'&&url.endsWith('/api/v2/pages')){
   if(saved)throw Error('HTTP 409 duplicate page');
   createCount++;saved=options.data.body.value;version=1;return {id:'55'};
  }
  if(options.method==='PUT'&&url.endsWith('/api/v2/pages/55')){
   writeCount++;
   if(conflicts){conflicts--;throw Error('HTTP 409 concurrent update');}
   if(options.data.version.number!==version+1)throw Error('HTTP 409 version conflict');
   saved=options.data.body.value;version++;return {id:'55'};
  }
  throw Error('Unexpected request '+url);
 };
 const store=()=>new ProjectActivitySync({config:cfg,token:'test-token',project:'TC',request,
  spaceProvider:async()=>({id:'10',key:'TEST'})});
 return {store,request,get saved(){return saved;},get createCount(){return createCount;},
  get writeCount(){return writeCount;},setConflict:n=>{conflicts=n;}};
}
test('validates scoped project identity and refuses forged Confluence page marker',()=>{
 assert.equal(projectKey('tc'),'TC');
 assert.throws(()=>projectKey('TC; DELETE'),/valid Jira project key/);
 assert.throws(()=>decode('<p>external content</p>','TC'),/not an ATGV-managed/);
 const page=encode(empty('TC'));
 assert.deepEqual(decode(page,'TC'),empty('TC'));
 assert.throws(()=>decode(page,'OTHER'),/identity or schema mismatch/);
});
test('activity merge is idempotent and tracks verified actor metadata',()=>{
 const initial=empty('TC');
 const events=[{type:'br_changed',subject:'BR-001',status:'draft',title:'New BR',revision:'v1',role:'business-analyst'}];
 const first=merge(initial,events,{id:'account-abc',name:'Verified BA'},'2026-11-21T10:00:00Z');
 assert.equal(first.changed,1);
 assert.equal(first.state.records['BR-001'].actorId,'account-abc');
 const again=merge(first.state,events,{id:'account-abc',name:'Verified BA'},'2026-11-21T10:01:00Z');
 assert.equal(again.changed,0);
 assert.equal(again.state.events.length,1);
});
test('creates one project page, retries 409 conflicts and retains all role updates',async()=>{
 const mock=harness(),a=mock.store(),b=mock.store();
 await a.append({type:'br_changed',subject:'BR-001',status:'draft',title:'Payment rules',revision:'r1',role:'business-analyst'});
 assert.equal(mock.createCount,1);
 mock.setConflict(1);
 await b.append({type:'development_started',subject:'TC-100',status:'started',title:'Implement API',revision:'feature/TC-100',role:'software-developer'});
 assert.ok(mock.writeCount>=2);
 await a.append({type:'br_changed',subject:'BR-001',status:'draft',title:'Payment rules',revision:'r1',role:'business-analyst'});
 const activity=await b.awareness();
 assert.equal(activity.confluenceAvailable,true);
 assert.equal(activity.jiraAvailable,true);
 assert.deepEqual(activity.incompleteBRs.map(x=>x.subject),['BR-001']);
 assert.deepEqual(activity.inProgress.map(x=>x.key),['TC-100']);
 assert.equal(activity.inProgress[0].developmentConfirmed,true);
 assert.equal(activity.recentActivity.length,2);
 assert.equal(mock.createCount,1);
 assert.match(contextText(activity),/BR-001/);
});
test('does not treat Jira in-progress alone as a confirmed ATGV development start',async()=>{
 const state=await harness().store().awareness();
 assert.equal(state.confluenceAvailable,true);
 assert.equal(state.inProgress.length,1);
 assert.equal(state.inProgress[0].developmentConfirmed,false);
});
test('rejects invalid activity subjects and batches',async()=>{
 const service=harness().store();
 await assert.rejects(service.append({type:'br_changed',subject:'../../secrets',status:'draft'}),/Invalid activity subject/);
 await assert.rejects(service.appendMany([]),/Invalid project activity batch/);
});

function legacyActivityFixture(){
 const payload={schema:1,project:'TC',records:{STACK:{id:'stack-1',status:'approved',title:'custom',revision:'abc'}},events:[]};
 let page={id:'55',spaceId:'10',title:pageTitle('TC'),status:'current',version:{number:3},body:{storage:{value:'<p>Preserve team notes</p><p>ATGV_PROJECT_ACTIVITY_V1:'+Buffer.from(JSON.stringify(payload)).toString('base64')+'</p>'}}};
 let writes=0,reads=0,deny=false,changeOnSecondRead=false;
 const request=async(url,options={})=>{
  if(url.endsWith('/rest/api/3/myself')){if(deny)throw Error('HTTP 403');return {accountId:'architect',displayName:'Architect'};}
  if(url.includes('/api/v2/pages?'))return {results:[{id:'55',title:page.title,status:'current'}]};
  if(url.includes('/api/v2/pages/55?')){reads++;if(changeOnSecondRead&&reads===2)page.version.number++;return structuredClone(page);}
  if(options.method==='PUT'&&url.endsWith('/api/v2/pages/55')){writes++;assert.equal(options.data.version.number,page.version.number+1);page.version.number++;page.body.storage.value=options.data.body.value;return {};}
  throw Error('Unexpected request '+url);
 };
 return {client:new ProjectActivitySync({config:cfg,token:'test-token',project:'TC',request,spaceProvider:async()=>({id:'10',key:'TEST'})}),
  payload,get page(){return page;},get writes(){return writes;},deny:()=>{deny=true;},changeOnSecondRead:()=>{changeOnSecondRead=true;}};
}
test('legacy activity migration is explicit, preserves page content and verifies readback',async()=>{
 const f=legacyActivityFixture();
 await assert.rejects(f.client.snapshot(),{code:'ATGV_CONFLUENCE_JSON_MIGRATION_REQUIRED'});
 assert.equal(f.writes,0);
 const result=await f.client.snapshot({migrateLegacy:true});
 assert.equal(f.writes,1);assert.equal(result.page.version,4);assert.deepEqual(result.state,f.payload);
 assert.match(f.page.body.storage.value,/Preserve team notes/);assert.match(f.page.body.storage.value,/ATGV_PROJECT_ACTIVITY_V1_JSON:/);
 await f.client.snapshot({migrateLegacy:true});assert.equal(f.writes,1);
 await f.client.append({type:'br_changed',subject:'BR-001',status:'draft',title:'Test',revision:'r1',role:'business-analyst'});
 assert.equal(f.writes,2);assert.match(f.page.body.storage.value,/Preserve team notes/);
});
test('legacy migration does not overwrite changed pages or proceed after session or identity failure',async()=>{
 const changed=legacyActivityFixture();changed.changeOnSecondRead();
 await assert.rejects(changed.client.snapshot({migrateLegacy:true}),{code:'ATGV_CONFLUENCE_JSON_MIGRATION_REQUIRED'});assert.equal(changed.writes,0);
 const denied=legacyActivityFixture();denied.deny();
 await assert.rejects(denied.client.snapshot({migrateLegacy:true}),/HTTP 403/);assert.equal(denied.writes,0);
 const stopped=legacyActivityFixture();
 await assert.rejects(stopped.client.snapshot({migrateLegacy:true,check:async()=>{throw Error('Project changed');}}),/Project changed/);assert.equal(stopped.writes,0);
 const invalid=legacyActivityFixture();const payload={...invalid.payload,project:'OTHER'};
 invalid.page.body.storage.value='<p>ATGV_PROJECT_ACTIVITY_V1:'+Buffer.from(JSON.stringify(payload)).toString('base64')+'</p>';
 await assert.rejects(invalid.client.snapshot({migrateLegacy:true}),/schema or project identity/);assert.equal(invalid.writes,0);
});

test('an activity write recovers its own legacy page before synchronizing',async()=>{
 const f=legacyActivityFixture();
 await f.client.append({type:'br_changed',subject:'BR-001',status:'draft',title:'Test',revision:'r1',role:'business-analyst'});
 assert.equal(f.writes,2);assert.match(f.page.body.storage.value,/Preserve team notes/);
 assert.equal((await f.client.snapshot()).state.records['BR-001'].title,'Test');
});
