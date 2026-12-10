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
