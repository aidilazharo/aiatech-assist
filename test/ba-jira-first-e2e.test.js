'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {openWorkspace}=require('../src/ba-independent-cycle-workspace');
const {create,localPageId}=require('../src/ba-local-cycle-store');
const {prepare}=require('../src/ba-independent-jira-preview');
const {QUESTIONS}=require('../src/ba-discovery');
const clients=require('../src/clients');
const actor='verified-ba',identity=async()=>({me:actor,scope:'jira'}),site='https://jira-fixture.atlassian.net',project={id:'100',key:'TC'};
const config={get:key=>({'jira.baseUrl':site,'jira.projectKey':project.key,'confluence.spaceKey':'DOCS'}[key]||'')};
const source=Buffer.from('Keep verified source customer information private.');
async function fixture(t){
 const workspace=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-jira-first-'));
 t.after(()=>fs.rm(workspace,{recursive:true,force:true}));
 const root=path.join(workspace,'projects','example');
 await fs.mkdir(root,{recursive:true});await fs.mkdir(path.join(workspace,'.atgv'));
 await fs.writeFile(path.join(workspace,'.atgv','atgv.workspace.json'),JSON.stringify({managedBy:'aia-my.atgv-aiatech-assist'}));
 await fs.writeFile(path.join(root,'atgv.project.json'),JSON.stringify({id:'example'}));
 const local=(owner=actor,jiraProjectId=project.id)=>create({root,site,jiraProjectId,actor:owner,identity:async()=>({me:owner,scope:'jira'})});
 return {root,local};
}
function panel(onState,onMessage=()=>{}){
 const listeners=new Set();
 return {onDidDispose(){return {dispose(){}};},webview:{
  onDidReceiveMessage(fn){listeners.add(fn);return {dispose:()=>listeners.delete(fn)};},
  async postMessage(msg){
   onMessage(msg);
   if(msg.type==='atgvIndependentBRState')setImmediate(()=>onState(msg,(value,type='atgvIndependentBRAnswer')=>{
    for(const fn of listeners)fn({type,session:msg.session,projectId:msg.projectId,id:msg.id,value});
   }));
   return true;
  }
 }};
}
const permissions={permissions:{BROWSE_PROJECTS:{havePermission:true},CREATE_ISSUES:{havePermission:true}}};
test('New Business Requirements creates and reopens a private SQLite record without resolving Confluence',async t=>{
 const {root,local}=await fixture(t);
 const notices=[];let confluenceCalls=0,shown;
 const options={vscode:{},projectId:'example',config,token:'fixture',registry:{fileFor:()=>path.join(root,'atgv.project.json')},identity,check:()=>{},jiraFirst:true,
  clients:{...clients,getConfluenceSpace:async()=>{confluenceCalls++;throw Error('unavailable');},requestJson:async url=>url.includes('/user?')?{accountId:actor,displayName:'Fixture BA'}:project},notify:async message=>notices.push(message),eligibleBAs:async()=>[]};
 const input=path.join(root,'private.md');
 await fs.writeFile(input,source);
 await openWorkspace({...options,createImmediately:true,vscode:{window:{showOpenDialog:async()=>[{fsPath:input}]}},
  dashboardPanel:panel((m,reply)=>{
   shown=m.workflow;
   assert.ok(localPageId(shown?.pageId));assert.equal(shown.writable,true);
   reply(shown.source?null:m.items.findIndex(item=>item.action==='upload'));
  })});
 assert.equal(confluenceCalls,0);
 const row=await local().read(shown.pageId),opened=shown.pageId;
 await openWorkspace({...options,openPageId:opened,dashboardPanel:panel((m,reply)=>{shown=m.workflow;reply(null);})});
 assert.equal(shown.pageId,opened);assert.equal(shown.source,'private.md');assert.equal(confluenceCalls,0);
 assert.deepEqual(await local().original(row),source);
 await assert.rejects(local('other').read(row.pageId),/not found/);
 await assert.rejects(local(actor,'101').read(row.pageId),/not found/);
 assert.throws(()=>local().saveLocalDraft({...row,revision:1},actor,'discovery',{answers:{}}),/version conflict/);
});
test('leaving Upload, Stop, or cancelling the picker discards only the empty owned SQLite drafts',async t=>{
 const {root,local}=await fixture(t);
 let remembered='',pickerCalls=0;
 const options={projectId:'example',config,token:'fixture',registry:{fileFor:()=>path.join(root,'atgv.project.json')},identity,check:()=>{},jiraFirst:true,
  clients:{...clients,requestJson:async url=>url.includes('/user?')?{accountId:actor,displayName:'Fixture BA'}:project},
  vscode:{window:{showOpenDialog:async()=>{pickerCalls++;return undefined;}}},
  verifyConfluence:async()=>{throw Error('No Confluence access');},
  remember:async pageId=>{remembered=pageId;}};
 for(const kind of ['back','stop','picker']){
  let pageId;
  await openWorkspace({...options,createImmediately:true,dashboardPanel:panel((msg,reply)=>{
   pageId=msg.workflow.pageId;
   assert.equal(msg.workflow.progress,0);assert.equal(remembered,pageId);
   if(kind==='stop')reply(null,'atgvIndependentBRStop');
   else if(kind==='picker')reply(msg.items.findIndex(item=>item.action==='upload'));
   else reply(null);
  })});
  const discarded=await local().read(pageId);
  assert.equal(discarded.state.archivedBy,actor);
  assert.equal(discarded.state.history.at(-1).action,'auto-archive-empty');
  assert.equal(remembered,'');
 }
 assert.equal(pickerCalls,1);
});
test('Refresh Business Requirements clears old blank placeholders, not fresh drafts or attachment evidence',async t=>{
 t.mock.timers.enable({apis:['Date'],now:Date.now()});
 const {root,local}=await fixture(t),store=local();
 const abandoned=await store.create(),inFlight=await store.create(),other=await local('other').create();
 // Recovery evidence may be attached while the draft page still displays 0%.
 await store.upload(inFlight.pageId,'recover.md',source);
 t.mock.timers.tick(125000);
 const fresh=await store.create();
 const snapshots=[],result=await openWorkspace({
  vscode:{},projectId:'example',config,token:'fixture',registry:{fileFor:()=>path.join(root,'atgv.project.json')},identity,check:()=>{},jiraFirst:true,
  clients:{...clients,requestJson:async()=>project},verifyConfluence:async()=>{throw Error('No Confluence access');},
  dashboardPanel:panel(()=>{}),overviewOnly:true,onLocalOverview:r=>snapshots.push(r)
 });
 for(const value of [...snapshots,result]){
  assert.ok(!value.rows.some(row=>row.pageId===abandoned.pageId));
  assert.ok(value.rows.some(row=>row.pageId===inFlight.pageId));
  assert.ok(value.rows.some(row=>row.pageId===fresh.pageId));
 }
 assert.ok((await store.read(abandoned.pageId)).state.archivedAt);
 assert.equal((await store.read(inFlight.pageId)).state.archivedAt,undefined);
 assert.equal((await local('other').read(other.pageId)).state.archivedAt,undefined);
});
test('an attachment arriving at the archive commit wins over empty-placeholder cleanup',async t=>{
 const {local}=await fixture(t),store=local(),row=await store.create();
 const write=store.updatePage;
 store.updatePage=async args=>{
  await store.upload(row.pageId,'late.md',source);
  return write(args);
 };
 await assert.rejects(store.archiveEmpty(row,actor),/version conflict/);
 assert.equal((await store.read(row.pageId)).state.archivedAt,undefined);
 assert.equal((await store.attachments(row.pageId)).length,1);
});
test('a Grill credit limit posts the global banner and retains the uploaded BR document',async t=>{
 const {root,local}=await fixture(t);
 let row=await local().create();const id=row.pageId;
 row=await local().attach(id,row.revision,'requirements.md',source,actor);
 const events=[];let clicked=false,reported;
 const dashboardPanel=panel((m,reply)=>{
  const i=m.items?.findIndex(item=>item.action==='grill-generate')??-1;
  if(!clicked&&i>=0){clicked=true;reply(i);return;}
  reported=m.workflow?.grillError;reply(null);
 },m=>{if(m.type==='atgvCopilotCreditLimit')events.push(m);});
 await openWorkspace({vscode:{},dashboardPanel,projectId:'example',openPageId:id,config,token:'fixture',
  registry:{fileFor:()=>path.join(root,'atgv.project.json')},identity,check:()=>{},jiraFirst:true,
  clients:{...clients,requestJson:async url=>url.includes('/user?')?{accountId:actor,displayName:'Fixture BA'}:project},
  ai:async()=>{throw Error("You've reached your credit limit. Contact your organization's Copilot admin.");}
 });
 assert.equal(clicked,true);
 assert.match(reported,/Retry Grill Questions/);
 assert.deepEqual(events,[{type:'atgvCopilotCreditLimit',visible:true}]);
 assert.deepEqual(await local().original(await local().read(id)),source);
});
test('Approved and Publish reconciles a lost Jira create after restart and records Confluence separately',async t=>{
 const {root,local}=await fixture(t);
 let row=await local().create();const id=row.pageId;
 row=await local().attach(id,row.revision,'private.md',source,actor);
 const save=(action,value)=>{row=local().saveLocalDraft(row,actor,action,value);};
 save('discovery',{answers:Object.fromEntries(QUESTIONS.map(([key])=>[key,key==='questions'?'NONE':'Source-backed '+key]))});
 save('review',{text:'Source-backed readiness evidence.'});
 save('complete-ai-review',{});
 save('generate',{requirements:[{title:'Customer names',objective:'Maintain names',scope:'Create and edit customer names',acceptanceCriteria:'Saved names are visible',features:[{title:'Record customer names',description:'Maintain customer names',function:'Record names',acceptanceCriteria:'Names are persisted',definitionOfDone:'Tests verify persistence',stories:[
  {title:'Edit specified content',description:'A permitted user can edit specified content',tasks:[
   {title:'UAT verification',description:'Verify updates as a tester',roleId:'uat'},
   {title:'Review scope',description:'Confirm the editable fields with the business owner',roleId:'ba'}
  ]}
 ]}]}]});
 save('prepare-jira',{binding:prepare(row.state).binding});
 const plan=prepare(row.state);
 assert.deepEqual(plan.items.map(i=>i.kind),['Epic','Feature','Story','Task']);
 assert.ok(plan.items.every(i=>!i.roleLabel||i.roleLabel==='atgv-role-business-analyst'));
 const fieldIds=['project','issuetype','summary','description','labels','parent'];
 const fields=[...fieldIds.map(fieldId=>({fieldId,name:fieldId,operations:['set']})),{fieldId:'customfield_10001',name:'BR reference',schema:{type:'string'},operations:['set']}];
 const issues=new Map(),notices=[];
 let interrupted=true,indexReady=false,confReady=false,confluenceCalls=0,posts=0,receiptPage,confluencePosts=0;
 const replacement=async(url,arg={})=>{
  const u=new URL(url),p=u.pathname,body=arg.body?JSON.parse(arg.body):null;
  assert.equal(u.origin,site);
  if(p.endsWith('/myself'))return Response.json({accountId:actor});
  if(p.endsWith('/project/TC'))return Response.json(project);
  if(p.endsWith('/mypermissions'))return Response.json(permissions);
  if(p.endsWith('/user'))return Response.json({accountId:actor,displayName:'Fixture BA'});
  if(p.endsWith('/createmeta/TC/issuetypes'))return Response.json({issueTypes:[{id:'1',name:'Epic'},{id:'2',name:'Feature'},{id:'3',name:'Story'},{id:'4',name:'Sub-task',subtask:true}]});
  if(/\/createmeta\/TC\/issuetypes\/[1-4]$/.test(p))return Response.json({fields});
  if(p.endsWith('/search/jql'))return Response.json({isLast:true,issues:indexReady?[...issues.values()].filter(i=>i.fields.labels.some(label=>body.jql.includes(label))):[]});
  if(p==='/rest/api/3/issue'&&arg.method==='POST'){
   const f=body.fields,key='TC-'+(41+posts++);
   assert.equal(Object.hasOwn(f,'customfield_10001'),false);
   assert.ok(f.labels.every(label=>!label.startsWith('atgv-role-')||label==='atgv-role-business-analyst'));
   assert.doesNotMatch(f.summary,/UAT|User Acceptance Testing/);
   issues.set(key,{key,fields:{project,issuetype:f.issuetype,reporter:{accountId:actor},labels:f.labels,parent:f.parent}});
   if(interrupted){interrupted=false;throw Error('response lost after create');}
   return Response.json({key});
  }
  if(p.startsWith('/rest/api/3/issue/TC-'))return Response.json(issues.get(p.split('/').at(-1)));
  if(p.startsWith('/wiki/api/v2/spaces/2/pages'))return Response.json({results:receiptPage?[{id:receiptPage.id,title:receiptPage.title}]:[]});
  throw Error('Unexpected fixture endpoint '+p);
 };
 const fetch=global.fetch;global.fetch=replacement;t.after(()=>{global.fetch=fetch;});
 const options={vscode:{},projectId:'example',config,token:'fixture',registry:{fileFor:()=>path.join(root,'atgv.project.json')},identity,check:()=>{},jiraFirst:true,
  clients:{...clients,getConfluenceSpace:async()=>{confluenceCalls++;assert.equal(posts,plan.items.length);if(!confReady)throw Error('Confluence unavailable');return {id:'2'};},
   getConfluencePage:async()=>receiptPage,writeConfluence:async(_c,_t,data)=>{
    confluencePosts++;
    assert.ok(!data.bodyHtml.includes('private.md')&&!data.bodyHtml.includes('Source-backed'));
    receiptPage={id:'18',spaceId:'2',title:data.title,status:'current',body:{storage:{value:data.bodyHtml}}};
    // Create succeeded but its response was lost; the next request must adopt
    // the existing receipt after validating its contents.
    throw Error('Confluence response lost after create');
   }},notify:async m=>notices.push(m),eligibleBAs:async()=>[]};
 const run=async(label,value)=>{
  let acted=false,last;
  await openWorkspace({...options,openPageId:id,dashboardPanel:panel((m,reply)=>{
   last=m.workflow;
   const index=m.items?.findIndex(i=>i.label===label)??-1;
   if(!acted&&index>=0){acted=true;reply(value?value(m,index):index);}else reply(null);
  })});
  assert.ok(acted,'expected action '+label+'; notices '+JSON.stringify(notices));
  return last;
 };
 const approved=(m,index)=>({index,manualPublish:true,binding:m.workflow.jiraPreview.binding});
 let last=await run('Approved and Publish',approved);
 assert.equal(last.publicationComplete,false);assert.equal(posts,1);assert.equal(confluenceCalls,0);
 assert.equal((await local().read(id)).state.publicationJournal.items[0].status,'uncertain');
 last=await run('Approved and Publish',approved);
 assert.equal(last.publicationComplete,false);assert.equal(posts,1);assert.equal(confluenceCalls,0);
 indexReady=true;
 last=await run('Approved and Publish',approved);
 assert.equal(last.publicationComplete,true,notices.join(' | '));
 assert.equal(last.completedRequirements[0].id,'TC-41');assert.equal(posts,plan.items.length);
 assert.equal(confluenceCalls,1);assert.equal(confluencePosts,0);
 assert.ok(notices.some(m=>m.includes('Confluence record is pending')));
 const journal=(await local().read(id)).state.publicationJournal;
 assert.equal(journal.schema,2);assert.deepEqual(journal.assignments,[]);
 assert.equal(issues.get('TC-42').fields.parent.key,'TC-41');
 assert.equal(issues.get('TC-44').fields.parent.key,'TC-43');
 assert.ok(issues.get('TC-44').fields.labels.includes('atgv-role-business-analyst'));
 // A fresh local publication must be visible even when the project JQL
 // index is empty and the separate Confluence receipt cannot be read.
 const inventory=require('../src/jira-project-inventory');
 const read=()=>inventory.readOwnedPublished({root,config,token:'fixture',projectKey:project.key,accountId:actor});
 indexReady=false;
 const own=await read();
 assert.deepEqual(own.items.map(i=>i.key),[...issues.keys()]);
 assert.equal(own.sourceDocuments['TC-41'].name,'private.md');
 assert.ok(own.items.every(i=>i.verifiedOwnedPublication));
 assert.equal(confluenceCalls,1);assert.equal(posts,plan.items.length);
 const combination=require('../media/ba-jira-epics').combine(own.items.map((item,i)=>({...item,type:['Epic','Feature','Story','Sub-task'][i]})),[],project.key);
 assert.equal(combination.refs[0].label,'TC-41');assert.equal(combination.refs[0].verifiedOwnedPublication,true);
 assert.ok(combination.rows.every(item=>item._brRefs.some(ref=>ref.rootKey==='TC-41')));
 // Neither transferred/mismatched reporter nor unrelated issues qualify.
 issues.get('TC-44').fields.reporter.accountId='different-account';
 const restricted=await read();
 assert.equal(restricted.items.length,plan.items.length-1);assert.equal(restricted.unavailable,1);
 issues.get('TC-44').fields.reporter.accountId=actor;
 await assert.rejects(inventory.readOwnedPublished({root,config,token:'fixture',projectKey:project.key,accountId:'different-account'}),/account changed/);
 indexReady=true;

 confReady=true;
 await run('Retry Confluence record');
 await run('Retry Confluence record');
 assert.equal(confluencePosts,1);assert.equal(posts,plan.items.length);
});
