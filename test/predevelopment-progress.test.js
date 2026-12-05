'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const ui=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
const host=fs.readFileSync(path.join(__dirname,'../src/lib/runtime/extension-runtime.js'),'utf8');
test('Pre-development ring accounts for all nine stages without marking formal delivery passed',()=>{
 const source=ui.slice(ui.indexOf('function developerStageRingModel('),ui.indexOf('function renderDeveloperStageRing('));
 const model=vm.runInNewContext(source+';developerStageRingModel');
 assert.equal(model({stage:'red',preview:true,preDevelopment:true,completed:2}).percent,22);
 assert.equal(model({stage:'verify',preview:true,preDevelopment:true,completed:9}).percent,100);
 assert.match(model({stage:'verify',preview:true,preDevelopment:true,completed:9}).title,/untested/);
});
test('pre-development explicitly skips five TDD stages and retains real runtime verification',()=>{
 const flow=host.slice(host.indexOf('async function runDeveloperDraftPreview('),host.indexOf('async function runDeveloperBrAutomation('));
 assert.match(flow,/\['red','RED test creation'\].*\['green','GREEN test execution'\].*\['refactor','Refactor validation'\].*\['tests','Unit and regression tests'\].*\['build','Production build'\]/);
 assert.match(flow,/skipped:true/);
 assert.match(flow,/await launchUntestedDraftServer/);
 assert.doesNotMatch(flow,/await developerTdd\.runTests|await developerBR\.runChecks/);
});

test('Pre-development opens preview before optional full local index and does not gate on AI scan',()=>{
 const flow=host.slice(host.indexOf('async function runDeveloperDraftPreview('),host.indexOf('async function runDeveloperBrAutomation('));
 assert.match(flow,/if\(preDevelopment\)\{\s*const scanner=.*\n\s*initialScan=await scanner\.previewContext/);
 assert.match(flow,/\}else if\(initial\)\{\s*const scanner=/);
 assert.ok(flow.indexOf('await vscode.env.openExternal(vscode.Uri.parse(run.previewUrl))')<flow.indexOf('indexOnly:true'));
 assert.match(flow,/Post-preview indexing deferred; running preview retained/);
 assert.match(flow,/assertInspected\(manifest.files,initialScan\)/);
});

test('pre-development requires BR source integration before server launch without executing tests',()=>{
 const flow=host.slice(host.indexOf('async function runDeveloperDraftPreview('),host.indexOf('async function runDeveloperBrAutomation('));
 assert.match(flow,/review=await draft\.inspectPreDevelopment\(run\.worktree,handoff,\{files:manifest\.files,before,frontendRoots,check,brId\}\)/);
 assert.match(flow,/if\(!review\.passed\|\|review\.skipped\)throw Error/);
 assert.match(flow,/const previewIdentity=atgvJobHash\(\{[^}]*design:designSource\.fingerprint,[^}]*preDevelopmentIntegrationVersion:preDevelopment\?7:undefined\}\)/);
 assert.match(flow,/PREDEVELOPMENT_IMPLEMENTATION_RULE/);
 assert.ok(flow.indexOf('review=await draft.inspectPreDevelopment')<flow.lastIndexOf('await launchUntestedDraftServer'));
 assert.match(flow,/Pre-development design review warning \(not a gate\)/);
 assert.match(flow,/if\(initial\|\|preDevelopment\)await auditOutput\(false\)/);
});

test('Pre-development opens the selected BR route for automatic and manual preview, not a generic home',()=>{
 const flow=host.slice(host.indexOf('async function runDeveloperDraftPreview('),host.indexOf('async function runDeveloperBrAutomation('));
 assert.match(flow,/BR PREVIEW ROUTE \(MANDATORY\)/);
 assert.match(flow,/run\.brPreviewRoute=review\.previewRoute/);
 assert.match(flow,/brPreviewRoute:run\.brPreviewRoute/);
 assert.match(host,/run\.previewUrl=draft\.brPreviewUrl\(proof\.url,run\.brId,run\.brPreviewRoute\)/);
 assert.match(host,/run\.preDevelopment\?draft\.brPreviewUrl\(proof\.url,run\.brId,run\.brPreviewRoute\):proof\.url/);
 assert.doesNotMatch(flow,/openExternal\(vscode\.Uri\.parse\(run\.apiUrl\)\)/);
});

test('mock recovery happens after durable source checkpoint and partial preview remains openable',()=>{
 const flow=host.slice(host.indexOf('async function runDeveloperDraftPreview('),host.indexOf('async function runDeveloperBrAutomation('));
 assert.ok(flow.indexOf('const sourceCheckpoint=await developerTdd.captureCheckpoint')<flow.indexOf('run.brMockContract=await mock.recover'));
 assert.match(flow,/run\.partialPreview\?'source-ready':'complete'/);
 assert.match(host,/run\.previewKind='mock-api'/);
 assert.match(host,/run\.partialPreview\?'partial':'complete'/);
 assert.match(host,/prior\.previewKind!=='mock-api'/);
});
