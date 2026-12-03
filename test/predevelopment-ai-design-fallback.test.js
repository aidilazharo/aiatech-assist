'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const draft=require('../src/developer-preview-mode'),policy=require('../src/design-source-policy'),output=require('../src/project-predevelopment-output');
test('only pre-development accepts missing or stale designer handoff',async()=>{
 await assert.rejects(draft.resolvePreviewHandoff(async()=>null),/no approved design/);
 const result=await draft.resolvePreviewHandoff(async()=>null,{preDevelopment:true});
 assert.deepEqual(result.handoff,[]);assert.match(result.fallbackReason,/no approved design/);
 const valid=[{kind:'design',screens:[{name:'Products'}]}];
 assert.deepEqual(await draft.resolvePreviewHandoff(async()=>valid,{preDevelopment:true}),{handoff:valid,fallbackReason:''});
 const stale=async()=>{throw Error('The shared UI/UX handoff belongs to an older BR snapshot.');};
 assert.ok((await draft.resolvePreviewHandoff(stale,{preDevelopment:true})).fallbackReason);
 await assert.rejects(draft.resolvePreviewHandoff(async()=>{throw Error('Forbidden');},{preDevelopment:true}),/Forbidden/);
});
test('fallback prompt requests runnable source, not invented approval',()=>{
 const prompt=draft.fallbackPrompt({brId:'BR-026',revision:1,brText:'Create product records',stackId:'custom',source:{files:['frontend/src/App.tsx']},frontendRoots:['frontend']});
 assert.match(prompt,/Create product records/);assert.match(prompt,/AI-generated design/);assert.match(prompt,/frontend\/src\/App.tsx/);
 assert.match(prompt,/nonempty files array/);assert.doesNotMatch(prompt,/Never invent your own visual design/);
 assert.throws(()=>policy.guardVisualFiles([{path:'src/App.tsx'}],{}),/reference required/);
 assert.equal(policy.guardVisualFiles([{path:'src/App.tsx'}],{},{preDevelopmentFallback:true}),true);
});
test('fallback output is explicitly unapproved and contains no approved prototype',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-fallback-'));
 try{
  const result=await output.begin(root,'BR-026',1,[],{aiFallback:true,reason:'No design'});
  assert.deepEqual(result.sources,[]);
  const m=JSON.parse(await fs.readFile(path.join(result.dir,'manifest.json'),'utf8'));
  assert.equal(m.designSource,'ai-generated-fallback');assert.equal(m.designerApproved,false);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(result.dir,'design-reference.json'),'utf8')),[]);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
