'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const live=require('../src/live-published-br'),ownership=require('../src/br-ownership');
const mark='atgv-0123456789abcdef01234567',register={brs:[{id:'BR-007',status:'draft',title:'Unpublished draft',approvedRevision:1}],synced:{},deletedRequirements:[]};
function fixture(description='Published requirement',assignee='a'){
 const items=[{key:'TC-1',id:'101',type:'Epic',summary:'BR-007: Published',labels:[mark],updated:'2026-11-25T10:00:00Z'},{key:'TC-2',id:'102',type:'Story',parentKey:'TC-1',summary:'Story',labels:[],updated:'2026-11-25T10:00:00Z'},{key:'TC-3',id:'103',type:'Subtask',parentKey:'TC-2',summary:'Design',labels:['atgv-role-ux-designer'],updated:'2026-11-25T10:00:00Z'},{key:'TC-4',id:'104',type:'Subtask',parentKey:'TC-2',summary:'Build',labels:['atgv-role-software-developer'],updated:'2026-11-25T10:00:00Z'},{key:'TC-5',id:'105',type:'Task',parentKey:'TC-2',summary:'Other',labels:[],updated:'2026-11-25T10:00:00Z'}];
 const issues=items.map(x=>({key:x.key,id:x.id,names:{customfield_123:'Acceptance Criteria'},fields:{project:{key:'TC'},issuetype:{name:x.type},summary:x.summary,description:x.key==='TC-1'?description:'Exact work',labels:x.labels,updated:x.updated,parent:x.parentKey?{key:x.parentKey}:null,assignee:{accountId:assignee},customfield_123:x.key==='TC-4'?'Check saved value':''}}));
 return {items,issues};
}
async function collect(f,previous={}){return live.collect({register,items:f.items,projectKey:'TC',verifyMarker:(_,x)=>x.labels.includes(mark),readIssue:async key=>f.issues.find(x=>x.key===key),previous});}
test('published Jira alone reconstructs approved BR while preserving the draft and splitting roles',async()=>{
 const result=await collect(fixture());
 assert.equal(result.warnings.length,0);assert.equal(result.snapshots.length,1);
 const next=live.project(register,result.snapshots);
 assert.equal(next.brs[0].status,'approved');assert.equal(next.brs[0].approvedContent.objective,'Published requirement');
 assert.equal(register.brs[0].status,'draft');assert.equal(register.brs[0].title,'Unpublished draft');
 assert.equal(ownership.publishedSnapshot(next,next.brs[0]),true);
 assert.deepEqual(ownership.roleTree(next,'BR-007','software-developer').entries.map(x=>x.key),['TC-4']);
 assert.deepEqual(ownership.roleTree(next,'BR-007','ux-designer').entries.map(x=>x.key),['TC-3']);
 assert.equal(next.brs[0].publishedJiraEvidence.find(x=>x.key==='TC-4').acceptanceCriteria,'Check saved value');
});
test('content changes advance revision, assignment-only changes do not',async()=>{
 const first=(await collect(fixture())).snapshots[0];
 const second=(await collect(fixture('Published requirement','b'),{'TC-1':first})).snapshots[0];
 assert.equal(second.revision,first.revision);assert.equal(second.fingerprint,first.fingerprint);
 const third=(await collect(fixture('New requirement','b'),{'TC-1':second})).snapshots[0];
 assert.ok(third.revision>second.revision);assert.notEqual(third.fingerprint,second.fingerprint);
});
test('changed Jira parent or missing marker cannot produce executable snapshot',async()=>{
 const f=fixture();f.issues[2].fields.parent.key='TC-99';
 const result=await collect(f);assert.equal(result.snapshots.length,0);assert.match(result.warnings[0],/changed during snapshot/);
 const bad=fixture();bad.issues[0].fields.labels=[];
 assert.equal((await collect(bad)).snapshots.length,0);
});

test('verified Epic marker persists and unchanged approval evidence stays stable',async()=>{
 const first=(await collect(fixture())).snapshots[0];
 assert.equal(first.synced['BR-007'].marker,mark);
 const prior={...first,publishedAt:'2026-11-25T10:00:00Z'};
 const next=(await collect(fixture(),{'TC-1':prior})).snapshots[0];
 assert.equal(next.publishedAt,prior.publishedAt);
 assert.equal(live.project(register,[next]).brs[0].approvedAt,prior.publishedAt);
});

test('assigned BRs are prioritized when the published snapshot budget is limited',async()=>{
 const f=fixture(),other=f.items.map(x=>({...x,key:x.key.replace('TC-','TC-1'),id:'1'+x.id,parentKey:x.parentKey?.replace('TC-','TC-1'),summary:x.key==='TC-1'?'BR-008: Other':x.summary}));
 f.items[2].assigneeId='a';
 const result=await live.collect({register,items:[...other,...f.items],projectKey:'TC',accountId:'a',maxIssues:5,verifyMarker:(_,x)=>x.labels.includes(mark),readIssue:async key=>f.issues.find(x=>x.key===key)});
 assert.deepEqual(result.snapshots.map(x=>x.brId),['BR-007']);
});
test('explicit live role assignments remain visible without authorizing execution when mapping is missing',()=>{
 const rows=require('../src/role-jira-inventory').enrich([{key:'TC-3',type:'Task',labels:['atgv-role-ux-designer'],assigneeId:'a'},{key:'TC-4',type:'Task',labels:['atgv-role-developer'],assigneeId:'a'},{key:'TC-5',type:'Task',labels:['atgv-role-ux-designer','atgv-role-software-developer'],assigneeId:'a'}],{brs:[],synced:{}},'a',{projectKey:'TC'});
 assert.equal(rows[0].taskRole,'ux-designer');assert.equal(rows[1].taskRole,'software-developer');assert.equal(rows[2].taskRole,'');
 assert.equal(rows[0].roleMappingVerified,false);assert.equal(rows[1].publishedSnapshotReady,false);
 assert.equal(rows[1].roleMappingVerified,false);
});

test('inventory discovery requires an explicit role label consistent with the issue type',()=>{
 const {enrich}=require('../src/role-jira-inventory');
 const rows=enrich([
  {key:'TC-3',type:'Development Task',labels:['atgv-role-developer'],assigneeId:'a'},
  {key:'TC-4',type:'QA Test Case',labels:['atgv-role-developer'],assigneeId:'a'},
  {key:'TC-5',type:'Development Task',labels:[],assigneeId:'a'},
  {key:'TC-6',type:'Development Task',labels:['atgv-role-unknown'],assigneeId:'a'}
 ],{brs:[],synced:{}},'a',{projectKey:'TC'});
 assert.deepEqual(rows.map(row=>row.taskRole),['software-developer','','','']);
});

test('targeted Epic lookup does not spend its budget on unrelated BRs',async()=>{
 const f=fixture(),other=f.items.map(x=>({...x,key:x.key.replace('TC-','TC-1'),id:'1'+x.id,parentKey:x.parentKey?.replace('TC-','TC-1'),summary:x.key==='TC-1'?'BR-008: Other':x.summary}));
 const reads=[];
 const result=await live.collect({register,items:[...other,...f.items],projectKey:'TC',targetEpic:'TC-1',maxIssues:5,verifyMarker:(_,x)=>x.labels.includes(mark),readIssue:async key=>{reads.push(key);return f.issues.find(x=>x.key===key);}});
 assert.deepEqual(result.snapshots.map(x=>x.epic),['TC-1']);
 assert.equal(reads.length,5);
});


test('confirmed shared BR journal recovers renamed Jira root without the local publication mapping',async()=>{
 const f=fixture();f.items[0].summary='Renamed requirement';f.issues[0].fields.summary=f.items[0].summary;
 const independentRoots=[{id:'BR-007',key:'TC-1',marker:mark}];
 const result=await live.collect({register,items:f.items,projectKey:'TC',targetEpic:'TC-1',independentRoots,verifyMarker:(_,x)=>x.labels.includes(mark),readIssue:async key=>f.issues.find(x=>x.key===key)});
 assert.equal(result.warnings.length,0);assert.equal(result.snapshots.length,1);
 assert.equal(ownership.fromKey(live.project(register,result.snapshots),'TC-1'),'BR-007');
 f.issues[0].fields.labels=[];
 const rejected=await live.collect({register,items:f.items,projectKey:'TC',targetEpic:'TC-1',independentRoots,verifyMarker:(_,x)=>x.labels.includes(mark),readIssue:async key=>f.issues.find(x=>x.key===key)});
 assert.equal(rejected.snapshots.length,0);
});
test('verified custom Business Requirement root recovers all downstream role mappings',async()=>{
 const f=fixture();f.items[0].type='Business Requirement';f.issues[0].fields.issuetype.name='Business Requirement';
 const result=await collect(f);assert.equal(result.snapshots.length,1);
 const projection=live.project(register,result.snapshots);
 assert.deepEqual(ownership.roleTree(projection,'BR-007','ux-designer').entries.map(x=>x.key),['TC-3']);
 assert.deepEqual(ownership.roleTree(projection,'BR-007','software-developer').entries.map(x=>x.key),['TC-4']);
 assert.equal(require('../src/br-role-ownership').rootIdentity(f.issues[0],'TC','TC-1'),'101');
});
test('unrelated legacy mapping collisions do not block the selected BR, but local conflicts still do',async()=>{
 const f=fixture(),conflicted={...register,synced:{'BR-099':{key:'TC-99'},'BR-098':{key:'TC-99'}}};
 const input={register:conflicted,items:f.items,projectKey:'TC',targetEpic:'TC-1',verifyMarker:(_,x)=>x.labels.includes(mark),readIssue:async key=>f.issues.find(x=>x.key===key)};
 assert.equal((await live.collect(input)).snapshots.length,1);
 conflicted.synced['BR-098/T-1']={key:'TC-3'};
 assert.equal((await live.collect(input)).snapshots.length,0);
});


test('selected BR missing from search is recovered by direct Jira lookup',async()=>{
 const f=fixture(),reads=[];
 const result=await live.collect({register,items:f.items.slice(1),projectKey:'TC',targetEpic:'TC-1',verifyMarker:(_,x)=>x.labels.includes(mark),readIssue:async key=>{reads.push(key);return f.issues.find(x=>x.key===key);}});
 assert.deepEqual(result.warnings,[]);
 assert.equal(result.snapshots[0].epic,'TC-1');
 assert.equal(reads[0],'TC-1');
 assert.deepEqual(ownership.roleTree(live.project(register,result.snapshots),'BR-007','ux-designer').entries.map(x=>x.key),['TC-3']);
});
test('direct lookup recovers renamed BR from exact verified publication history',async()=>{
 const f=fixture(),prior=(await collect(f)).snapshots[0];
 f.items[0].summary='Renamed requirement';f.issues[0].fields.summary='Renamed requirement';
 const input={register,items:f.items,projectKey:'TC',targetEpic:'TC-1',previous:{'TC-1':prior},verifyMarker:(_,x)=>x.labels.includes(mark),readIssue:async key=>f.issues.find(x=>x.key===key)};
 const result=await live.collect(input);
 assert.deepEqual(result.warnings,[]);
 assert.equal(result.snapshots[0].brId,'BR-007');
 assert.equal(register.synced['BR-007'],undefined);
 f.issues[0].fields.labels=[];
 assert.equal((await live.collect(input)).snapshots.length,0);
 f.issues[0].fields.labels=[mark];f.issues[0].id='999';
 assert.equal((await live.collect(input)).snapshots.length,0);
});
test('direct recovery refuses another project and identifies a selected child',async()=>{
 const f=fixture(),input={register,items:f.items,projectKey:'TC',verifyMarker:(_,x)=>x.labels.includes(mark),readIssue:async key=>f.issues.find(x=>x.key===key)};
 const child=await live.collect({...input,targetEpic:'TC-3'});
 assert.equal(child.snapshots.length,0);assert.match(child.warnings[0],/Select its verified BR TC-1/);
 f.issues[0].fields.project.key='OTHER';
 const foreign=await live.collect({...input,items:f.items.slice(1),targetEpic:'TC-1'});
 assert.equal(foreign.snapshots.length,0);assert.match(foreign.warnings[0],/project does not match/);
});
test('history cannot override another verified BR root or deleted identity',async()=>{
 const f=fixture(),prior=(await collect(f)).snapshots[0];
 f.items[0].summary='Renamed requirement';f.issues[0].fields.summary='Renamed requirement';
 const input={register,items:f.items,projectKey:'TC',targetEpic:'TC-1',previous:{'TC-1':prior},verifyMarker:(_,x)=>x.labels.includes(mark),readIssue:async key=>f.issues.find(x=>x.key===key)};
 const duplicate={...f.items[0],key:'TC-99',id:'999',summary:'BR-007: Other'};
 assert.equal((await live.collect({...input,items:[...f.items,duplicate]})).snapshots.length,0);
 assert.equal((await live.collect({...input,register:{...register,deletedRequirements:[{id:'BR-007'}]}})).snapshots.length,0);
});


function jiraOnlyFixture(){
 const f=fixture();
 f.items[0].labels=[];f.issues[0].fields.labels=[];
 f.items[0].status='Approved';f.issues[0].fields.status={name:'Approved',statusCategory:{key:'indeterminate'}};
 return f;
}
test('approved Jira-only Epic recovers role mappings without any ATGV publication marker',async()=>{
 const f=jiraOnlyFixture(),empty={brs:[],synced:{},deletedRequirements:[]};
 const input={register:empty,items:f.items,projectKey:'TC',verifyMarker:()=>false,readIssue:async key=>f.issues.find(x=>x.key===key)};
 for(const targetEpic of ['','TC-1']){
  const result=await live.collect({...input,targetEpic});
  assert.deepEqual(result.warnings,[]);assert.equal(result.snapshots.length,1);
  const snapshot=result.snapshots[0];assert.equal(snapshot.publicationSource,'jira-only');assert.equal(snapshot.approvalEvidence,'jira-approved-status');
  assert.equal(snapshot.synced['BR-007'].marker,undefined);
  const projection=live.project(empty,result.snapshots);
  assert.deepEqual(ownership.roleTree(projection,'BR-007','ux-designer').entries.map(x=>x.key),['TC-3']);
  assert.deepEqual(ownership.roleTree(projection,'BR-007','software-developer').entries.map(x=>x.key),['TC-4']);
  const rows=require('../src/role-jira-inventory').enrich(f.items,projection,'a',{projectKey:'TC',discoveryRegister:empty,verifyMarker:()=>false});
  assert.equal(rows.find(x=>x.key==='TC-1').publishedApproval,true);
  assert.equal(rows.find(x=>x.key==='TC-3').publishedRootKey,'TC-1');
 }
});
test('Jira-only approval must still exist in direct live reads',async()=>{
 const f=jiraOnlyFixture(),empty={brs:[],synced:{}};
 const input={register:empty,items:f.items,projectKey:'TC',targetEpic:'TC-1',verifyMarker:()=>false,readIssue:async key=>f.issues.find(x=>x.key===key)};
 f.issues[0].fields.status={name:'Draft',statusCategory:{key:'new'}};
 assert.equal((await live.collect(input)).snapshots.length,0);
 f.items[0].status='Open';f.issues[0].fields.status={name:'Open',statusCategory:{key:'new'}};
 assert.equal((await live.collect(input)).snapshots.length,0);
});
test('Jira-only BR can use completed BA signoff and a confirmed journal without root labels',async()=>{
 const f=jiraOnlyFixture(),empty={brs:[],synced:{}};
 f.items[0].status='Open';f.issues[0].fields.status={name:'Open',statusCategory:{key:'new'}};
 f.items[4].summary='Approve Business Requirements';f.items[4].labels=['atgv-role-business-analyst'];f.items[4].status='Done';f.items[4].statusCategory='done';
 Object.assign(f.issues[4].fields,{summary:f.items[4].summary,labels:f.items[4].labels,status:{name:'Done',statusCategory:{key:'done'}}});
 const input={register:empty,items:f.items,projectKey:'TC',targetEpic:'TC-1',verifyMarker:()=>false,readIssue:async key=>f.issues.find(x=>x.key===key)};
 assert.equal((await live.collect(input)).snapshots[0].approvalEvidence,'jira-ba-signoff:TC-5');
 f.items[4].status='Open';f.items[4].statusCategory='new';f.issues[4].fields.status={name:'Open',statusCategory:{key:'new'}};
 const independentRoots=[{id:'BR-007',key:'TC-1',marker:mark,members:f.items.slice(1).map(x=>({key:x.key}))}];
 assert.equal((await live.collect({...input,independentRoots})).snapshots[0].approvalEvidence,'confirmed-journal-hierarchy');
});
test('Jira-only recovery refuses duplicate BR identifiers, hidden rows, deleted roots, and foreign hierarchy claims',async()=>{
 const f=jiraOnlyFixture(),empty={brs:[],synced:{}};
 const input={register:empty,items:f.items,projectKey:'TC',targetEpic:'TC-1',verifyMarker:()=>false,readIssue:async key=>f.issues.find(x=>x.key===key)};
 const duplicate={...f.items[0],key:'TC-99',id:'999',summary:'BR-7: Duplicate'};
 assert.equal((await live.collect({...input,items:[...f.items,duplicate]})).snapshots.length,0);
 assert.equal((await live.collect({...input,register:{...empty,deletedRequirements:[{id:'BR-007'}]}})).snapshots.length,0);
 f.items[0].brHidden=true;assert.equal((await live.collect(input)).snapshots.length,0);delete f.items[0].brHidden;
 f.items[2].labels.push('atgv-br-root-TC-99');assert.equal((await live.collect(input)).snapshots.length,0);
});

test('published snapshot reports actual Jira read counts',async()=>{
 const f=fixture(),messages=[];
 const result=await live.collect({register,items:f.items,projectKey:'TC',verifyMarker:(_,x)=>x.labels.includes(mark),readIssue:async key=>f.issues.find(x=>x.key===key),onProgress:async message=>messages.push(message)});
 assert.equal(result.snapshots.length,1);assert.match(messages[0],/0\/5/);assert.match(messages.at(-1),/5\/5/);
});
