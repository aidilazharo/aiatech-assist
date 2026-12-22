'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const preview=require('../src/ba-independent-jira-preview'),intent=require('../src/ba-independent-publication-intent');
const journal=require('../src/ba-independent-write-journal'),update=require('../src/ba-rerun-jira-update');
const {toRichText}=require('../src/jira-field-values');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const id=n=>'BR-DRAFT-'+n.repeat(8)+'-'+n.repeat(4)+'-4'+n.repeat(3)+'-8'+n.repeat(3)+'-'+n.repeat(12);
function state(n,scope){const cycle=id(n),root=cycle+'/R-001';return {id:cycle,projectId:'demo',ownerId:'owner',source:{name:'source.pdf',checksum:n.repeat(64)},answers:{},review:{confirmed:true},automaticGeneralization:true,jiraRoleCoverageVersion:4,
 requirements:[{id:root,title:'Project intake',objective:'Create projects',scope,acceptanceCriteria:'Projects are saved',features:[{id:'F-1',title:'Intake',description:'Manage intake',stories:[{id:'S-1',title:'Create project',description:scope,tasks:[]}]}]}]};}
function fixture(){
 const old=state('1','Old scope'),p=preview.prepare(old);old.jiraPlan={binding:p.binding,itemCount:p.items.length,grillHandoffScope:'ba-only'};old.jiraPlanApproval={binding:p.binding,actor:'owner'};
 const report={binding:p.binding,actor:'owner',projectId:'100',projectKey:'TC',checkedAt:new Date().toISOString(),checksPassed:true,publicationEnabled:false,errors:[],rows:p.items.map((x,i)=>({path:x.path,marker:x.marker,parent:x.parent,kind:x.kind,issueTypeId:String(i+1),issueType:x.kind,subtask:false,existing:[],blocking:[],fields:[],schema:{}}))};
 old.publicationIntent=intent.prepare(old,report,'owner');old.publicationJournal=journal.start(old.publicationIntent,[],{jiraAssigned:true});
 for(const [i,row] of old.publicationJournal.items.entries()){row.status='confirmed';row.attemptId='attempt-000000000000'+i;row.key='TC-'+(i+1);}
 const next=state('2','New scope');next.revisionOf={priorId:old.id,priorPageId:'0123',priorRevision:7,priorChecksum:old.source.checksum};
 const p2=preview.prepare(next);next.jiraPlan={binding:p2.binding,itemCount:p2.items.length,grillHandoffScope:'ba-only'};
 const original={pageId:'0123',revision:7,state:old},revised={pageId:'0456',revision:3,state:next};
 return {original,revised,plan:update.prepareMapping(original,revised,'owner','TC','100')};
}
test('maps each revised work item to its existing verified Jira identity',()=>{
 const {plan}=fixture();assert.ok(plan.rows.length>1);
 assert.deepEqual(plan.rows.map(r=>r.key),plan.rows.map((_,i)=>'TC-'+(i+1)));
 assert.ok(plan.rows.every(r=>/^atgv-/.test(r.marker)));
});
test('rejects changed ownership, project, hierarchy and ambiguous new items before any writes',()=>{
 const {original,revised,plan}=fixture();
 assert.throws(()=>update.prepareMapping(original,{...revised,revision:4,state:{...revised.state,ownerId:'other'}},'owner','TC','100'),/ownership/);
 assert.throws(()=>update.prepareMapping(original,revised,'owner','OTHER','100'),/publication/);
 const next=structuredClone(revised);next.state.requirements[0].features[0].stories[0].title='Different task';
 const p=preview.prepare({...next.state,jiraPlan:undefined});next.state.jiraPlan={binding:p.binding,itemCount:p.items.length};
 assert.throws(()=>update.prepareMapping(original,next,'owner','TC','100'),/mapping is ambiguous|hierarchy changed/);
 const f={project:{key:'TC',id:'100'},issuetype:{id:plan.rows[0].issueTypeId},labels:[plan.rows[0].marker],reporter:{accountId:'other'}};
 assert.throws(()=>update.identity({key:plan.rows[0].key,fields:f},plan.rows[0],plan),/identity changed/);
});
test('overwrites existing content, preserves issue keys and resumes an interrupted write without a duplicate update',async()=>{
 const {plan}=fixture(),schemas=[{id:'summary',name:'Summary',operations:['set']},{id:'description',name:'Description',operations:['set']}];
 const records=new Map(plan.rows.map(r=>[r.key,{key:r.key,fields:{project:{key:'TC',id:'100'},issuetype:{id:r.issueTypeId},parent:r.parentKey?{key:r.parentKey}:undefined,labels:[r.marker],reporter:{accountId:'owner'},summary:'User edited',description:toRichText('User edit'),status:{name:'Done'},assignee:{accountId:'person'}}}]));
 let saved=null,writes=0,crash=true;
 const checkpoint=fn=>{saved=fn(saved?structuredClone(saved):null);return structuredClone(saved);};
 const args={plan,automatic:true,checkpoint,read:async key=>structuredClone(records.get(key)),metadata:async()=>schemas,write:async(key,target)=>{
  writes++;const f=records.get(key).fields;f.summary=target.summary;f.description=toRichText(target.description);
  if(crash){crash=false;throw Error('connection lost after Jira saved');}
 }};
 await assert.rejects(update.execute(args),/connection lost/);assert.equal(writes,1);assert.equal(saved.items[0].status,'in-flight');
 const result=await update.execute(args);assert.equal(result.count,plan.rows.length);assert.equal(writes,plan.rows.length);
 assert.ok(saved.items.every(x=>x.status==='confirmed'));
 for(const issue of records.values()){assert.equal(issue.fields.status.name,'Done');assert.equal(issue.fields.assignee.accountId,'person');}
});
test('an unverified in-flight write or missing local journal never triggers a retry',async()=>{
 const {plan}=fixture(),row=plan.rows[0],schema=[{id:'summary',operations:['set']},{id:'description',operations:['set']}];let saved=null,writes=0;
 const issue=r=>({key:r.key,fields:{project:{key:'TC',id:'100'},issuetype:{id:r.issueTypeId},parent:r.parentKey?{key:r.parentKey}:undefined,labels:[r.marker],reporter:{accountId:'owner'},summary:'Old',description:toRichText('Old')}});
 const args={plan,automatic:true,read:async key=>issue(plan.rows.find(r=>r.key===key)),metadata:async()=>schema,
  checkpoint:fn=>{saved=fn(saved?structuredClone(saved):null);return structuredClone(saved);},write:async()=>{writes++;throw Error('transport interrupted');}};
 await assert.rejects(update.execute(args),/transport interrupted/);assert.equal(saved.items[0].key,row.key);
 await assert.rejects(update.execute(args),/may still be in flight/);assert.equal(writes,1);
 await assert.rejects(update.execute({...args,checkpoint:()=>null}),/journal unavailable/);assert.equal(writes,1);
});
test('concurrent reruns cannot issue the same update while a write is in flight',async()=>{
 const {plan}=fixture(),schema=[{id:'summary',operations:['set']},{id:'description',operations:['set']}];let saved=null,writes=0,release,entered;
 const enteredWrite=new Promise(resolve=>{entered=resolve;}),continueWrite=new Promise(resolve=>{release=resolve;});
 const records=new Map(plan.rows.map(r=>[r.key,{key:r.key,fields:{project:{key:'TC',id:'100'},issuetype:{id:r.issueTypeId},parent:r.parentKey?{key:r.parentKey}:undefined,labels:[r.marker],reporter:{accountId:'owner'},summary:'Old',description:toRichText('Old')}}]));
 const args={plan,automatic:true,read:async key=>structuredClone(records.get(key)),metadata:async()=>schema,
  checkpoint:fn=>{saved=fn(saved?structuredClone(saved):null);return structuredClone(saved);},write:async(key,target)=>{
   writes++;if(writes===1){entered();await continueWrite;}const f=records.get(key).fields;f.summary=target.summary;f.description=toRichText(target.description);
  }};
 const first=update.execute(args);await enteredWrite;
 await assert.rejects(update.execute(args),/may still be in flight/);assert.equal(writes,1);
 release();await first;assert.equal(writes,plan.rows.length);
});
test('preflight blocks the entire update when any Jira identity or required field is unverified',async()=>{
 const {plan}=fixture(),schema=[{id:'summary',name:'Summary',operations:['set']},{id:'description',name:'Description',operations:['set']}];let writes=0;
 const args={plan,automatic:true,checkpoint:fn=>fn(null),metadata:async()=>schema,write:async()=>{writes++;},read:async key=>{
  const r=plan.rows.find(x=>x.key===key);return {key,fields:{project:{key:'TC',id:'100'},issuetype:{id:r.issueTypeId},parent:r.parentKey?{key:r.parentKey}:undefined,labels:[r.marker],reporter:{accountId:key===plan.rows.at(-1).key?'foreign':'owner'}}};
 }};
 await assert.rejects(update.execute(args),/identity changed/);assert.equal(writes,0);
 const target=plan.rows[0];assert.throws(()=>update.target(target,[...schema,{id:'customfield_1',name:'Acceptance Criteria',writable:false,schema:{type:'string'}}],true),/not editable/);
});
test('maps acceptance and definition-of-done fields and preserves unrelated Jira fields',()=>{
 const {plan}=fixture(),row=plan.rows[0];
 const metadata=[{id:'summary',name:'Summary'},{id:'description',name:'Description'},
  {id:'customfield_1',name:'Acceptance Criteria',schema:{type:'string',custom:'textarea'}},
  {id:'customfield_2',name:'Definition of Done',schema:{type:'string',custom:'textarea'}},
  {id:'customfield_3',name:'Business owner',schema:{type:'string'}}];
 const target=update.target(row,metadata,true);
 assert.deepEqual(Object.keys(target.extraFields),['customfield_1','customfield_2']);
 assert.match(target.description,/New scope/);
 assert.equal(target.extraFields.customfield_1.type,'doc');assert.equal(target.extraFields.customfield_2.type,'doc');
});
test('workspace action confirms the selected mapping and requires live Jira edit permission',async()=>{
 const source=fs.readFileSync(path.join(__dirname,'../src/ba-independent-cycle-workspace.js'),'utf8');
 const start=source.indexOf("case 'jira-rerun-update':{");const end=source.indexOf("case 'grill-generate':{",start);
 assert.ok(start>=0&&end>start);
 const {original,revised,plan}=fixture();let allowed=true,executions=0,confirmed='',notice='';
 const context={canUpdateRerun:true,s:revised.state,actor:'owner',jiraKey:'TC',remoteProject:{id:'100'},row:revised,
  reconciliation:require('../src/ba-independent-reconciliation'),remoteActions:{validProjectKey:x=>x},
  store:{read:async id=>id===original.pageId?original:revised},guard:async()=>{},
  require:id=>{assert.equal(id,'./ba-rerun-jira-update');return {...update,execute:async options=>{executions++;assert.equal(options.plan.rows.length,plan.rows.length);return {count:plan.rows.length};}};},
  confirm:async text=>{confirmed=text;return true;},busy:async(_title,work)=>work({verify(){},progress:{report(){}}}),
  requestJson:async url=>url.endsWith('/myself')?{accountId:'owner'}:url.includes('/project/')?{key:'TC',id:'100'}:{permissions:{BROWSE_PROJECTS:{havePermission:true},EDIT_ISSUES:{havePermission:allowed}}},
  jiraSite:'https://example.invalid',auth:{},notify:async text=>{notice=text;},queueRoot:'/tmp',queueScope:()=>[],localSQLite:{}
 };
 const run=vm.runInNewContext(`(async()=>{switch('jira-rerun-update'){${source.slice(start,end)}}})`,context);
 await run();assert.equal(executions,1);assert.match(confirmed,/Existing Jira edits.*replaced/);assert.match(notice,/existing Jira items verified/);
 allowed=false;await assert.rejects(run(),/Edit Issues permissions/);assert.equal(executions,1);
});

test('explicit mapping supports renamed items and leaves skipped or removed Jira items unchanged',async()=>{
 const {original,revised}=fixture(),next=structuredClone(revised);
 next.state.requirements[0].title='Renamed requirement';
 next.state.requirements[0].features[0].stories[0].title='Renamed story';
 const p=preview.prepare({...next.state,jiraPlan:undefined});
 next.state.jiraPlan={binding:p.binding,itemCount:p.items.length};
 const oldItems=preview.prepare(original.state).items,newItems=p.items;
 const selected=Object.fromEntries(newItems.map((item,i)=>[item.path,oldItems[i].path]));
 const plan=update.prepareMapping(original,next,'owner','TC','100',selected);
 assert.equal(plan.rows.length,newItems.length);
 assert.equal(plan.skippedRevised,0);assert.equal(plan.untouchedOriginal,0);
 assert.deepEqual(plan.rows.map(x=>x.key),oldItems.map((_,i)=>'TC-'+(i+1)));
 const skip={...selected,[newItems.at(-1).path]:null};
 const partial=update.prepareMapping(original,next,'owner','TC','100',skip);
 assert.equal(partial.rows.length,newItems.length-1);
 assert.equal(partial.skippedRevised,1);assert.equal(partial.untouchedOriginal,1);
 const invalid={...selected,[newItems.at(-1).path]:oldItems[0].path};
 assert.throws(()=>update.prepareMapping(original,next,'owner','TC','100',invalid),/invalid or duplicated/);
 const choices=[];
 const manual=await update.selectMapping(original,next,async options=>{choices.push(options);return options[0];});
 assert.deepEqual({...manual},selected);
 assert.ok(choices.every(options=>options.some(x=>x.oldPath===null)));
 assert.equal(await update.selectMapping(original,next,async()=>undefined),null);
});

test('workspace requests explicit matches for renamed BRs before any Jira write',async()=>{
 const source=fs.readFileSync(path.join(__dirname,'../src/ba-independent-cycle-workspace.js'),'utf8');
 const start=source.indexOf("case 'jira-rerun-update':{");const end=source.indexOf("case 'grill-generate':{",start);
 const {original,revised}=fixture(),next=structuredClone(revised);
 next.state.requirements[0].title='Renamed requirement';
 const prepared=preview.prepare({...next.state,jiraPlan:undefined});next.state.jiraPlan={binding:prepared.binding,itemCount:prepared.items.length};
 let confirmations=[],writes=0,picks=0;
 const context={canUpdateRerun:true,s:next.state,actor:'owner',jiraKey:'TC',remoteProject:{id:'100'},row:next,
  reconciliation:require('../src/ba-independent-reconciliation'),remoteActions:{validProjectKey:x=>x},
  store:{read:async id=>id===original.pageId?original:next},guard:async()=>{},
  require:id=>{assert.equal(id,'./ba-rerun-jira-update');return {...update,execute:async options=>{writes++;assert.equal(options.plan.rows.length,prepared.items.length);return {count:prepared.items.length};}};},
  confirm:async text=>{confirmations.push(text);return true;},pick:async options=>{picks++;assert.equal(writes,0);return options[0];},
  busy:async(_title,work)=>work({verify(){},progress:{report(){}}}),
  requestJson:async url=>url.endsWith('/myself')?{accountId:'owner'}:url.includes('/project/')?{key:'TC',id:'100'}:{permissions:{BROWSE_PROJECTS:{havePermission:true},EDIT_ISSUES:{havePermission:true}}},
  jiraSite:'https://example.invalid',auth:{},notify:async()=>{},queueRoot:'/tmp',queueScope:()=>[],localSQLite:{}
 };
 const run=vm.runInNewContext(`(async()=>{switch('jira-rerun-update'){${source.slice(start,end)}}})`,context);
 await run();assert.equal(writes,1);assert.equal(picks,prepared.items.length);assert.equal(confirmations.length,2);
 assert.match(confirmations[0],/cannot be matched automatically/);assert.match(confirmations[1],/Skipped revised items: 0/);
});
