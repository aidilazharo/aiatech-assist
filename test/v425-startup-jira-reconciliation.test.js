'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {ProjectRegistry}=require('../src/projects');
const workflow=require('../src/br-workflow');
const sync=require('../src/startup-jira-reconciliation');
const cache=require('../src/jira-local-store');
const connected=require('../src/connected-sync-store');
const config={get:key=>({'jira.projectKey':'TC','jira.email':'test@example.test','jira.baseUrl':'https://example.atlassian.net'})[key]||''};
const approved=id=>({id,title:id,objective:'Goal',scope:'Scope',acceptanceCriteria:'Works',features:[],status:'approved',approvedRevision:1,approvedContent:{title:id,objective:'Goal',scope:'Scope',acceptanceCriteria:'Works',features:[]}});
async function fixture(fn,{managed=false}={}){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-startup-reconcile-'));
 try{
  if(managed){
   await fs.mkdir(path.join(root,'.atgv'));
   await fs.writeFile(path.join(root,'.atgv','atgv.workspace.json'),JSON.stringify({managedBy:'aia-my.atgv-aiatech-assist'}));
  }
  const registry=new ProjectRegistry(root);await registry.create({id:'demo',name:'Demo'});
  let state=await workflow.load(registry,'demo');
  state=await workflow.write(registry,'demo',state.revision,next=>{
   next.brs=[approved('BR-001'),approved('BR-002'),{id:'BR-003',title:'Draft',status:'draft'}];
   next.synced={'BR-001':{key:'TC-100',kind:'Epic'},'BR-001/F-1':{key:'TC-101',kind:'Feature'},'BR-002':{key:'TC-200',kind:'Epic'}};
   next.links={'BR-001':'retained evidence','BR-002':'other evidence'};
   next.jiraWorkHistory={'TC-100':{status:'Done'},'TC-101':{status:'Done'},'TC-200':{status:'To Do'}};
   next.completedCycles=[{id:'C1',requirements:[{id:'BR-001',jiraKey:'TC-100',jiraIssues:[{path:'BR-001',key:'TC-100'},{path:'BR-001/F-1',key:'TC-101'}]},{id:'BR-002',jiraKey:'TC-200',jiraIssues:[{path:'BR-002',key:'TC-200'}]}],relatedDocuments:{'BR-001':'evidence','BR-002':'other'}}];
   next.completedIndex=[{id:'BR-001',jiraKey:'TC-100'},{id:'BR-002',jiraKey:'TC-200'}];
  });
  const request=async url=>url.includes('/mypermissions')?{permissions:{BROWSE_PROJECTS:{havePermission:true}}}:url.endsWith('/myself')?{accountId:'a'}:{key:'TC',id:'101'};
  const read=available=>async(_config,_token,key)=>available.includes(key)?{key,fields:{project:{key:'TC',id:'101'}}}:Promise.reject(Error('HTTP 404 from example.atlassian.net GET /rest/api/3/issue/'+key+': not found or not visible'));
  await fn({registry,request,read});
 }finally{await fs.rm(root,{recursive:true,force:true});}
}
test('all linked Jira 404s archive the local BR and a later success restores it',()=>fixture(async({registry,request,read})=>{
 const opts={registry,projectId:'demo',config,token:'test',request};
 const missing=await sync.run({...opts,readIssue:read(['TC-200'])});
 assert.equal(missing.brsRemoved,1);assert.equal(missing.linksRemoved,0);
 assert.deepEqual(missing.register.brs.map(x=>x.id),['BR-002','BR-003']);
 assert.equal(missing.register.synced['BR-001'],undefined);
 const archive=missing.register.startupJiraReconciliation.brs['BR-001'];
 assert.equal(archive.br.approvedContent.title,'BR-001');
 assert.equal(archive.maps.synced['BR-001'].key,'TC-100');
 assert.equal(archive.maps.synced['BR-001/F-1'].key,'TC-101');
 assert.equal(archive.workHistory['TC-100'].status,'Done');
 assert.equal(missing.register.startupJiraReconciliation.verification['BR-001|TC-100'].status,'verification-required');
 assert.equal(missing.pendingVerification,2);
 const revision=missing.register.revision;
 const unchanged=await sync.run({...opts,readIssue:read(['TC-200'])});
 assert.equal(unchanged.changed,false);
 assert.equal((await workflow.load(registry,'demo')).revision,revision);
 const restored=await sync.run({...opts,readIssue:read(['TC-100','TC-101','TC-200'])});
 assert.equal(restored.verificationCleared,2);
 assert.equal(restored.brsRestored,1);
 assert.deepEqual(restored.register.startupJiraReconciliation.brs,{});
 assert.deepEqual(restored.register.startupJiraReconciliation.verification,{});
 assert.equal(restored.register.synced['BR-001'].key,'TC-100');
}));
test('an unavailable child stays linked and cannot be re-created by accident',()=>fixture(async({registry,request,read})=>{
 const opts={registry,projectId:'demo',config,token:'test',request};
 const missing=await sync.run({...opts,readIssue:read(['TC-100','TC-200'])});
 assert.equal(missing.linksRemoved,0);
 assert.equal(missing.register.synced['BR-001/F-1'].key,'TC-101');
 assert.equal(workflow.plan(missing.register).some(x=>x.path==='BR-001/F-1'&&x.action==='create'),false);
 const restored=await sync.run({...opts,readIssue:read(['TC-100','TC-101','TC-200'])});
 assert.equal(restored.verificationCleared,1);
 assert.equal(restored.register.synced['BR-001/F-1'].key,'TC-101');
}));

test('authorization, network and project failures leave the register unchanged',()=>fixture(async({registry,request,read})=>{
 const opts={registry,projectId:'demo',config,token:'test'};
 const before=await workflow.load(registry,'demo');
 await assert.rejects(sync.run({...opts,request:async url=>url.includes('/mypermissions')?{permissions:{BROWSE_PROJECTS:{havePermission:false}}}:await request(url),readIssue:read([])}),/Browse Projects/);
 await assert.rejects(sync.run({...opts,request,readIssue:async()=>{throw Error('HTTP 403 forbidden');}}),/403/);
 await assert.rejects(sync.run({...opts,request,readIssue:async()=>{throw Error('Network timeout');}}),/timeout/);
 await assert.rejects(sync.run({...opts,request:async()=>({key:'OTHER'}),readIssue:read([])}),/identity changed/);
 assert.equal((await workflow.load(registry,'demo')).revision,before.revision);
}));
test('pending publication and changed project prevent automatic removal',()=>fixture(async({registry,request,read})=>{
 let state=await workflow.load(registry,'demo');
 state=await workflow.write(registry,'demo',state.revision,next=>{next.pending['BR-001/F-1']={action:'create'};});
 const result=await sync.run({registry,projectId:'demo',config,token:'test',request,readIssue:read(['TC-200'])});
 assert.equal(result.brsRemoved,0);assert.ok((await workflow.load(registry,'demo')).brs.some(x=>x.id==='BR-001'));
 const before=await workflow.load(registry,'demo');
 await assert.rejects(sync.run({registry,projectId:'demo',config,token:'test',request,readIssue:read([]),shouldContinue:()=>false}),/Project changed/);
 assert.equal((await workflow.load(registry,'demo')).revision,before.revision);
}));

test('Jira cache removes only the repeatedly missing issue, not its BR link or other credential projection',()=>fixture(async({registry,request,read})=>{
 const opts={registry,projectId:'demo',config,token:'test',request};
 const site=config.get('jira.baseUrl'),projectKey='TC';
 const binding=sync.roleProjectionBinding(config,site,projectKey,'test'),other=sync.roleProjectionBinding(config,site,projectKey,'other');
 const rows=[{id:'1',key:'TC-100',roleScopes:{qa:{keys:['TC-101']}}},{id:'2',key:'TC-101'},{id:'3',key:'TC-200'}];
 cache.saveIssuePage(registry,'demo',{site,projectKey,issues:rows});
 cache.saveIssuePage(registry,'demo',{site:'https://another.atlassian.net',projectKey,issues:[rows[1]]});
 const projection={visibilityVerified:true,incomplete:false,items:rows};
 for(const id of [binding,other])connected.writeProjection(registry,'demo',{scope:'role-jira-issues',binding:id,value:projection,now:100});
 const result=await sync.run({...opts,readIssue:read(['TC-100','TC-200'])});
 assert.deepEqual(result.cache,{issuesRemoved:1,projectionRemoved:1});
 assert.equal(result.register.synced['BR-001/F-1'].key,'TC-101');
 assert.deepEqual(cache.snapshot(registry,'demo',site,projectKey).issues.map(x=>x.key).sort(),['TC-100','TC-200']);
 assert.equal(cache.snapshot(registry,'demo','https://another.atlassian.net',projectKey).issues.length,1);
 const latest=connected.readProjection(registry,'demo',{scope:'role-jira-issues',binding});
 assert.equal(latest.savedAt,100);
 assert.deepEqual(latest.value.items.map(x=>x.key),['TC-100','TC-200']);
 assert.deepEqual(latest.value.items[0].roleScopes,{});
 assert.deepEqual(connected.readProjection(registry,'demo',{scope:'role-jira-issues',binding:other}).value,projection);
 assert.equal((await sync.run({...opts,readIssue:read(['TC-100','TC-200'])})).changed,false);
},{managed:true}));

test('404 from search, a different issue, or a moving cache window does not delete a local row',()=>fixture(async({registry,request,read})=>{
 const site=config.get('jira.baseUrl'),projectKey='TC',binding=sync.roleProjectionBinding(config,site,projectKey,'test');
 const opts={registry,projectId:'demo',config,token:'test',request};
 cache.saveIssuePage(registry,'demo',{site,projectKey,issues:[{id:'2',key:'TC-101'}]});
 for(const route of ['/rest/api/3/search/jql','/rest/api/3/issue/TC-999']){
  await assert.rejects(sync.run({...opts,readIssue:async(c,t,key)=>{
   if(key==='TC-101')throw Error('HTTP 404 from example.atlassian.net GET '+route+': not found');
   return read([key])(c,t,key);
  }}),/404/);
 }
 let checks=0;
 const recovered=await sync.run({...opts,readIssue:(c,t,key)=>read(key==='TC-101'&&++checks===1?[]:[key])(c,t,key)});
 assert.equal(checks,2);assert.equal(recovered.cache.issuesRemoved,0);
 assert.equal(cache.evictUnavailableIssues(registry,'demo',{site,projectKey,binding,keys:['TC-101'],scanStartedAt:0}).issuesRemoved,0);
 assert.equal(cache.snapshot(registry,'demo',site,projectKey).issues[0].key,'TC-101');
},{managed:true}));

test('a published independent SQLite BR archives only after all linked issues are unavailable and retains its journal',()=>fixture(async({registry,request,read})=>{
 const site=config.get('jira.baseUrl'),projectKey='TC';
 const work=require('../src/ba-local-cycle-store').create({root:path.dirname(registry.fileFor('demo')),site,jiraProjectId:'101',actor:'a',identity:async()=>({me:'a',scope:'jira'})});
 const source=Buffer.from('Original business source');
 let row=await work.create();const pageId=row.pageId;
 row=await work.attach(pageId,row.revision,'source.md',source,'a');
 const {QUESTIONS}=require('../src/ba-discovery');
 row=await work.save(pageId,row.revision,'discovery',{answers:Object.fromEntries(QUESTIONS.map(([key])=>[key,key==='questions'?'NONE':'Source-backed '+key]))},'a');
 row=await work.save(pageId,row.revision,'review',{text:'Reviewed evidence'},'a');
 row=await work.save(pageId,row.revision,'complete-ai-review',{},'a');
 row=await work.save(pageId,row.revision,'generate',{requirements:[{title:'Local BR',objective:'Goal',scope:'Scope',acceptanceCriteria:'Works',
  features:[{title:'Maintain values',description:'Capture a value',function:'Capture',acceptanceCriteria:'Value retained',definitionOfDone:'Checked',stories:[]}]}]},'a');
 const plan=require('../src/ba-independent-jira-preview').prepare(row.state);
 row=await work.save(pageId,row.revision,'prepare-jira',{binding:plan.binding},'a');
 row=await work.save(pageId,row.revision,'approve-jira-plan',{binding:plan.binding,warningsAccepted:true},'a');
 const report={binding:plan.binding,actor:'a',projectId:'101',projectKey,checkedAt:new Date().toISOString(),checksPassed:true,publicationEnabled:false,errors:[],
  rows:plan.items.map((i,n)=>({path:i.path,marker:i.marker,parent:i.parent,kind:i.kind,issueTypeId:String(n+1),issueType:i.kind,subtask:false,schema:{},fields:[],blocking:[],existing:[]}))};
 row=await work.save(pageId,row.revision,'record-jira-preflight',{report},'a');
 row=await work.startPublicationJournal(pageId,row.revision,{expectedActor:'a'});
 for(const [i,item] of row.state.publicationJournal.items.entries()){
  const attemptId='attempt-local-'+i+'-abcdef',parentKey=item.parent?'TC-301':'',key='TC-'+(301+i);
  row=await work.advancePublicationJournal(pageId,row.revision,{expectedActor:'a',action:'begin',path:item.path,attemptId});
  row=await work.advancePublicationJournal(pageId,row.revision,{expectedActor:'a',action:'confirm',path:item.path,attemptId,verifyIssue:async()=>({verified:true,attemptId,projectId:'101',reporterId:'a',issueTypeId:item.issueTypeId,key,markers:[item.marker],parentKey})});
 }
 const opts={registry,projectId:'demo',config,token:'test',request};
 const others=['TC-100','TC-101','TC-200'],journal=row.state.publicationJournal;
 const partial=await sync.run({...opts,readIssue:read([...others,'TC-302'])});
 assert.equal(partial.brsRemoved,0);
 assert.equal((await work.read(pageId)).state.archivedAt,undefined);
 const unavailable=await sync.run({...opts,readIssue:read(others)});
 assert.equal(unavailable.brsRemoved,1);
 const archived=await work.read(pageId);
 assert.ok(archived.state.jiraUnavailableArchive);
 assert.equal(archived.state.publishedDeletion,undefined);
 assert.deepEqual(archived.state.publicationJournal,journal);
 assert.deepEqual(await work.original(archived),source);
 const returned=await sync.run({...opts,readIssue:read([...others,'TC-301'])});
 assert.equal(returned.brsRestored,1);
 assert.equal((await work.read(pageId)).state.archivedAt,undefined);
 assert.deepEqual((await work.read(pageId)).state.publicationJournal,journal);
},{managed:true}));
