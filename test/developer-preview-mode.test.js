'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {normalizeProjectInput}=require('../src/projects');
const preview=require('../src/developer-preview-mode');

test('project preview defaults off and is strictly project scoped',()=>{
 const a=normalizeProjectInput({name:'Alpha',settings:{development:{previewWithoutTests:true}}});
 const b=normalizeProjectInput({name:'Beta'});
 assert.equal(preview.allowed(a),true);
 assert.equal(preview.allowed(b),false);
 assert.equal(a.settings.development.previewWithoutTests,true);
 assert.equal(b.settings.development.previewWithoutTests,false);
 assert.throws(()=>normalizeProjectInput({name:'Nope',settings:{development:{previewWithoutTests:'true'}}}),/boolean/);
 assert.throws(()=>normalizeProjectInput({name:'Nope',settings:{development:{previewWithoutTests:1}}}),/boolean/);
 assert.throws(()=>preview.requireAllowed(b),/Enable Allow untested/);
 assert.doesNotThrow(()=>preview.requireAllowed(a));
});

test('project preview survives partial updates and can be explicitly disabled',()=>{
 const base=normalizeProjectInput({name:'Alpha',settings:{development:{previewWithoutTests:true},github:{owner:'team',repo:'a'}}});
 const after=normalizeProjectInput({name:'New Alpha'},base);
 assert.equal(after.settings.development.previewWithoutTests,true);
 assert.equal(after.settings.github.owner,'team');
 const off=normalizeProjectInput({name:'New Alpha',settings:{development:{previewWithoutTests:false}}},after);
 assert.equal(preview.allowed(off),false);
});

test('preview AI prompt cannot request changes to tests or dependency manifests',()=>{
 const prompt=preview.draftPrompt({brId:'BR-001',revision:1,brText:'Person name can be added.',stackId:'react',source:{files:['src/App.tsx','server/index.mjs'],previews:[]},approvedDesignHandoff:[{kind:'ux-ticket',sourceTicketKey:'TC-210',number:3,designFramework:'aia-qi',screens:[{name:'People',components:['Add name button'],interactions:['Create person']}]}]});
 assert.match(prompt,/UNTESTED/);
 assert.match(prompt,/Do not create or modify tests/);
 assert.match(prompt,/existing dev\/start command/);
 assert.match(prompt,/Person name can be added/);
 assert.match(prompt,/COMPLETE LINKED APPROVED UI\/UX DESIGN/);
 assert.match(prompt,/TC-210/);
 assert.throws(()=>preview.draftPrompt({brId:'../../oops'}),/Invalid BR/);
 assert.equal(preview.status({worktree:'/tmp/draft'}).checksPassed,false);
 assert.equal(preview.status({worktree:'/tmp/draft'}).productionReady,false);
});

test('UI and controller have a separate preview action and cannot mark delivery as tested',()=>{
 const html=fs.readFileSync(path.join(__dirname,'..','test','generated','extension-source.txt'),'utf8');
 const js=fs.readFileSync(path.join(__dirname,'..','media','start.js'),'utf8');
 assert.match(html,/id="projectPreviewWithoutTests"/);
 assert.match(html,/id="developerBrPreviewDraft"[^>]*aria-label="Preview Draft"[^>]*><svg[^>]+aria-hidden="true"/);
 assert.doesNotMatch(html,/Preview Draft \(No Tests?\)/);
 assert.match(html,/case 'developerBrPreviewDraft'/);
 assert.match(html,/await launchUntestedDraftServer/);
 assert.match(html,/run\.checksPassed=false/);
 assert.match(js,/developerBrDone=msg\.stage==='complete'&&!developerBrPreviewOnly/);
 assert.match(js,/developerBrDraftPhases/);
 assert.match(js,/developerBrDraftReady=msg\.stage==='complete'/);
 assert.match(js,/projectDraftPreviewEnabled\(\)/);
 assert.match(js,/developerBrPreviewDraft'\)\.addEventListener/);
});


test('draft prompt specifies nonempty bounded application file manifest',()=>{
 const prompt=preview.draftPrompt({brId:'BR-012',revision:1,brText:'Person names',stackId:'react',source:{files:[],previews:[]},approvedDesignHandoff:[{screens:[{name:'Person names'}]}]});
 assert.match(prompt,/nonempty files array containing 1 to 32/);
 assert.match(prompt,/Do not list unchanged files, return an empty files array/);
 assert.match(prompt,/complete UTF-8 replacement file/);
});
test('manifest feedback distinguishes malformed, empty, missing and oversized responses without logging code',()=>{
 const err=Error('AI file manifest must contain 1–32 files.');
 for(const [raw,expected] of [['not JSON','invalid JSON'],['{"files":[]}', 'files count: 0'],['{"summary":"private source content"}','missing files array'],[JSON.stringify({files:Array(33).fill({path:'src/private.ts',content:'private source content'})}),'files count: 33']]){
  const feedback=preview.manifestFeedback(raw,err);
  assert.ok(feedback.includes(expected));assert.match(feedback,/No generated files were written/);
  assert.doesNotMatch(feedback,/private source content|src\/private.ts/);
 }
});
test('initial preview retries invalid manifests before any generated file is written',()=>{
 const host=fs.readFileSync(path.join(__dirname,'../src/lib/runtime/extension-runtime.js'),'utf8');
 const run=host.slice(host.indexOf('async function runDeveloperDraftPreview('),host.indexOf('async function runDeveloperBrAutomation('));
 assert.match(run,/for\(let attempt=0;attempt<3;attempt\+\+\)/);
 assert.match(run,/try\{\s*manifest=developerTdd\.guardManifest\(raw,\{kind:'code'\}\);\s*\}catch\(error\)\{[^]*?draft\.manifestFeedback\(raw,error\)[^]*?continue;/);
 assert.ok(run.indexOf('draft.manifestFeedback')<run.indexOf('await developerBR.writeGenerated'));
 assert.doesNotMatch(run,/guardManifest\(raw,\{kind:'code',allowEmpty:true\}/);
});

test('draft repair prompt includes the actual rejected candidate and approved screen checklist',()=>{
 const prompt=preview.draftPrompt({brId:'BR-012',revision:1,brText:'Person CRUD',stackId:'react',
 source:{files:['src/App.tsx'],previews:[]},approvedDesignHandoff:[{screens:[{name:'Person names'}]}],
 retryLog:'Approved UI/UX screen "Person names" is not represented',rejectedFiles:[
 {path:'src/App.tsx',content:'export function App(){return <h1>People</h1>}'},
 {path:'server/api.js',content:'export const api = true;'}]});
 assert.match(prompt,/SCREEN IMPLEMENTATION CHECKLIST/);
 assert.match(prompt,/REJECTED CANDIDATE SOURCE/);
 assert.match(prompt,/<h1>People<\/h1>/);
 assert.match(prompt,/server\/api\.js/);
 assert.match(prompt,/complete cumulative changed-file manifest relative to the ORIGINAL repository/);
 assert.match(prompt,/visible approved screen heading/);
});
test('draft retry captures candidate only after guarded validation and rolls back before retry',()=>{
 const host=fs.readFileSync(path.join(__dirname,'../src/lib/runtime/extension-runtime.js'),'utf8');
 const run=host.slice(host.indexOf('async function runDeveloperDraftPreview('),host.indexOf('async function runDeveloperBrAutomation('));
 assert.match(run,/retryLog:designFailure,rejectedFiles/);
 assert.match(run,/await developerTdd\.restoreChanges\(before\);[^\n]*\n\s*rejectedFiles=manifest\.files\.map/);
 assert.ok(run.indexOf('developerTdd.guardManifest')<run.indexOf('rejectedFiles=manifest.files.map'));
});
