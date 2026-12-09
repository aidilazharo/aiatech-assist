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

test('linked design states are advisory in Pre-development, but disconnected source still fails',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-preview-states-'));
 try{
  await fs.mkdir(path.join(root,'src'),{recursive:true});
  await fs.writeFile(path.join(root,'src/main.tsx'),"import {App} from './App'; App();");
  const app={path:'src/App.tsx',content:"export function App(){return <main><h1>Product List</h1><button>Create Product</button></main>}"};
  await fs.writeFile(path.join(root,app.path),app.content);
  const handoff=[{kind:'design',screens:[{name:'Product List — Empty State'},{name:'Create Product — Validation Errors'}]}];
  let result=await draft.inspectPreDevelopment(root,handoff,{files:[app],frontendRoots:['']});
  assert.equal(result.passed,true);assert.equal(result.issues.length,0);assert.equal(result.designWarnings.length,2);
  const detached={path:'src/Detached.tsx',content:'export function Detached(){return null;}'};
  await fs.writeFile(path.join(root,detached.path),detached.content);
  result=await draft.inspectPreDevelopment(root,handoff,{files:[detached],frontendRoots:['']});
  assert.equal(result.passed,false);assert.match(result.issues.join(';'),/not connected/);
  result=await draft.inspectPreDevelopment(root,handoff,{files:[app],before:[{relative:app.path,exists:true,content:app.content}],frontendRoots:['']});
  assert.equal(result.passed,false);assert.match(result.issues.join(';'),/No actual BR application code changed/);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
test('Pre-development prompt includes linked design as reference, not a fidelity gate',()=>{
 const prompt=draft.fallbackPrompt({brId:'BR-026',revision:1,brText:'Create product records',stackId:'custom',source:{files:['src/App.tsx']},approvedDesignHandoff:[{screens:[{name:'Product List — Empty State'}]}]});
 assert.match(prompt,/Product List — Empty State/);assert.match(prompt,/advisory/);assert.match(prompt,/share one routed component/);
});

test('existing feature route accepts integrated validation without adding a BR menu',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-native-feature-'));
 try{
  const helper={path:'src/features/products/validation.ts',content:'export const valid=(x)=>Boolean(x)'};
  const files=[
   {path:'src/main.tsx',content:"import {routes} from './routes'; console.log(routes);"},
   {path:'src/routes.tsx',content:"export const routes=[{path:'products',lazy:()=>import('./features/products/ProductPage')}]"},
   {path:'src/features/products/ProductPage.tsx',content:"import {valid} from './validation'; export function ProductPage(){return <button disabled={!valid('x')}>Save</button>}"},
   helper
  ];
  for(const file of files){const full=path.join(root,file.path);await fs.mkdir(path.dirname(full),{recursive:true});await fs.writeFile(full,file.content);}
  const result=await draft.inspectPreDevelopment(root,[],{files:[helper],frontendRoots:[''],brId:'BR-028'});
  assert.equal(result.passed,true,result.issues.join('; '));assert.equal(result.previewRoute,'/products');
  await fs.writeFile(path.join(root,'src/features/products/ProductPage.tsx'),'export function ProductPage(){return <button>Save</button>}');
  const detached=await draft.inspectPreDevelopment(root,[],{files:[helper],frontendRoots:[''],brId:'BR-028'});
  assert.equal(detached.passed,false);assert.match(detached.issues.join('; '),/not connected/);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
