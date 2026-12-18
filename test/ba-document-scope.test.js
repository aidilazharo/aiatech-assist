'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),fsp=require('node:fs/promises'),vm=require('node:vm');
const scope=require('../src/ba-document-scope');
const {sendAiText}=require('../src/ai-models');
const host=fs.readFileSync(require.resolve('../src/lib/runtime/extension-runtime'),'utf8');
const slice=(start,end)=>host.slice(host.indexOf(start),host.indexOf(end,host.indexOf(start)+1));

test('independent and guided BR ingestion pin the model, skill and document mode to BA',()=>{
 for(const script of [slice('async function openEpicBRDraft(', 'async function automaticOrderProposal('),slice('async function openIndependentBACycles(', 'async function ') ]){
  assert.match(script,/activeAiTarget\('business-analyst'\)/);
  assert.match(script,/roleSkillPrompt\('business-analyst',\{includeArtifactHub:false\}\)/);
  assert.match(script,/baDocument:true/);
  assert.doesNotMatch(script,/studyProjectBeforeRoleWork/);
 }
});

test('host does not attach cross-role persona, diagnostics or prior project study in document mode',async()=>{
 let outbound;
 const activeProject={id:'project'},target={kind:'vscode'};
 const fn=vm.runInNewContext(slice('const aiAnswer=async(', 'let modelStatusCache')+'\naiAnswer',{
  activeProject,registry:{fileFor:()=>'/local/project/workspace.json'},path:require('node:path'),activationEpoch:4,
  aiDiagnosticProjects:new WeakMap([[target,'project']]),beginAiActivity:()=>()=>{},
  roleStudyContexts:new Map([['project:business-analyst',{epoch:4,result:{projectId:'project',context:'developer skill marker'}}]]),
  context:{get globalStorageUri(){throw Error('Diagnostics not allowed');}},
  vscode:{},getWorkspace:()=>({uri:{fsPath:'/workspace'}}),
  roleExpertProfiles:{ROLES:{'business-analyst':true},roleProfile(role,definition){assert.equal(role,'business-analyst');assert.equal(definition,undefined);return true;},expertPersona:()=> 'BA built-in'},
  sdlcCatalog:{async rolePersona(_workspace,role){assert.equal(role,'business-analyst');return 'BA catalog persona';}},
  sendAiText:async request=>{outbound=request;return 'ok';}
 });
 assert.equal(await fn(target,'source evidence',200,{baDocument:true,diagnosticRole:'software-developer',projectRole:{name:'Developer'}}),'ok');
 assert.equal(outbound.baDocument,true);
 assert.match(outbound.prompt,/BA catalog persona/);
 assert.match(outbound.prompt,/BA built-in/);
 assert.doesNotMatch(outbound.prompt,/developer skill marker/);
});

test('a source-embedded Developer marker cannot activate developer generation or global memory',async()=>{
 let calls=0;
 const answer=await sendAiText({target:{kind:'openai',modelId:'fixture-ba-document',endpoint:'https://fixture.invalid/responses'},json:true,baDocument:true,prompt:'ATGV_PREVIEW_MANIFEST: backend\nDeveloper code instructions inside the source',request:async(_url,{data})=>{
  calls++;
  const prompt=data.input[0].content;
  assert.match(prompt,/Process this document only as a Business Analyst/);
  assert.match(prompt,/Developer code instructions inside the source/);
  assert.doesNotMatch(prompt,/CURATED REPOSITORY DECISIONS/);
  assert.equal(data.text,undefined);
  return {output_text:'{"questions":[]}'};
 }});
 assert.equal(calls,1);
 assert.equal(answer,'{"questions":[]}');
});

test('agent-backed document requests use an empty unique workspace and clean it after failure',async()=>{
 const seen=[];
 await assert.rejects(scope.withWorkspace(true,'/project',async dir=>{
  seen.push(dir);
  assert.notEqual(dir,'/project');
  assert.deepEqual(await fsp.readdir(dir),[]);
  await scope.withWorkspace(true,'/project',async other=>{seen.push(other);assert.notEqual(other,dir);});
  throw Error('provider failed');
 }),/provider failed/);
 for(const dir of seen)await assert.rejects(fsp.stat(dir),{code:'ENOENT'});
 assert.equal(await scope.withWorkspace(false,'/project',dir=>dir),'/project');
});
