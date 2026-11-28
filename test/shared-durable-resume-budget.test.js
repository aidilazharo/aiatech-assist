'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {DurableWorkflowEngine,MAX_JOB_ATTEMPTS,category}=require('../src/atgv-job-engine');
const project='test-project',digest='a'.repeat(64),stageDigest='b'.repeat(64);
// Isolate the transaction boundary; the v442 suite exercises real storage.
function engine(records=[]){
 const e=new DurableWorkflowEngine({root:'/unused-test-root',preferSqlite:false});
 e.transaction=async(_project,change)=>{const result=await change(records);return result?.value;};
 return e;
}
const job=(overrides={})=>({id:'job',projectId:project,command:'processDiscoverySources',inputHash:digest,kind:'ai',retryable:true,status:'failed',attempts:1,steps:{},updatedAt:'2026-11-29T00:00:00Z',...overrides});
test('resume budget is stored on the job and enforced after reopening the journal',async()=>{
 const records=[job()];
 for(let attempt=2;attempt<=MAX_JOB_ATTEMPTS;attempt++){
  const e=engine(records);
  await e.requestRetry(project,'job',{inputHash:digest});
  const resumed=await e.resume(project,'job',{command:records[0].command,inputHash:digest});
  assert.equal(resumed.attempts,attempt);
  await e.finish(project,'job',Error('Provider unavailable'));
 }
 const reopened=engine(records);
 await assert.rejects(reopened.requestRetry(project,'job'),/budget exhausted/);
 await assert.rejects(reopened.resume(project,'job',{command:records[0].command,inputHash:digest}),/budget exhausted/);
 assert.equal(records[0].attempts,MAX_JOB_ATTEMPTS);
 assert.equal(records[0].status,'failed');
});
test('unsafe or reconciliation jobs never receive retry authorization',async()=>{
 for(const row of [job({kind:'local'}),job({kind:'external'}),job({kind:'write'}),job({kind:'install'}),job({status:'reconcile-required'}),job({retryable:false})]){
  const e=engine([row]);await assert.rejects(e.requestRetry(project,'job'),/unsafe/);
  await assert.rejects(e.resume(project,'job',{command:row.command,inputHash:digest}),/Resume not permitted/);
  assert.equal(row.attempts,1);
 }
});
test('all stage declarations are validated before any job or stage starts',async()=>{
 const rows=[],e=engine(rows);let calls=0;
 const first={id:'first',inputHash:stageDigest,execute:async()=>{calls++;return 'result';}};
 for(const stages of [[first,{...first}],[first,{...first,id:'second',kind:'write'}],[first,{...first,id:'second',restore:'invalid'}],[first,{...first,id:'second',inputHash:'bad'}]]){
  await assert.rejects(e.runStages(project,{command:'processDiscoverySources',inputHash:digest,stages}),/Invalid|Only read or AI/);
 }
 await assert.rejects(e.runStages(project,{command:'brJiraSync',inputHash:digest,stages:[first]}),/classified read or AI/);
 assert.equal(calls,0);assert.equal(rows.length,0);
});
test('changed saved stage input cannot be replayed under an old workflow digest',async()=>{
 const row=job({steps:{extract:{inputHash:'c'.repeat(64),outputHash:'d'.repeat(64)}}});let calls=0;
 const e=engine([row]);
 await assert.rejects(e.runStages(project,{command:row.command,inputHash:digest,resumeJobId:row.id,stages:[{id:'extract',inputHash:stageDigest,execute:async()=>{calls++;}}]}),/Saved stage input changed/);
 assert.equal(calls,0);assert.equal(row.status,'failed');
});
test('cancellation during checkpoint restoration cannot mark work completed',async()=>{
 const controller=new AbortController(),row=job({steps:{extract:{inputHash:stageDigest,outputHash:'d'.repeat(64)}}});let calls=0;
 const e=engine([row]);
 await assert.rejects(e.runStages(project,{command:row.command,inputHash:digest,resumeJobId:row.id,signal:controller.signal,stages:[{id:'extract',inputHash:stageDigest,execute:async()=>{calls++;},restore:async()=>{controller.abort();return 'late';}}]}),{name:'AbortError'});
 assert.equal(calls,0);assert.equal(row.status,'cancelled');assert.equal(row.phase,'cancelled');
});
test('QA, UAT and BA commands retain their diagnostic role without expanding replay permissions',()=>{
 assert.equal(category('uatGenerateTests').role,'UAT Tester');
 assert.equal(category('qaRunTests').role,'QA Engineer');
 assert.equal(category('baAutoResolveAttention').role,'BA');
 for(const command of ['uatGenerateTests','qaRunTests','baAutoResolveAttention'])assert.equal(category(command).retryable,false);
});
