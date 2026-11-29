'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {resolveAiTarget,sendAiText}=require('../src/ai-models');
const {codexText,checkCodex,codexBinary,readOutput}=require('../src/ai-provider-runtime');
const read=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');
test('provider router requires credentials and explicit cloud model',async()=>{
 for(const provider of ['openai','anthropic','azure-openai']){
  await assert.rejects(resolveAiTarget({config:{provider,model:'example-model'}}),/credentials/i);
  await assert.rejects(resolveAiTarget({config:{provider,model:'auto'},secret:'test'}),/approved .*model/i);
 }
 await assert.rejects(resolveAiTarget({config:{provider:'azure-openai',model:'deployment'},secret:'test',}),/endpoint/i);
});
test('OpenAI API uses Responses and extracts output text',async()=>{
 const target=await resolveAiTarget({config:{provider:'openai',model:'approved-model',endpoint:'http://localhost:11434'},secret:'mock-key'});
 assert.equal(target.endpoint,'https://api.openai.com/v1/responses');
 const output=await sendAiText({target,prompt:'test',request:async(url,opts)=>{assert.equal(url,target.endpoint);assert.equal(opts.data.model,'approved-model');return {output:[{content:[{type:'output_text',text:'READY'}]}]};}});
 assert.equal(output,'READY');
});
test('Anthropic API uses proper headers and reads text blocks',async()=>{
 const target=await resolveAiTarget({config:{provider:'anthropic',model:'approved-claude'},secret:'mock-key'});
 assert.equal(await sendAiText({target,prompt:'ping',request:async(url,opts)=>{assert.equal(opts.headers['x-api-key'],'mock-key');return {content:[{type:'thinking',text:'private'},{type:'text',text:'READY'}]};}}),'READY');
});
test('Cloud providers return actionable errors without leaking keys',async()=>{
 const target=await resolveAiTarget({config:{provider:'openai',model:'approved-model'},secret:'do-not-print'});
 await assert.rejects(sendAiText({target,prompt:'hi',request:async()=>({output:[]})}),e=>/empty text response/.test(e.message)&&!e.message.includes('do-not-print'));
});
test('document AI requests pass the requested timeout through every HTTP provider',async()=>{
 const targets=[
  [{kind:'openai',endpoint:'https://api.openai.com/v1/responses',modelId:'test',secret:'test'},{output_text:'READY'}],
  [{kind:'anthropic',endpoint:'https://api.anthropic.com/v1/messages',modelId:'test',secret:'test'},{content:[{type:'text',text:'READY'}]}],
  [{kind:'azure-openai',endpoint:'https://example.openai.azure.com/chat',modelId:'test',secret:'test'},{choices:[{message:{content:'READY'}}]}],
  [{kind:'ollama',endpoint:'http://localhost:11434',modelId:'test'},{message:{content:'READY'}}],
  [{kind:'openai-compatible',endpoint:'https://example.com/v1/chat/completions',modelId:'test',secret:'test'},{choices:[{message:{content:'READY'}}]}]
 ];
 for(const [target,response] of targets){
  let received;
  assert.equal(await sendAiText({target,prompt:'test',timeoutMs:120000,request:async(_url,options)=>{received=options.timeoutMs;return response;}}),'READY');
  assert.equal(received,120000,target.kind);
 }
});
test('Codex JSONL final answer parser rejects failures and skips tool output',()=>{
 const example=[{type:'item.completed',item:{type:'command_execution',aggregated_output:'SECRET'}},{type:'item.completed',item:{type:'agent_message',text:'READY'}}].map(JSON.stringify).join('\n');
 assert.equal(codexText(example),'READY');
 assert.throws(()=>codexText(JSON.stringify({type:'turn.failed',error:{message:'Sign in required'}})),/Sign in required/);
});
test('Codex runtime can be detected from extension-managed installation without system modification',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'atgv-test-codex-'));
 try{const binary=path.join(root,'node_modules','.bin',process.platform==='win32'?'codex.cmd':'codex');fs.mkdirSync(path.dirname(binary),{recursive:true});fs.writeFileSync(binary,'placeholder');assert.equal(codexBinary(root),binary);}
 finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('Codex runtime uses child process isolation, not a shell or arbitrary script eval',()=>{
 const runtime=read('src/ai-provider-runtime.js');assert.match(runtime,/shell:false/);assert.match(runtime,/--sandbox','read-only'/);assert.match(runtime,/npm_config_registry:'https:\/\/registry\.npmjs\.org\//);
 assert.match(read('test/generated/extension-source.txt'),/uiWarning\('Install the official OpenAI Codex runtime/);
});
test('AI provider UI, backend and metadata are connected',()=>{
 const extension=read('test/generated/extension-source.txt'),ui=read('media/start.js'),manifest=JSON.parse(read('package.json'));
 for(const id of ['aiProvidersSection','aiProviderChoice','aiProviderSave','aiProviderTest','aiCodexInstall'])assert.ok(extension.includes('id="'+id+'"'));
 for(const cmd of ['getAiProviderState','saveAiProvider','testAiProvider','installCodexRuntime'])assert.ok(ui.includes("send('"+cmd+"'"));
 assert.ok(manifest.contributes.configuration.properties['atgvAssist.rag.provider'].enum.includes('codex'));
});

test('OpenAI and Ollama receive explicit structured output schemas for source manifests',async()=>{
 const outputSchema=require('../src/developer-preview-mode').MANIFEST_SCHEMA;
 for(const [target,response] of [
  [{kind:'openai',endpoint:'https://api.openai.com/v1/responses',modelId:'test',secret:'test'},{output_text:'{"summary":"ok","files":[]}'}],
  [{kind:'ollama',endpoint:'http://localhost:11434',modelId:'test'},{message:{content:'{"summary":"ok","files":[]}'}}]
 ]){
  await sendAiText({target,prompt:'generate',json:true,outputSchema,request:async(_url,{data})=>{
   if(target.kind==='openai'){assert.equal(data.text.format.type,'json_schema');assert.equal(data.text.format.strict,true);assert.deepEqual(data.text.format.schema,outputSchema.schema);}
   else assert.deepEqual(data.format,outputSchema.schema);
   return response;
  }});
 }
});
test('preview provider automatically recovers invalid batch output before returning a manifest',async()=>{
 const target={kind:'openai',endpoint:'https://api.openai.com/v1/responses',modelId:'test',secret:'test'};
 const responses=[{summary:'bad',files:[]},{summary:'full implementation',paths:['server/api.js','src/App.tsx']},{summary:'api',files:[{path:'server/api.js',content:'export const api = 2;'}]},{summary:'ui',files:[{path:'src/App.tsx',content:'export const App = () => "Person names";'}]}];
 const raw=await sendAiText({target,prompt:'ATGV_PREVIEW_MANIFEST: full\nImplement person names',json:true,request:async()=>({output_text:JSON.stringify(responses.shift())})});
 assert.deepEqual(JSON.parse(raw).files.map(x=>x.path),['server/api.js','src/App.tsx']);
 assert.equal(responses.length,0);
});
test('Codex schema argument precedes prompt stdin and failed turns do not return stale text',()=>{
 const {codexArguments}=require('../src/ai-provider-runtime');
 assert.deepEqual(codexArguments({schemaFile:'/tmp/schema.json'}).slice(-3),['--output-schema','/tmp/schema.json','-']);
 assert.throws(()=>codexText([JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'old'}}),JSON.stringify({type:'turn.failed',error:{message:'failed'}})].join('\n')),/failed/);
});

test('preview model fallback stays with the same vendor and respects explicit selection',async()=>{
 const makeModel=(id,vendor,responses)=>({id,name:id,vendor,sendRequest:async()=>({text:(async function*(){yield responses.shift()||'{}';})()})});
 const first=makeModel('gpt-1','approved',['{"files":[]}','{"summary":"no","paths":[]}']);
 const next=makeModel('gpt-2','approved',['{"summary":"full","paths":["src/App.tsx","server/api.js"]}','{"summary":"ui","files":[{"path":"src/App.tsx","content":"export const App = 1;"}]}','{"summary":"api","files":[{"path":"server/api.js","content":"export const api = 2;"}]}']);
 const other=makeModel('gpt-99','unapproved',[]);
 const api={lm:{selectChatModels:async()=>[first,next,other]},CancellationTokenSource:class{constructor(){this.token={};}cancel(){}dispose(){}},LanguageModelChatMessage:{User:x=>x}};
 const target={kind:'vscode',model:first,vendor:'approved',allowModelFallback:true};
 const result=await sendAiText({vscodeApi:api,target,prompt:'ATGV_PREVIEW_MANIFEST: full\nPerson names',json:true});
 assert.deepEqual(JSON.parse(result).files.map(x=>x.path),['src/App.tsx','server/api.js']);
 const pinned=makeModel('gpt-1','approved',['{"files":[]}','{"summary":"no","paths":[]}']);
 assert.equal(await sendAiText({vscodeApi:api,target:{...target,model:pinned,allowModelFallback:false},prompt:'ATGV_PREVIEW_MANIFEST: full\nPerson names',json:true}),'{"files":[]}');
});
