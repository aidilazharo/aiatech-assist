'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const preflight=require('../src/ba-independent-jira-preflight');
const preview=require('../src/ba-independent-jira-preview');
const {QUESTIONS}=require('../src/ba-discovery');
const projectKey='DEMO',projectId='101',actor='ba-a';
const config={get:key=>({'jira.baseUrl':'https://demo.atlassian.net','jira.projectKey':projectKey,'jira.email':'ba@example.com'})[key]||''};
const epic={id:'1',name:'Epic',subtask:false};
const requirement={id:'BR-DRAFT-example/R-001',title:'Person names',objective:'Maintain names',scope:'Create and edit names',acceptanceCriteria:'Saved names are visible',features:[]};
function state(){
 const s={id:'BR-DRAFT-example',projectId:'demo',ownerId:actor,source:{checksum:'a'.repeat(64)},answers:Object.fromEntries(QUESTIONS.map(([key])=>[key,'Evidence'])),review:{confirmed:true},requirements:[requirement]};
 const plan=preview.prepare(s);s.jiraPlan={binding:plan.binding};s.jiraPlanApproval={binding:plan.binding,actor};return s;
}
const core=['project','issuetype','summary','description','labels'].map(id=>({id,name:id,required:true,schema:{type:'string'},operations:['set']}));
function issue(marker,key='DEMO-1',overrides={}){
 return {key,fields:{project:{id:projectId,key:projectKey},summary:'Existing requirement',issuetype:{id:'1',name:'Epic'},labels:[marker],reporter:{accountId:actor},...overrides}};
}
function fixture({search,metadata=core,permissions=true,identity=actor,types=[epic]}={}){
 const s=state(),calls=[],plan=preview.prepare(s);
 const request=async(url,opts)=>{
  calls.push({url,method:opts?.method||'GET'});
  if(url.endsWith('/myself'))return {accountId:identity};
  if(url.includes('/mypermissions?'))return {permissions:{BROWSE_PROJECTS:{havePermission:permissions},CREATE_ISSUES:{havePermission:permissions}}};
  if(url.endsWith('/project/DEMO'))return {id:projectId,key:projectKey};
  if(url.endsWith('/search/jql'))return search?search(plan.items[0].marker,opts.data):{issues:[],isLast:true};
  throw Error('Unexpected request '+url);
 };
 const run=()=>preflight.inspect({state:s,config,token:'test',projectId,expectedActor:actor,request,loadTypes:async()=>types,loadMetadata:async()=>metadata});
 return {s,run,calls,request,plan};
}
test('live preflight checks permissions and writable core fields without a mutation',async()=>{
 const f=fixture(),report=await f.run();
 assert.equal(report.checksPassed,true);assert.equal(report.publicationEnabled,false);
 assert.equal(report.rows[0].issueType,'Epic');assert.equal(report.rows[0].existing.length,0);
 assert.ok(f.calls.every(c=>c.method==='GET'||c.url.endsWith('/search/jql')));
 assert.match(preflight.markdown(report),/No Jira issues were created or modified/);
});
test('missing permissions and required fields block the readiness report',async()=>{
 const f=fixture({permissions:false,metadata:core.filter(f=>f.id!=='labels').concat({id:'customfield_123',name:'Unprovided mandatory reference',schema:{type:'string'},required:true,operations:['set']})});
 const report=await f.run();assert.equal(report.checksPassed,false);
 assert.ok(report.errors.some(x=>/CREATE_ISSUES/.test(x.problem)));
 assert.ok(report.errors.some(x=>/Core Jira field labels/.test(x.problem)));
 assert.ok(report.errors.some(x=>/requires real approved Jira evidence/.test(x.problem)));
});
test('unknown issue type blocks preparation, and stale approval is rejected before network access',async()=>{
 const f=fixture({types:[{id:'2',name:'Story',subtask:false}]});
 assert.equal((await f.run()).checksPassed,false);
 const g=fixture();g.s.requirements=[{...requirement,title:'Changed'}];
 await assert.rejects(g.run(),/approved current logical Jira plan/);assert.equal(g.calls.length,0);
});
test('single existing marker candidate is not silently adopted; duplicates across pages block',async()=>{
 const one=fixture({search:m=>({issues:[issue(m)],isLast:true})});
 let report=await one.run();
 assert.equal(report.checksPassed,false);assert.ok(report.errors.some(x=>/explicit reconciliation/.test(x.problem)));
 const duplicate=fixture({search:(m,data)=>data.nextPageToken?{issues:[issue(m,'DEMO-2')],isLast:true}:{issues:[issue(m)],nextPageToken:'next',isLast:false}});
 report=await duplicate.run();
 assert.equal(report.rows[0].existing.length,2);assert.ok(report.errors.some(x=>/Multiple Jira issues/.test(x.problem)));
});
test('incomplete or repeated pagination and cross-project results fail closed',async()=>{
 const incomplete=fixture({search:()=>({issues:[],isLast:false})});
 await assert.rejects(incomplete.run(),/Incomplete Jira marker search/);
 const repeated=fixture({search:()=>({issues:[],isLast:false,nextPageToken:'same'})});
 await assert.rejects(repeated.run(),/Repeated or invalid/);
 const foreign=fixture({search:m=>({issues:[issue(m,'DEMO-1',{project:{id:'999',key:projectKey}})],isLast:true})});
 await assert.rejects(foreign.run(),/Unverified or repeated/);
});
test('account mismatch is rejected and numeric BR references are not fabricated',async()=>{
 const foreign=fixture({identity:'ba-b'});await assert.rejects(foreign.run(),/account or project changed/);
 const f=fixture({metadata:core.concat({id:'customfield_100',name:'BR ID',required:true,schema:{type:'string'},operations:['set']})});
 const report=await f.run();assert.ok(report.errors.some(x=>/verified published BR identifier/.test(x.problem)));
});
