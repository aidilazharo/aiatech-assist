'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const ui=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
const host=fs.readFileSync(path.join(__dirname,'../src/lib/runtime/extension-runtime.js'),'utf8');
test('reviewed preview exposes Full Development and passes fromInitial explicitly',()=>{
 assert.match(ui,/action==='initial'\?'Initial Development':'Full Develop'/);
 assert.match(ui,/const fromInitial=fullReady&&action==='full'/);
 assert.match(ui,/send\('developerBrRun',\{brId:developerBrSelected,fromInitial\}\)/);
 const flow=host.slice(host.indexOf('async function runDeveloperBrAutomation('),host.indexOf('async function runDeveloperDeliveryChecks('));
 assert.match(flow,/resumeRequested=!restartFresh/);
 assert.match(flow,/verifyCheckpoint\(initialDraft.worktree,initialDraft.checkpoint\)/);
 assert.match(flow,/sandbox\.prepare\(aiRoot\(\),repoRoot,approval\)/);
 assert.doesNotMatch(flow,/developerBR\.createWorktree/);
});
test('UI UX approval remains local; legacy publication is removed',()=>{
 assert.doesNotMatch(host,/case 'uxPublishFrontend':/);
 assert.doesNotMatch(ui,/uxPublishFrontend|uxFrontendPublishing/);
});

test('developer checkpoints resume at first unfinished criterion or final verification',()=>{
 const {resumeIndex}=require('../src/developer-checkpoint-recovery');
 assert.equal(resumeIndex([{status:'complete'},{status:'already-implemented'},{status:'pending'}]),2);
 assert.equal(resumeIndex([{status:'complete'},{status:'green-verified'}]),1);
 assert.equal(resumeIndex([{status:'complete'},{status:'already-implemented'}]),2);
 assert.equal(resumeIndex([]),-1);
});
test('AI timeout and allowance errors wait one minute before retry; auth failure does not retry',async()=>{
 const {withCooldown}=require('../src/developer-checkpoint-recovery');
 const waits=[];let attempts=0;
 const result=await withCooldown(async()=>{if(++attempts===1)throw Error('AI request timed out');if(attempts===2)throw Object.assign(Error('rate limit'),{status:429});return 'ok';},{delay:async ms=>waits.push(ms)});
 assert.equal(result,'ok');assert.deepEqual(waits,[60000,60000]);
 await assert.rejects(withCooldown(async()=>{throw Object.assign(Error('forbidden'),{status:403});},{delay:async()=>assert.fail('no cooldown for authorization')}),/forbidden/);
});
test('preview persists accepted source before dependencies and resumes without generating it again',()=>{
 const flow=host.slice(host.indexOf('async function runDeveloperDraftPreview('),host.indexOf('async function runDeveloperBrAutomation('));
 assert.ok(flow.indexOf("status:'source-ready'")<flow.indexOf("Preparing dependencies and local runtime"));
 assert.match(flow,/verifyCheckpoint\(run.worktree,savedPreview.checkpoint\)/);
 assert.match(flow,/if\(resumePreview\)/);
});

test('development setup is checkpointed before AI planning, and final build checkpoint precedes runtime',()=>{
 const flow=host.slice(host.indexOf('async function runDeveloperBrAutomation('),host.indexOf('async function runDeveloperDeliveryChecks('));
 assert.match(flow,/record\.setupComplete=true;await save\('plan'\)/);
 assert.match(flow,/if\(resuming&&failedCriterionIndex<0\)resuming=false/);
 assert.match(flow,/record\.steps\.build=true;await capture\(\);await save\('local'\)/);
});
