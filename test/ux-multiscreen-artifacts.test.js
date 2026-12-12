'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const renderer=require('../src/ux-prototype-export');
const style=require('../src/repository-design-style');
test('actual Qi token aliases resolve the repository brand palette',()=>{
 const source=style.extract([{path:'qi-tokens.css',content:':root{--qi-button-primary-surface:#E00842;--qi-text-default:#14181C;--qi-surface-default:#FFFFFF;}'}]);
 assert.equal(source.colors.accent,'#e00842');assert.equal(source.colors.ink,'#14181c');
});
test('multi-screen repository preview renders explicit form controls and retains other screens',()=>{
 const repositorySource={hasDesign:true,style:{colors:{accent:'#e00842'}}};
 const record={key:'TC-1202',exists:true,status:'review',revisionNumber:4,repositorySource,prototype:{screens:[{name:'Products',components:['Form with required fields: Product name, Unit price (MYR), Quantity; primary button: Create product.'],interactions:[]},{name:'Person names',components:['Name label, input; 1–100 characters after trimming; empty message “No people”; Add button; Edit and Delete buttons; Save and Cancel buttons'],interactions:[]}]}};
 const html=renderer.render(record);assert.match(html,/Design simulation/);assert.match(html,/Create product/);assert.match(html,/Person names/);assert.match(html,/single-field-crud/);assert.match(html,/#e00842/);assert.doesNotMatch(html,/Repository-grounded design specification/);
});
test('preview has no stale comparison call and tracks rendered artifacts',()=>{
 const js=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
 assert.doesNotMatch(js,/uxRevisionComparisonElement\(uxPipeline\)/);assert.match(js,/function uxReviewArtifactsReady/);assert.match(js,/updateUxReviewArtifactState\(\)/);
});

test('approval reaches authoritative host even if preview artifact messages have not arrived',()=>{
 const js=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
 const start=js.indexOf("$('uxApproveDesign').addEventListener('click'"),end=js.indexOf("$('uxRejectDesign').addEventListener('click'",start);
 const handler=js.slice(start,end);assert.ok(start>=0&&end>start);
 assert.doesNotMatch(handler,/!uxReviewArtifactsReady\(\)/);assert.match(handler,/uxPipelineDecide/);assert.match(handler,/uxReviewPending\(\)/);assert.match(handler,/Verifying saved design artifacts/);
 assert.match(js,/Select Approve and Publish to open the pull request/);
 assert.match(js,/uxReadyForPreview\(\)&&!uxReviewArtifactsReady\(\)/);
});

test('document design progress retains workflow steps and summary without a bottom progress bar',()=>{
 const js=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
 const start=js.indexOf('function renderUxProgress(){'),end=js.indexOf('function renderUxFrameworkAvailability',start);
 assert.ok(start>=0&&end>start);const render=js.slice(start,end);
 assert.match(render,/UX_STAGES\.forEach/);assert.match(render,/uxProgressSummary/);
 assert.doesNotMatch(render,/createElement\(['"]progress['"]\)/);
});
