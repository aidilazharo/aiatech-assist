'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../src/lib/runtime/extension-runtime.js'),'utf8');
const full=source.slice(source.indexOf('async function runDeveloperBrAutomation('),source.indexOf('async function runDeveloperDeliveryChecks('));
const draft=source.slice(source.indexOf('async function runDeveloperDraftPreview('),source.indexOf('async function runDeveloperBrAutomation('));
test('Full Development migrates exact starter tests and repairs discovery before baseline',()=>{
 const migration=full.indexOf('const retiredDemoTest=await starter.retireReactDemoTest');
 const api=full.indexOf('const retiredDemoApiTest=await starter.retireReactDemoApiTest');
 const repair=full.indexOf('const testScriptRepairs=await developerTdd.repairFixedFileTestCommands');
 const checkpoint=full.indexOf("record.preflightCheckpoint=true;await save('baseline')");
 const baseline=full.indexOf('const baseline=await developerTdd.runTests');
 const gate=full.indexOf('developerTdd.verifyBaseline(baseline)');
 assert.ok(migration>=0&&migration<api&&api<repair&&repair<checkpoint&&checkpoint<baseline&&baseline<gate);
});
test('setup recovery repeats baseline and preserves exact revision checks',()=>{
 assert.match(full,/resumingPreflight=storedTdd\.preflightCheckpoint===true&&storedTdd\.setupComplete!==true&&failedCriterionIndex<0/);
 assert.match(full,/resuming=!resumingPreflight/);
 assert.match(full,/\(storedTdd\.baseSha\|\|approval\.sha\)===nextBaseSha/);
 assert.match(full,/await developerTdd\.verifyCheckpoint\(storedTdd\.worktree,storedTdd\.checkpoint\)/);
});
test('initial development synchronizes and reuses only strictly reviewed source',()=>{
 assert.match(draft,/if\(initial\|\|preDevelopment\)\{\s*workspace=await sandbox\.syncDevelopment/);
 assert.match(draft,/await developerTdd\.verifyCheckpoint\(run\.worktree,priorPre\.checkpoint\)/);
 assert.match(draft,/reusablePre=reviewed\.passed===true&&!reviewed.skipped/);
 assert.match(draft,/draft\.requireApprovedHandoff\(handoff\)/);
 assert.match(full,/const workspace=initialDraft\?await sandbox\.prepare/);
});
