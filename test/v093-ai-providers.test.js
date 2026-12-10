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
 for(const cmd of ['getAiProviderState','installCodexRuntime'])assert.ok(ui.includes("send('"+cmd+"'"));
 for(const cmd of ['saveAiProvider','testAiProvider'])assert.ok(ui.includes("submitAIProvider('"+cmd+"'"));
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
 await assert.rejects(sendAiText({vscodeApi:api,target:{...target,model:pinned,allowModelFallback:false},prompt:'ATGV_PREVIEW_MANIFEST: full\nPerson names',json:true}),/Preview AI recovery exhausted at plan/);
});

test('preview resumes at the failed file when rotating models and emits safe diagnostics',async()=>{
 const calls=[],events=[];
 const make=(id,vendor,replies)=>({id,name:id,vendor,sendRequest:async(messages)=>{
  calls.push({id,prompt:messages[0]});const reply=replies.shift();
  if(reply instanceof Error)throw reply;
  return {text:(async function*(){yield reply;})()};
 }});
 const first=make('gpt-1','approved',['not JSON',JSON.stringify({summary:'approved plan',paths:['server/api.js','src/App.tsx']}),JSON.stringify({summary:'API',files:[{path:'server/api.js',content:'export const api = 2;'}]}),'bad secret source']);
 const next=make('gpt-2','approved',[JSON.stringify({summary:'UI',files:[{path:'src/App.tsx',content:'export const App = 2;'}]})]);
 const other=make('gpt-99','unapproved',[]);
 const api={lm:{selectChatModels:async()=>[first,next,other]},CancellationTokenSource:class{constructor(){this.token={};}cancel(){}dispose(){}},LanguageModelChatMessage:{User:x=>x}};
 const result=JSON.parse(await sendAiText({vscodeApi:api,target:{kind:'vscode',model:first,vendor:'approved',allowModelFallback:true},prompt:'ATGV_PREVIEW_MANIFEST: full\nPerson names',json:true,recoveryDiagnostic:async e=>events.push(e)}));
 assert.deepEqual(result.files.map(f=>f.path),['server/api.js','src/App.tsx']);
 assert.deepEqual(calls.map(c=>c.id),['gpt-1','gpt-1','gpt-1','gpt-1','gpt-2']);
 assert.match(calls[4].prompt,/export const api = 2/);
 assert.ok(events.some(e=>e.stage==='file 2/2'&&e.status==='failed'&&e.responseChars>0));
 assert.doesNotMatch(JSON.stringify(events),/bad secret source|export const api/);
});
test('preview propagates provider timeout rather than manufacturing an invalid response',async()=>{
 const target={kind:'openai',endpoint:'https://api.openai.com/v1/responses',modelId:'test',secret:'test'};
 await assert.rejects(sendAiText({target,prompt:'ATGV_PREVIEW_MANIFEST: full\nPerson names',json:true,request:async()=>{throw Error('request timed out');}}),e=>e.code==='AI_PREVIEW_RECOVERY_EXHAUSTED'&&/provider timeout/.test(e.message)&&/timed out/.test(e.cause.message));
});

test('native structured formats reach Anthropic, Azure and compatible endpoints',async()=>{
 const outputSchema=require('../src/developer-preview-mode').MANIFEST_SCHEMA;
 const targets=[
  {kind:'anthropic',endpoint:'https://api.anthropic.com/v1/messages',modelId:'test',secret:'key'},
  {kind:'azure-openai',endpoint:'https://example.openai.azure.com/chat',modelId:'test',secret:'key'},
  {kind:'openai-compatible',endpoint:'https://example.com/v1/chat/completions',modelId:'test',secret:'key'}
 ];
 for(const target of targets){
  const seen=[];
  const answer='{"summary":"ok","files":[]}';
  const response=target.kind==='anthropic'?{content:[{type:'text',text:answer}]}:{choices:[{message:{content:answer}}]};
  const result=await sendAiText({target,prompt:'generate',json:true,outputSchema,request:async(url,{data})=>{
   seen.push({url,data});
   if(seen.length===1){
    if(target.kind==='anthropic')assert.deepEqual(data.output_config.format,{type:'json_schema',schema:outputSchema.schema});
    else assert.deepEqual(data.response_format,{type:'json_schema',json_schema:{name:outputSchema.name,schema:outputSchema.schema,strict:true}});
    throw Object.assign(Error('structured output not supported'),{status:400});
   }
   assert.equal(data.output_config,undefined);assert.equal(data.response_format,undefined);
   assert.match(data.messages.at(-1).content,/FINAL RESPONSE SCHEMA/);
   return response;
  }});
  assert.equal(result,answer);assert.equal(seen.length,2);assert.equal(seen[0].url,seen[1].url);
 }
});
test('schema fallback never retries authorization or unrelated bad requests',async()=>{
 const outputSchema=require('../src/developer-preview-mode').MANIFEST_SCHEMA;
 const target={kind:'anthropic',endpoint:'https://api.anthropic.com/v1/messages',modelId:'test',secret:'key'};
 for(const error of [Object.assign(Error('structured output unsupported'),{status:403}),Object.assign(Error('invalid model'),{status:400}),Object.assign(Error('rate limit'),{status:429})]){
  let calls=0;
  await assert.rejects(sendAiText({target,prompt:'generate',outputSchema,request:async()=>{calls++;throw error;}}),e=>e===error);
  assert.equal(calls,1);
 }
});
test('Ollama truncated outputs are rejected before manifest parsing',async()=>{
 const target={kind:'ollama',endpoint:'http://localhost:11434',modelId:'test'};
 await assert.rejects(sendAiText({target,prompt:'generate',request:async()=>({done_reason:'length',message:{content:'{"files":['}})}),/output token limit/);
});

test('Ollama detects installed generation models without cloud or embedding entries',async()=>{
 const {discoverOllamaModels}=require('../src/ai-models');
 const calls=[];
 const models=await discoverOllamaModels('http://127.0.0.1:11434',async(url,opts)=>{
  calls.push({url,opts});return {models:[{name:'qwen2.5-coder:7b'},{model:'qwen3.5:4b'},{name:'qwen2.5-coder:7b'},{name:'nomic-embed-text:latest',remote_host:'https://example.com'},{name:'qwen:cloud'},{name:'embedding-model'}]};
 });
 assert.deepEqual(models,['qwen2.5-coder:7b','qwen3.5:4b']);
 assert.equal(calls[0].url,'http://127.0.0.1:11434/api/tags');
 assert.equal(calls[0].opts.timeoutMs,10000);
});
test('Ollama auto resolution uses the default local endpoint and never calls VS Code Copilot',async()=>{
 const target=await resolveAiTarget({config:{provider:'ollama'},vscodeApi:{lm:{selectChatModels(){throw Error('Copilot must not be called');}}},request:async()=>({models:[{name:'qwen2.5-coder:7b'}]})});
 assert.equal(target.kind,'ollama');assert.equal(target.modelId,'qwen2.5-coder:7b');
 await sendAiText({target,prompt:'Return READY',request:async(url,opts)=>{
  assert.equal(url,'http://127.0.0.1:11434/api/chat');assert.equal(opts.data.model,'qwen2.5-coder:7b');assert.equal(opts.timeoutMs,600000);
  return {message:{content:'READY'}};
 }});
});
test('provider settings save current form before testing and scope conflicts prevent silent fallback',()=>{
 const ui=read('media/start.js'),host=read('src/lib/runtime/extension-runtime.js');
 assert.match(ui,/send\(command,\{\.\.\.selection,requestId:/);
 assert.match(host,/case 'testAiProvider':\{[\s\S]*?await saveAiProviderSelection\(msg\);[\s\S]*?const target=await activeAiTarget\(\)/);
 assert.match(host,/Conflicting Workspace settings/);
 assert.match(host,/provider!=='auto'&&target.kind!==provider/);
 assert.match(ui,/msg.requestId!==ollamaDiscoveryRequest/);
});

test('Fast development defers only proven passing focused tests',()=>{
 const {developmentPolicy,canDeferRegression}=require('../src/developer-br-driven');
 const fast=developmentPolicy({kind:'ollama'}),standard=developmentPolicy({kind:'ollama'},'standard');
 assert.equal(fast.attempts,2);assert.equal(standard.attempts,6);assert.equal(developmentPolicy({kind:'vscode'}).mode,'standard');
 const files=[{relative:'src/feature.test.ts'}];
 const proof={focusedPath:files[0].relative,passed:true,focusedExecution:{verified:true,passed:1,failed:0,skippedOrUnknown:0}};
 assert.equal(canDeferRegression(fast,files,[proof]),true);
 assert.equal(canDeferRegression(standard,files,[proof]),false);
 assert.equal(canDeferRegression(fast,files,[{...proof,probeVerified:true,focusedExecution:undefined}]),false);
 assert.equal(canDeferRegression(fast,files,[{...proof,focusedExecution:{...proof.focusedExecution,failed:1}}]),false);
 assert.equal(canDeferRegression(fast,[...files,{relative:'other.test.ts'}],[proof]),false);
});
test('local development preserves the model and reports sanitized provider failures',async()=>{
 const target={kind:'ollama',endpoint:'http://127.0.0.1:11434',modelId:'qwen3.5:4b',localDevelopment:true};
 const {classification,terminal}=require('../src/developer-model-recovery');
 await assert.rejects(sendAiText({target,prompt:'Test',request:async(url,options)=>{
  assert.equal(options.timeoutMs,600000);assert.equal(options.data.think,false);assert.equal(options.data.keep_alive,'30m');assert.equal(options.data.options.num_ctx,4096);
  throw Object.assign(Error('server private data memory allocation failed'),{status:500});
 }}),error=>error.code==='ATGV_AI_PROVIDER_REQUEST'&&terminal(error)&&/memory/.test(classification(error))&&!classification(error).includes('private data'));
});
test('Fast policy retains the final full regression and protected tests',()=>{
 const host=read('src/lib/runtime/extension-runtime.js');
 assert.match(host,/brDriven\.canDeferRegression\(developmentPolicy,cycleTests,focused\)/);
 assert.match(host,/ATGV_FINAL_REGRESSION_FAILED/);
 assert.match(host,/await developerTdd\.assertLockedTests/);
});

test('final Ollama wire budget rejects oversized inputs before network calls',async()=>{
 const target={kind:'ollama',modelId:'qwen3.5:4b',endpoint:'http://127.0.0.1:11434',localDevelopment:true};
 let called=false;
 await assert.rejects(sendAiText({target,prompt:'x'.repeat(105212),request:async()=>{called=true;return {message:{content:'READY'}}}}),e=>e.code==='ATGV_AI_LOCAL_BUDGET');
 assert.equal(called,false);
 await sendAiText({target,prompt:'short',request:async(url,opts)=>{assert.equal(opts.data.options.num_ctx,4096);assert.equal(opts.data.options.num_predict,1536);return {message:{content:'READY'}}}});
});
test('local file planner uses bounded patch stages and no writes',async()=>{
 const engine=require('../src/ollama-local-development');
 const args={brId:'BR-001',criterion:{id:'AC-02',description:'Store product'},source:{files:['a.ts','b.ts'],previews:[{path:'a.ts',content:'const a=1;'},{path:'b.ts',content:'const b=1;'}]},designGuide:'x'.repeat(100000)};
 const calls=[];
 const raw=await engine.generate({args,requirements:()=>'',rankFiles:n=>n.map(name=>({name,test:false})),isTestPath:()=>false,planSchema:{name:'plan'},manifestSchema:{name:'manifest'},guard:raw=>JSON.parse(raw),readOriginal:async p=>p==='a.ts'?'const a=1;':'const b=1;',request:async(prompt,schema)=>{
  calls.push(prompt);assert.ok(prompt.length<=engine.PROMPT_LIMIT);
  if(schema.name==='plan')return JSON.stringify({summary:'Implement backend and frontend',paths:['a.ts','b.ts']});
  const p=prompt.includes('EXACT TARGET: a.ts')?'a.ts':'b.ts';
  return JSON.stringify({path:p,edits:[{before:p==='a.ts'?'const a=1;':'const b=1;',after:'const changed=2;'}]});
 }});
 assert.equal(calls.length,3);assert.deepEqual(JSON.parse(raw).files.map(f=>f.path),['a.ts','b.ts']);assert.match(calls[1],/SOURCE EXCERPT/);
 assert.throws(()=>engine.fit('x'.repeat(16001),[]),e=>e.code==='ATGV_AI_LOCAL_BUDGET');
});
test('Ollama streaming preserves complete response and rejects incomplete output',async()=>{
 const {streamChat,networkCode}=require('../src/ollama-local-development');
 const enc=new TextEncoder();
 const response=chunks=>({ok:true,body:new ReadableStream({start(c){for(const s of chunks)c.enqueue(enc.encode(s));c.close();}})});
 const events=[];
 const result=await streamChat('http://localhost:11434/api/chat',{data:{},timeoutMs:1000,maxChars:100,onProgress:e=>events.push(e),fetchImpl:async()=>response(['{"message":{"content":"RE','ADY"},"done":false}\n','{"done":true,"eval_count":2}\n'])});
 assert.equal(result.message.content,'READY');assert.equal(events.at(-1).done,true);
 await assert.rejects(streamChat('http://localhost:11434/api/chat',{data:{},timeoutMs:1000,maxChars:100,fetchImpl:async()=>response(['{"message":{"content":"partial"}}\n'])}),/ended before completion/);
 assert.equal(networkCode({cause:{cause:{code:'UND_ERR_HEADERS_TIMEOUT'}}}),'UND_ERR_HEADERS_TIMEOUT');
});

test('local exact patches preserve unmodified source and reject ambiguous or overlapping anchors',()=>{
 const {applyPatch}=require('../src/ollama-local-development');
 const source='const a=1;\r\nconst b=2;\r\n';
 assert.equal(applyPatch(source,{path:'a.ts',edits:[{before:'const b=2;',after:'const b=3;'}]},'a.ts',[source.replace(/\r\n/g,'\n')]),'const a=1;\r\nconst b=3;\r\n');
 assert.throws(()=>applyPatch('aa aa',{path:'a.ts',edits:[{before:'aa',after:'bb'}]},'a.ts',['aa aa']),/ambiguous/);
 assert.throws(()=>applyPatch('abcdef',{path:'a.ts',edits:[{before:'abc',after:'x'},{before:'bcd',after:'y'}]},'a.ts',['abcdef']),/Overlapping/);
 assert.throws(()=>applyPatch('abcdef',{path:'a.ts',edits:[{before:'abc',after:'x'}]},'a.ts',['def']),/displayed source/);
});
test('local candidate cache resumes interrupted generation and repairs only selected files',async()=>{
 const engine=require('../src/ollama-local-development'),{open}=require('../src/ollama-candidate-cache');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'atgv-candidate-'));
 try{
  const cache=await open(root,{project:'p',br:'BR-001',ac:'AC-02'},{revision:1,baseline:'a'});
  const args={brId:'BR-001',criterion:{id:'AC-02',description:'Store product'},source:{files:['a.ts','b.ts'],previews:[{path:'a.ts',content:'const a=1;'},{path:'b.ts',content:'const b=1;'}]}};
  const params={args,cache,requirements:()=>'',rankFiles:n=>n.map(name=>({name,test:false})),isTestPath:()=>false,planSchema:{name:'plan'},manifestSchema:{name:'manifest'},guard:raw=>JSON.parse(raw),readOriginal:async p=>p==='a.ts'?'const a=1;':'const b=1;'};
  const patch=(p,b,a)=>JSON.stringify({path:p,edits:[{before:b,after:a}]});
  await assert.rejects(engine.generate({...params,request:async(prompt,schema)=>{
   if(schema.name==='plan')return JSON.stringify({summary:'Implement both files',paths:['a.ts','b.ts']});
   if(prompt.includes('EXACT TARGET: a.ts'))return patch('a.ts','const a=1;','const a=2;');
   throw Error('disconnected');
  }}),/disconnected/);
  let requests=0;
  const result=JSON.parse(await engine.generate({...params,request:async(prompt)=>{requests++;assert.match(prompt,/EXACT TARGET: b.ts/);return patch('b.ts','const b=1;','const b=2;');}}));
  assert.equal(requests,1);assert.equal(result.files.length,2);
  await engine.markRepair(cache,'Assertion failure: expected product');
  const repaired=JSON.parse(await engine.generate({...params,request:async(prompt,schema)=>{
   if(schema.name==='plan')return JSON.stringify({summary:'Repair only second file',paths:['b.ts']});
   return patch('b.ts','const b=2;','const b=3;');
  }}));
  assert.deepEqual(repaired.files,[{path:'a.ts',content:'const a=2;'},{path:'b.ts',content:'const b=3;'}]);
  assert.equal(await (await open(root,{project:'p',br:'BR-001',ac:'AC-02'},{revision:2,baseline:'a'})).load(),null);
  await cache.clear();assert.equal(await cache.load(),null);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('local streaming rejects responses arriving beyond the wall-clock deadline',async()=>{
 const {streamChat}=require('../src/ollama-local-development');
 const enc=new TextEncoder();
 await assert.rejects(streamChat('http://localhost:11434/api/chat',{data:{},timeoutMs:10,maxChars:100,fetchImpl:async()=>{
  await new Promise(r=>setTimeout(r,30));return {ok:true,body:new ReadableStream({start(c){c.enqueue(enc.encode('{"message":{"content":"READY"},"done":true}\n'));c.close();}})};
 }}),/timed out/);
});

test('Full Development scopes candidate cache to verified Jira account and resets it on explicit fresh start',()=>{
 const host=read('src/lib/runtime/extension-runtime.js');
 assert.match(host,/const scope=\{projectId,brId,criterion:criterion\.id,account:ownerSelf\?\.accountId/);
 assert.match(host,/if\(!scope\.account\)throw Error/);
 assert.match(host,/if\(restartFresh\)await localCache\.clear\(\)/);
});
test('incomplete cached candidate is never returned as a complete manifest',async()=>{
 const engine=require('../src/ollama-local-development');
 let state={stage:'complete',plan:{summary:'Implement both files',paths:['a.ts','b.ts']},files:[{path:'a.ts',content:'const a=2;',base:'const a=1;'}],prior:[]};
 const cache={digest:v=>v,load:async()=>state,clear:async()=>{state=null;},save:async v=>{state=v;}};
 const args={brId:'BR-001',criterion:{id:'AC-02',description:'Store product'},source:{files:['a.ts','b.ts'],previews:[{path:'a.ts',content:'const a=1;'},{path:'b.ts',content:'const b=1;'}]}};
 let calls=0;
 const raw=await engine.generate({args,cache,requirements:()=>'',rankFiles:n=>n.map(name=>({name,test:false})),isTestPath:()=>false,guard:raw=>JSON.parse(raw),planSchema:{name:'plan'},manifestSchema:{name:'manifest'},readOriginal:async p=>p==='a.ts'?'const a=1;':'const b=1;',request:async(prompt,schema)=>{
  calls++;if(schema.name==='plan')return JSON.stringify({summary:'Implement both files',paths:['a.ts','b.ts']});
  const p=prompt.includes('EXACT TARGET: a.ts')?'a.ts':'b.ts';
  return JSON.stringify({path:p,edits:[{before:p==='a.ts'?'const a=1;':'const b=1;',after:'const updated=3;'}]});
 }});
 assert.equal(calls,3);assert.equal(JSON.parse(raw).files.length,2);
});


test('numbered local patches recover rejected anchors without modifying unseen or duplicate source',async()=>{
 const engine=require('../src/ollama-local-development'),source='const a=1;\nconst b=2;\n';
 assert.equal(engine.applyRangePatch(source,{path:'a.ts',edits:[{excerpt:1,first:2,last:2,after:'const b=3;'}]},'a.ts',[source]),'const a=1;\nconst b=3;\n');
 assert.throws(()=>engine.applyRangePatch(source,{path:'a.ts',edits:[{excerpt:1,first:4,last:4,after:'x'}]},'a.ts',[source]),/outside displayed/);
 assert.throws(()=>engine.applyRangePatch('same\nsame',{path:'a.ts',edits:[{excerpt:1,first:1,last:1,after:'x'}]},'a.ts',['same']),/ambiguous/);
 const calls=[];
 const raw=await engine.generate({args:{brId:'BR-001',criterion:{id:'AC-02',description:'Store product'},source:{files:['a.ts'],previews:[{path:'a.ts',content:source}]}},requirements:()=>'',rankFiles:n=>n.map(name=>({name,test:false})),isTestPath:()=>false,planSchema:{name:'plan'},manifestSchema:{name:'manifest'},guard:raw=>JSON.parse(raw),readOriginal:async()=>source,request:async(prompt,schema)=>{
  calls.push(schema.name);assert.ok(prompt.length<=engine.PROMPT_LIMIT);
  if(schema.name==='plan')return JSON.stringify({summary:'Implement product',paths:['a.ts']});
  if(schema.name===engine.PATCH_SCHEMA.name)return JSON.stringify({path:'a.ts',edits:[{before:'not in source',after:'x'}]});
  return JSON.stringify({path:'a.ts',edits:[{excerpt:1,first:2,last:2,after:'const b=3;'}]});
 }});
 assert.deepEqual(calls,['plan',engine.PATCH_SCHEMA.name,engine.RANGE_SCHEMA.name]);
 assert.equal(JSON.parse(raw).files[0].content,'const a=1;\nconst b=3;\n');
});

test('Ollama native transport waits for delayed headers and reads NDJSON with one request',async()=>{
 const http=require('node:http'),{streamChat}=require('../src/ollama-local-development');
 let requests=0;
 const server=http.createServer((req,res)=>{requests++;let body='';req.on('data',x=>body+=x);req.on('end',()=>{
  assert.equal(JSON.parse(body).stream,true);
  setTimeout(()=>{if(res.destroyed)return;res.writeHead(200,{'Content-Type':'application/x-ndjson'});res.end('{"message":{"content":"READY"},"done":true}\n');},40);
 });});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{const events=[];const result=await streamChat('http://127.0.0.1:'+server.address().port+'/api/chat',{data:{model:'test'},timeoutMs:1000,maxChars:100,onProgress:event=>events.push(event)});
  assert.equal(result.message.content,'READY');assert.equal(requests,1);assert.equal(events[0].phase,'waiting-for-headers');assert.equal(events.at(-1).done,true);
 }finally{await new Promise(resolve=>server.close(resolve));}
});
test('Ollama native transport aborts before headers at configured deadline',async()=>{
 const http=require('node:http'),{streamChat}=require('../src/ollama-local-development');
 const server=http.createServer((req,res)=>{req.resume();});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{const endpoint='http://127.0.0.1:'+server.address().port+'/api/chat';
  await assert.rejects(streamChat(endpoint,{data:{},timeoutMs:50,maxChars:100}),/request timed out/);
  const abort=new AbortController();const running=streamChat(endpoint,{data:{},timeoutMs:1000,maxChars:100,signal:abort.signal});setTimeout(()=>abort.abort(),25);await assert.rejects(running,e=>e.name==='AbortError'||e.code==='ABORT_ERR');
 }finally{server.closeAllConnections?.();await new Promise(resolve=>server.close(resolve));}
});
