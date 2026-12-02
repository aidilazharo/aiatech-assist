'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const ui=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
const host=fs.readFileSync(path.join(__dirname,'../src/lib/runtime/extension-runtime.js'),'utf8');
test('reviewed preview exposes Full Development and passes fromInitial explicitly',()=>{
 assert.match(ui,/fullReady\?'▶ Start Full Development'/);
 assert.match(ui,/const fromInitial=fullReady\|\|/);
 assert.match(ui,/send\('developerBrRun',\{brId:developerBrSelected,fromInitial\}\)/);
 const flow=host.slice(host.indexOf('async function runDeveloperBrAutomation('),host.indexOf('async function runDeveloperDeliveryChecks('));
 assert.match(flow,/resumeRequested=!fromInitial/);
 assert.match(flow,/verifyCheckpoint\(initialDraft.worktree,initialDraft.checkpoint\)/);
 assert.match(flow,/sandbox\.prepare\(aiRoot\(\),repoRoot,approval\)/);
 assert.doesNotMatch(flow,/developerBR\.createWorktree/);
});
test('UI UX approval remains local; legacy publication cannot create a branch',()=>{
 const publish=host.slice(host.indexOf("case 'uxPublishFrontend':"),host.indexOf("case 'uxPipelineDecide':"));
 assert.match(publish,/publication is retired/);
 assert.doesNotMatch(publish,/publishDesign|ensureRelease|mergeReviewed/);
 assert.match(ui,/\$\('uxPublishFrontend'\)\.classList\.add\('hidden'\)/);
});
