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

test('Initial Development uses the preview controller without a separate eye action and cannot mark delivery as tested',()=>{
 const html=fs.readFileSync(path.join(__dirname,'..','test','generated','extension-source.txt'),'utf8');
 const js=fs.readFileSync(path.join(__dirname,'..','media','start.js'),'utf8');
 assert.match(html,/id="projectPreviewWithoutTests"/);
 assert.doesNotMatch(html,/id="developerBrPreviewDraft"/);
 assert.doesNotMatch(html,/Preview Draft \(No Tests?\)/);
 assert.match(html,/case 'developerBrPreviewDraft'/);
 assert.match(html,/await launchUntestedDraftServer/);
 assert.match(html,/run\.checksPassed=false/);
 assert.match(js,/developerBrDone=msg\.stage==='complete'&&!developerBrPreviewOnly/);
 assert.match(js,/developerBrDraftPhases/);
 assert.match(js,/developerBrDraftReady=msg\.stage==='complete'/);
 assert.match(js,/projectDraftPreviewEnabled\(\)/);
 assert.match(js,/send\('developerBrPreviewDraft',\{brId:developerBrSelected,initial:true\}\)/);
});


test('draft prompt specifies nonempty bounded application file manifest',()=>{
 const prompt=preview.draftPrompt({brId:'BR-012',revision:1,brText:'Person names',stackId:'react',source:{files:[],previews:[]},approvedDesignHandoff:[{screens:[{name:'Person names'}]}]});
 assert.match(prompt,/nonempty files array containing 1 to 32/);
 assert.match(prompt,/Do not list unchanged files, return an empty files array/);
 assert.match(prompt,/complete UTF-8 replacement file/);
});
test('manifest feedback distinguishes malformed, empty, missing and oversized responses without logging code',()=>{
 const err=Error('AI file manifest must contain 1–32 files.');
 for(const [raw,expected] of [['','no response'],['not JSON','invalid JSON'],['{"files":[]}', 'files count: 0'],['{"summary":"private source content"}','missing files array'],[JSON.stringify({files:Array(33).fill({path:'src/private.ts',content:'private source content'})}),'files count: 33']]){
  const feedback=preview.manifestFeedback(raw,err);
  assert.ok(feedback.includes(expected));assert.match(feedback,/No generated files were written/);
  assert.doesNotMatch(feedback,/private source content|src\/private.ts/);
 }
});
test('initial preview retries invalid manifests before any generated file is written',()=>{
 const host=fs.readFileSync(path.join(__dirname,'../src/lib/runtime/extension-runtime.js'),'utf8');
 const run=host.slice(host.indexOf('async function runDeveloperDraftPreview('),host.indexOf('async function runDeveloperBrAutomation('));
 assert.match(run,/for\(let attempt=0;attempt<3;attempt\+\+\)/);
 assert.match(run,/try\{\s*raw=focused[^]*?manifest=developerTdd\.guardManifest\(raw,\{kind:'code'\}\);[^]*?\}catch\(error\)\{[^]*?draft\.manifestFeedback\(raw,raw\?error:Error\(error\?\.code==='AI_PREVIEW_RECOVERY_EXHAUSTED'\?error\.message:previewModelRecovery\.classification\(error\)\)\)[^]*?continue;/);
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

test('focused repair merges a frontend delta with the prior backend candidate and guards paths',()=>{
 const backend={path:'server/index.mjs',content:'export const api=1;'};
 const app={path:'src/App.tsx',content:'export function App(){return <h1>Person names</h1>}'};
 assert.deepEqual(preview.mergeCandidate([backend],[app]),[backend,app]);
 assert.deepEqual(preview.mergeCandidate([backend,app],[{...app,content:'new'}]),[backend,{...app,content:'new'}]);
 assert.throws(()=>preview.mergeCandidate([app],[{...app,path:'src/app.tsx'}]),/casing changed/);
 assert.equal(preview.isFrontendFile(app,['']),true);
 assert.equal(preview.isFrontendFile(backend,['']),false);
 assert.equal(preview.isFrontendFile({path:'src/atgv-design/App.tsx'},['']),false);
 assert.equal(preview.isFrontendFile(app,['ReactTS_Frontend']),false);
});
test('focused frontend repair explicitly overrides backend-only classification and keeps exact existing entry',()=>{
 const handoff=[{screens:[{name:'Person names'}]}];
 const context={'src/App.tsx':'export function App(){return null}','server/index.mjs':'export const api=1;'};
 const candidate=[{path:'server/index.mjs',content:'export const api=2;'}];
 const args={brId:'BR-012',brText:'Person names CRUD',handoff,targets:{roots:['.'],entryFiles:['src/App.tsx']},context,candidate,feedback:'files count: 0',designSystemGuide:'Use existing layout'};
 const prompt=preview.frontendRepairPrompt(args);
 for(const expected of ['NOT backend-only','nonempty JSON file manifest','src/App.tsx','Person names','files count: 0','export const api=2;'])assert.ok(prompt.includes(expected),expected);
 const complementary=preview.complementaryPrompt(args);
 assert.match(complementary,/remaining backend\/API\/persistence/);
 assert.match(complementary,/An empty complementary result is not a successful standalone draft/);
});
test('draft recovery requires cumulative nonempty guarded code and keeps UI validation before launch',()=>{
 const host=fs.readFileSync(path.join(__dirname,'../src/lib/runtime/extension-runtime.js'),'utf8');
 const run=host.slice(host.indexOf('async function runDeveloperDraftPreview('),host.indexOf('async function runDeveloperBrAutomation('));
 assert.match(run,/requiredPaths:frontendTargets\.entryFiles/);
 assert.match(run,/draft\.frontendRepairPrompt\(/);
 assert.match(run,/draft\.complementaryPrompt\(/);
 assert.match(run,/draft\.mergeCandidate\(rejectedFiles,manifest\.files\)/);
 assert.match(run,/manifest=developerTdd\.guardManifest\(JSON\.stringify/);
 assert.match(run,/pendingComplement=true;focusNext=true/);
 assert.match(run,/if\(!review\.passed\|\|review\.skipped\)throw Error/);
 assert.ok(run.indexOf('draft.inspectRealPreview')<run.indexOf('await launchUntestedDraftServer'));
 assert.doesNotThrow(()=>new Function(host));
});

test('bounded preview recovery generates frontend and backend files individually and retries malformed responses',async()=>{
 const guard=require('../src/developer-tdd').guardManifest;
 const replies=[
  {summary:'Create and persist person names',paths:['server/api.js','src/App.tsx']},
  {summary:'wrong response',files:[]},
  {summary:'api',files:[{path:'server/api.js',content:'export const api = 2;'}]},
  {summary:'ui',files:[{path:'src/App.tsx',content:'export const App = () => "Person names";'}]}
 ];
 const schemas=[];
 const result=JSON.parse(await preview.recoverSourceManifest({prompt:'Person names CRUD',mode:'full',guard,request:async(prompt,schema)=>{schemas.push(schema.name);return JSON.stringify(replies.shift());}}));
 assert.deepEqual(result.files.map(x=>x.path),['server/api.js','src/App.tsx']);
 assert.deepEqual(schemas,['atgv_source_plan','atgv_source_manifest','atgv_source_manifest','atgv_source_manifest']);
});
test('bounded preview recovery rejects empty standalone plans and protected paths',async()=>{
 const guard=require('../src/developer-tdd').guardManifest;
 const base={prompt:'Person names CRUD',mode:'full',guard};
 await assert.rejects(preview.recoverSourceManifest({...base,request:async()=>JSON.stringify({summary:'nothing',paths:[]})}),/1–32/);
 await assert.rejects(preview.recoverSourceManifest({...base,request:async()=>JSON.stringify({summary:'bad',paths:['../secret.js']})}),/Unsafe/);
});

test('preview failures and cancellation reach the durable workflow journal',()=>{
 const host=fs.readFileSync(path.join(__dirname,'../src/lib/runtime/extension-runtime.js'),'utf8');
 const run=host.slice(host.indexOf('async function runDeveloperDraftPreview('),host.indexOf('async function runDeveloperBrAutomation('));
 assert.match(run,/const focused=!fallback&&attempt>0&&focusNext&&rejectedFiles\.length>0&&frontendRoots\.length>0&&frontendTargets\.entryFiles\.length>0/);
 assert.match(run,/focusNext=focused&&rejectedFiles\.length>0/);
 assert.match(run,/return \{status:run\.status,error:abort\.signal\.aborted\?Object\.assign\(Error\('Draft preview cancelled\.'\),\{name:'AbortError'\}\):error\}/);
 assert.match(host,/case 'developerBrPreviewDraft':\{const outcome=await runDeveloperDraftPreview[^]*?if\(outcome\?\.error\)atgvJobError=outcome\.error;break;\}/);
});

test('publication identity rejects a stale revision, fingerprint and Jira Epic remapping',()=>{
 const br={id:'BR-012',status:'approved',approvedRevision:2,approvedContent:{title:'Person names',objective:'Create and persist names',features:[]}};
 const register={brs:[br],synced:{'BR-012':{key:'TC-712',issueId:'101'}}};
 const pin=preview.publicationIdentity(register,'BR-012');
 assert.deepEqual(preview.assertPublicationIdentity(pin,register,'BR-012'),pin);
 assert.throws(()=>preview.assertPublicationIdentity(pin,{...register,brs:[{...br,approvedRevision:3}]},'BR-012'),/identity, revision or fingerprint changed/);
 assert.throws(()=>preview.assertPublicationIdentity(pin,{...register,brs:[{...br,approvedContent:{...br.approvedContent,title:'Other requirement'}}]},'BR-012'),/identity, revision or fingerprint changed/);
 assert.throws(()=>preview.assertPublicationIdentity(pin,{...register,synced:{'BR-012':{key:'TC-999',issueId:'102'}}},'BR-012'),/identity, revision or fingerprint changed/);
});
test('per-file recovery uses complete original content, reports progress and rejects unchanged source',async()=>{
 const guard=require('../src/developer-tdd').guardManifest;
 const original='export const old = 1;\n'+'// source\n'.repeat(1000);
 const events=[],reads=[];
 let attempts=0;
 const raw=await preview.recoverSourceManifest({prompt:'Approved BR',mode:'full',guard,
  getOriginal:async name=>{reads.push(name);return original;},onProgress:async event=>events.push(event),
  request:async(prompt,schema)=>{
   if(schema.name==='atgv_source_plan')return JSON.stringify({summary:'Implement approved feature',paths:['src/App.tsx']});
   assert.ok(prompt.includes(JSON.stringify(original)));
   attempts++;
   return JSON.stringify({summary:'implementation',files:[{path:'src/App.tsx',content:attempts===1?original:'export const App = () => "Person names";'}]});
  }});
 assert.deepEqual(reads,['src/App.tsx']);assert.equal(attempts,2);
 assert.deepEqual(events,[{stage:'file',index:1,total:1,path:'src/App.tsx'}]);
 assert.equal(JSON.parse(raw).files.length,1);
});
test('isolated recovery reads a tracked full UTF-8 file and blocks protected or untracked files',async t=>{
 const fsp=require('node:fs/promises'),os=require('node:os');
 const root=await fsp.mkdtemp(path.join(os.tmpdir(),'atgv-recovery-source-'));
 t.after(()=>fsp.rm(root,{recursive:true,force:true}));
 await fsp.mkdir(path.join(root,'src'));
 const body='export const existing = 1;\n'+'// complete source\n'.repeat(1000);
 await fsp.writeFile(path.join(root,'src','App.tsx'),body);
 await fsp.writeFile(path.join(root,'src','untracked.ts'),'export const other = true;');
 const git=async()=> 'src/App.tsx';
 const scan={eligiblePaths:['src/App.tsx'],context:Object.create(null)};
 assert.equal(await preview.recoverySource(root,'src/App.tsx',{scan,git}),body);
 assert.equal(scan.context['src/App.tsx'],body);
 assert.equal(await preview.recoverySource(root,'src/new.ts',{git}),null);
 await assert.rejects(preview.recoverySource(root,'src/untracked.ts',{git}),/untracked/);
 await assert.rejects(preview.recoverySource(root,'../private.ts',{git}),/Unsafe/);
 await assert.rejects(preview.recoverySource(root,'src/app.tsx',{git}),/casing/);
});
test('preview runtime revalidates publication before guarded write and launch',()=>{
 const host=fs.readFileSync(path.join(__dirname,'../src/lib/runtime/extension-runtime.js'),'utf8');
 const run=host.slice(host.indexOf('async function runDeveloperDraftPreview('),host.indexOf('async function runDeveloperBrAutomation('));
 assert.match(run,/draft\.assertPublicationIdentity\(publication,latest,brId\)/);
 assert.match(run,/atgvJobHash\(current\)!==approvedHandoffDigest/);
 assert.match(run,/await revalidatePublication\(\);\s*let review;\s*try\{\s*const written=await developerBR\.writeGenerated/);
 assert.match(run,/await developerBR\.attachDependencies[^]*?await revalidatePublication\(\);[^]*?await launchUntestedDraftServer/);
 assert.match(run,/recoverySource:async name=>/);
 assert.match(run,/Generating source file /);
});
