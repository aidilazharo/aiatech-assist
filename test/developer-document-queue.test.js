'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const q=require('../src/developer-document-queue');
const br=(id,source='Test.docx',digest='digest-a')=>({id,status:'approved',approvedRevision:1,approvedContent:{title:id},source:{name:source,digest}});
test('document resolves all approved matching BRs, rejects ambiguous same-name files',()=>{
 const register={brs:[br('BR-001'),br('BR-002'),br('BR-003','Other.docx')]};
 assert.deepEqual(q.members(register,[],'Test.docx').map(x=>x.id),['BR-001','BR-002']);
 assert.throws(()=>q.members({brs:[br('BR-001'),br('BR-002','Test.docx','digest-b')]},[],'Test.docx'),/share this filename/);
 assert.throws(()=>q.members(register,[{id:'BR-004',sourceDocument:{name:'Test.docx'}}],'Test.docx'),/without a verified/);
});
test('priority ordering respects dependencies and stable BR order',()=>{
 const members=[br('BR-001'),br('BR-002'),br('BR-003')],register={synced:{'BR-001':{key:'TC-1'},'BR-002':{key:'TC-2'},'BR-003':{key:'TC-3'}}};
 const rows=[{key:'TC-1',priority:'Low'},{key:'TC-2',priority:'Highest',dependsOn:['TC-1']},{key:'TC-3',priority:'High'}];
 const order={project:r=>r,directDependencies:r=>r.dependsOn||[]};
 assert.deepEqual(q.sort(members,register,rows,order).map(r=>r.brId),['BR-003','BR-001','BR-002']);
});
test('sequential queue skips completed and continues after returned and thrown BR errors',async()=>{
 const queue={rows:[{brId:'BR-001',status:'Completed'},{brId:'BR-002',status:'Ready'},{brId:'BR-003',status:'Ready'},{brId:'BR-004',status:'Ready'},{brId:'BR-005',status:'Ready'}]};
 const calls=[],snapshots=[];
 assert.equal(await q.execute(queue,{update:async()=>snapshots.push(queue.rows.map(r=>r.status)),run:async row=>{
  calls.push(row.brId);
  if(row.brId==='BR-002')return {status:'needs-attention',error:'assertion failed'};
  if(row.brId==='BR-004')throw Error('source synchronization blocked');
  return {status:'complete'};
 }}),'Completed with errors');
 assert.deepEqual(calls,['BR-002','BR-003','BR-004','BR-005']);
 assert.deepEqual(queue.rows.map(r=>r.status),['Completed','Error','Completed','Error','Completed']);
 assert.equal(queue.rows[1].error,'assertion failed');assert.equal(queue.rows[3].error,'source synchronization blocked');
 assert.deepEqual(snapshots.at(-1),['Completed','Error','Completed','Error','Completed']);assert.equal(queue.current,'');
});
test('a subsequent document run retries failed rows but never repeats completed rows',async()=>{
 const queue={rows:[{brId:'BR-001',status:'Error',error:'prior failure'},{brId:'BR-002',status:'Completed'}]};
 const calls=[];assert.equal(await q.execute(queue,{run:async row=>{calls.push(row.brId);return {status:'complete'};}}),'Completed');
 assert.deepEqual(calls,['BR-001']);assert.equal(queue.rows[0].error,'');
});
test('a project-wide guard failure stops the queue without starting another BR',async()=>{
 const queue={rows:[{brId:'BR-001',status:'Ready'},{brId:'BR-002',status:'Ready'}]};
 let changed=false;
 await assert.rejects(q.execute(queue,{check:()=>{if(changed)throw Error('project changed');},run:async()=>{changed=true;return {status:'failed',error:'failed'};}}),/project changed/);
 assert.equal(queue.rows[1].status,'Ready');
});
test('stop and stale revision never imply completion',async()=>{
 const queue={rows:[{brId:'BR-001',status:'Ready'},{brId:'BR-002',status:'Ready'}]};
 assert.equal(await q.execute(queue,{run:async()=>{queue.stop=true;return {status:'stopped'};}}),'Stopped');
 assert.deepEqual(queue.rows.map(r=>r.status),['Ready','Ready']);
 assert.equal(q.recordStatus({status:'complete',revision:1,approvalSha:'a',checkpoint:{}},2,'a'),'Ready');
});

test('completed records require matching current output completion evidence',()=>{
 const record={status:'complete',revision:1,approvalSha:'a',checkpoint:{files:{a:'hash'}}};
 assert.equal(q.recordStatus(record,1,'a'),'Ready');
 assert.equal(q.recordStatus(record,1,'a',{revision:1,stackSha:'a',status:'in-progress'}),'Ready');
 assert.equal(q.recordStatus(record,1,'a',{revision:1,stackSha:'a',status:'verified-local'}),'Completed');
});

test('document dropdown shows live completed/total BR count outside truncated title',()=>{
 const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
 const ui=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
 const css=fs.readFileSync(path.join(__dirname,'../media/start.css'),'utf8');
 const start=ui.indexOf('function developerDocumentProgress('),end=ui.indexOf('function renderDeveloperDocumentSummary(',start);
 const count=vm.runInNewContext(ui.slice(start,end)+'\ndeveloperDocumentProgress',{});
 const rows=Array.from({length:10},()=>({status:'Ready'}));
 assert.equal(count(rows),'0/10');rows[0].status='Completed';rows[1].status='In Progress';rows[2].status='Error';
 assert.equal(count(rows),'1/10');rows[1].status='Completed';assert.equal(count(rows),'2/10');
 assert.match(ui,/option\.dataset\.documentProgress=developerDocumentProgress\(rows\)/);
 assert.match(ui,/count\.className='developer-br-document-progress'/);
 assert.match(ui,/option\.textContent=option\.dataset\.documentLabel\+' · '\+option\.dataset\.documentProgress/);
 assert.match(css,/\.developer-br-document-progress\{flex:none;white-space:nowrap/);
});

test('each document BR counts only its verified Developer Jira tasks, never workflow stages',()=>{
 const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
 const ui=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
 const start=ui.indexOf('function developerDocumentTaskProgress('),end=ui.indexOf('function renderDeveloperDocumentSummary(',start);
 const count=vm.runInNewContext(ui.slice(start,end)+'\ndeveloperDocumentTaskProgress',{
  roleTaskScope:(root,role,rows)=>root.roleScopes[role].keys.map(key=>rows.find(row=>row.key===key)).filter(Boolean),
  uxTicketState:row=>row.status
 });
 const rows=Array.from({length:9},(_,i)=>({key:'TC-'+(i+1),brId:'BR-035',taskRole:'software-developer',roleMappingVerified:true,publishedSnapshotReady:true,status:i===0?'Completed':'Ready'}));
 const root={brId:'BR-035',roleScopes:{'software-developer':{count:9,keys:rows.map(row=>row.key)}}};
 let result=count(root,rows,false);assert.equal(result.completed,1);assert.equal(result.total,9);
 rows[1].status='In Progress';rows[2].status='Cancelled';assert.equal(count(root,rows,false).completed,1);
 rows[1].status='Completed';assert.equal(count(root,rows,false).completed,2);
 assert.equal(count(root,rows,true),null);assert.equal(count(root,rows.slice(1),false),null);
 rows[0].roleMappingVerified=false;assert.equal(count(root,rows,false),null);
 assert.match(ui,/Priority: '\+item\.priority/);
 assert.match(ui,/count\.className='developer-document-task-count'/);
});

test('document queue waits on active project execution without marking BRs failed',async()=>{
 const {BUSY}=require('../src/shared-role-execution');const queue={phase:'Designing',rows:[{brId:'BR-037',status:'Ready'},{brId:'BR-038',status:'Ready'}]};let attempts=0;const seen=[];
 const result=await q.execute(queue,{update:async()=>seen.push({phase:queue.phase,states:queue.rows.map(r=>r.status)}),run:async row=>{
  if(++attempts===1)throw Object.assign(Error('busy'),{code:BUSY,blocker:'BR-029 · Developer',wait:async({onWaiting})=>onWaiting('BR-029 · Developer')});return {status:'complete'};
 }});assert.equal(result,'Completed');assert.equal(attempts,3);assert.ok(seen.some(s=>s.phase.startsWith('Waiting for BR-029')&&s.states.every(x=>x==='Ready')));assert.ok(seen.every(s=>!s.states.includes('Error')));
});

test('stopping a queue during lock wait preserves prior failures and clears inactive metadata',async()=>{
 const {BUSY}=require('../src/shared-role-execution');const queue={phase:'Developing',rows:[{brId:'BR-026',status:'Error',error:'AC-02 failure'},{brId:'BR-027',status:'Ready'}]};
 assert.equal(await q.execute(queue,{run:async()=>{throw Object.assign(Error('busy'),{code:BUSY,wait:async()=>{queue.stop=true;throw Error('stop');}});}}),'Stopped');
 // The waiting row must not retain a false running indicator or owner.
 assert.equal(queue.rows[0].waiting,undefined);assert.equal(queue.current,'');assert.notEqual(queue.rows[0].status,'In Progress');
});
test('inactive queue reconciliation preserves prior error and never advertises an executing owner',()=>{
 const queue={current:'BR-026',rows:[{status:'In Progress',previousStatus:'Error',previousError:'AC-02 failure',executingUser:'user'},{status:'Completed',completedBy:'user'}]};q.settleInactiveRows(queue);assert.equal(queue.rows[0].status,'Error');assert.equal(queue.rows[0].error,'AC-02 failure');assert.equal(queue.rows[0].executingUser,undefined);assert.equal(queue.rows[1].completedBy,'user');assert.equal(queue.current,'');
});
