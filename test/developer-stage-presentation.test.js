'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const p=require('../src/developer-stage-presentation');
const scope={projectId:'demo',brId:'BR-026',revision:3,approvalSha:'a'};
const draft={...scope,initial:true,checkpoint:{files:{}},status:'untested-preview'};
test('completed drafts survive runtime stop and return directly to Full Development',()=>{
 assert.equal(p.nextStage({scope,saved:{...draft,preDevelopment:true}}),'initial');
 assert.equal(p.nextStage({scope,saved:{...draft,preDevelopment:false}}),'full');
 assert.equal(p.nextStage({scope,saved:{...draft,partialPreview:true}}),'pre');
 assert.equal(p.nextStage({scope,saved:{...draft,revision:2}}),'pre');
 assert.equal(p.nextStage({scope,saved:{...draft,projectId:'other'}}),'pre');
 assert.equal(p.nextStage({scope,record:{...scope,checkpoint:{},preflightCheckpoint:true,status:'needs-attention'}}),'full');
});
test('only selected BR marker is hidden; real feature name and other BRs stay intact',()=>{
 const input='<a>Products <span data-atgv-br-preview="BR-026" style={{color:"#dc2626"}}>BR-026</span></a><span data-atgv-br-preview="BR-027">BR-027</span>';
 const after=p.hideDraftMarkers(input,'BR-026');
 assert.match(after,/Products/);assert.match(after,/data-atgv-br-reference="BR-026"/);
 assert.match(after,/data-atgv-br-preview="BR-027">BR-027/);
 assert.doesNotMatch(after,/>BR-026</);
 assert.equal(p.visibleDraftMarkers(after,'BR-026'),false);
 assert.equal(p.visibleDraftMarkers('BR-026 · Local pre-development draft','BR-026'),true);
 assert.match(p.DRAFT_GUIDE,/small red BR number/);assert.match(p.FULL_GUIDE,/non-rendered metadata/);
});
test('webview and host use checkpoint routing and full-development annotation policy',()=>{
 const root=path.join(__dirname,'..'),ui=fs.readFileSync(path.join(root,'media/start.js'),'utf8'),rt=fs.readFileSync(path.join(root,'src/lib/runtime/extension-runtime.js'),'utf8');
 assert.match(ui,/developerBrSavedStage==='full'\)return 'full'/);
 assert.match(ui,/else if\(msg.preDevelopment===false\)developerBrPreMode=false/);
 assert.match(rt,/nextStage==='full'\)return runDeveloperBrAutomation/);
 assert.match(rt,/stagePolicy\.DRAFT_GUIDE/);assert.match(rt,/\.FULL_GUIDE/);
 assert.match(rt,/presentation\.hideDraftMarkers\(before,brId\)/);
});

test('legacy subtitle is upgraded without changing normal heading and hidden for Full Development',()=>{
 const source='<h1>Products</h1><p className="hint">BR-026 · Local pre-development draft</p>';
 const red=p.upgradeLegacySubtitle(source,'BR-026','Create product records');
 assert.match(red,/Products/);
 assert.match(red,/data-atgv-br-preview="BR-026"/);
 assert.match(red,/#dc2626/);
 assert.match(red,/BR-026 · Create product records/);
 assert.doesNotMatch(red,/Local pre-development draft/);
 for(const input of [red,source]){
  const final=p.hideDraftMarkers(input,'BR-026');
  assert.match(final,/Products/);
  assert.doesNotMatch(final,/Local pre-development draft|Create product records/);
  assert.match(final,/data-atgv-br-reference="BR-026"/);
 }
});