'use strict';
const path = require('node:path');
const { validateUrl } = require('./utils');
const { requestJson } = require('./clients');
const { executeCodex } = require('./ai-provider-runtime');
const {memoryForPrompt}=require('./decision-memory');
const baScope=require('./ba-document-scope');
const {scheduler,classify}=require('./ai-model-scheduler');
function modelLabel(model) { return String(model?.name || model?.id || model?.model || 'AI model'); }
function modelVendor(model) { return String(model?.vendor || model?.provider || 'VS Code'); }
function modelIdentity(model) { return JSON.stringify({ vendor: modelVendor(model), id: String(model?.id || model?.model || model?.name || '') }); }
function selectedModel(models, choice) { return (Array.isArray(models) ? models : []).find(model => modelIdentity(model) === choice) || null; }
function rankModel(model) {
    const raw = [model?.version, model?.id, model?.name, model?.family].filter(Boolean).join(' ').toLowerCase();
    const dates = [...raw.matchAll(/(?:^|[^0-9])(20\d{2})[-_.]?([01]\d)[-_.]?([0-3]\d)(?!\d)/g)]
        .map(m => +m[1] * 10000 + +m[2] * 100 + +m[3]).filter(x => x % 100 >= 1 && Math.floor(x / 100) % 100 <= 12);
    const date = dates.length ? Math.max(...dates) : 0;
    const generationText = String(model?.family || model?.id || model?.name || '').toLowerCase();
    const generational = generationText.match(/(?:gpt|claude|gemini|llama|qwen|deepseek|mistral|phi|grok|o)[-_\s]*([0-9]+)(?:[.\-]([0-9]+))?/);
    const generation = generational ? (+generational[1] * 100 + (+generational[2] || 0)) : 0;
    const modelVersion = String(model?.version || '').match(/^(\d+)(?:[.\-](\d+))?(?:[.\-](\d+))?/);
    const version = modelVersion && +modelVersion[1] < 100 ? (+modelVersion[1] * 10000 + (+modelVersion[2] || 0) * 100 + (+modelVersion[3] || 0)) : 0;
    const experimental = /\b(preview|experimental|deprecated|legacy)\b/i.test(raw) ? -1 : 0;
    const economy = /\b(mini|nano|lite|flash|small|tiny|haiku)\b/i.test(raw) ? -1 : 0;
    return [economy, experimental, date, version, generation, Number(model?.maxInputTokens) || 0];
}
function compareModels(a, b) {
    const ar = rankModel(a), br = rankModel(b);
    for (let i = 0; i < ar.length; i++)
        if (ar[i] !== br[i])
            return br[i] - ar[i];
    return (modelVendor(a) + ':' + modelLabel(a)).localeCompare(modelVendor(b) + ':' + modelLabel(b));
}
function selectLatest(models, { preferredVendor = '' } = {}) {
    const supported = (Array.isArray(models) ? models : []).filter(m => m && (m.id || m.name || m.model));
    const subset = preferredVendor ? supported.filter(m => modelVendor(m).toLowerCase() === String(preferredVendor).trim().toLowerCase()) : supported;
    return [...subset].sort(compareModels)[0] || null;
}
function modelsEndpoint(endpoint) {
    const url = new URL(validateUrl(endpoint, { local: true }));
    const path = url.pathname.replace(/\/(chat\/completions|responses|models)\/?$/, '').replace(/\/$/, '');
    url.pathname = path + '/models';
    url.search = '';
    url.hash = '';
    return url.toString();
}
const OLLAMA_DEFAULT_ENDPOINT = 'http://127.0.0.1:11434';
async function discoverOllamaModels(endpoint = OLLAMA_DEFAULT_ENDPOINT, request = requestJson) {
    const base = validateUrl(String(endpoint || OLLAMA_DEFAULT_ENDPOINT).trim(), { local: true }).replace(/\/+$/, '');
    const found = await request(base + '/api/tags', { timeoutMs: 10000 });
    if (!Array.isArray(found?.models)) throw Error('Ollama did not return an installed model catalog.');
    return [...new Set(found.models.filter(m => m && !m.remote_host && !m.remote_model).map(m => String(m.name || m.model || '').trim()).filter(id => id && !/(embedding|rerank|whisper|moderation|text-to-speech|\btts\b|dall-e|(?:[:\-])cloud$)/i.test(id)))].sort();
}
async function resolveAiTarget({ vscodeApi, config = {}, secret = '', request = requestJson, runtimeRoot = '', projectDirectory = '' } = {}) {
    const provider = String(config.provider || 'auto');
    if (provider === 'none')
        throw Error('AI generation is disabled (retrieval-only mode). Change the model provider to Auto in ATGV settings.');
    if (provider === 'auto') {
        if (!vscodeApi?.lm?.selectChatModels)
            throw Error('This version of VS Code does not support the Language Model API. Update VS Code or configure an approved model endpoint.');
        const all = await vscodeApi.lm.selectChatModels();
        const selected = String(config.selectedModel || '').trim();
        const chosen = selected ? selectedModel(all, selected) : selectLatest(all, { preferredVendor: config.preferredVendor || '' });
        if (!chosen && selected)
            throw Error('The manually selected AI model is not currently accessible. Click the model name in the header to select another model or switch to Auto.');
        if (!chosen)
            throw Error(config.preferredVendor ? `No accessible models for provider "${config.preferredVendor}". Clear the preferred vendor or enable an approved model in VS Code.` : 'No accessible AI models. Open Chat: Manage Language Models, connect an approved provider, or configure Ollama / an OpenAI-compatible endpoint.');
        return { kind: 'vscode', name: modelLabel(chosen), vendor: modelVendor(chosen), model: chosen, selectionMode:selected?'manual':'automatic', preferredVendor:config.preferredVendor||'', allowModelFallback: !selected, label: `${modelLabel(chosen)} (${modelVendor(chosen)})` };
    }
    if (provider === 'codex')
        return { kind: 'codex', name: 'Codex agent', vendor: 'OpenAI', runtimeRoot, projectDirectory, transport: config.codexTransport || 'https', modelId: String(config.model || '').trim(), label: 'OpenAI Codex (local agent)' };
    if (provider === 'copilot-sdk')
        return { kind: 'copilot-sdk', name: 'Copilot SDK', vendor: 'GitHub', runtimeRoot, projectDirectory, modelId: String(config.model || '').trim(), label: 'Microsoft Copilot SDK' };
    if (['openai', 'anthropic', 'azure-openai'].includes(provider)) {
        if (!secret)
            throw Error(`${provider} credentials are missing. Open Settings → AI Providers and save your API key.`);
        const modelId = String(config.model || '').trim();
        if (!modelId || modelId === 'auto')
            throw Error(`Enter the approved ${provider} model or deployment in AI Providers settings.`);
        const defaults = { openai: 'https://api.openai.com/v1/responses', anthropic: 'https://api.anthropic.com/v1/messages' };
        const endpoint = provider === 'azure-openai' ? String(config.endpoint || '').trim() : defaults[provider];
        if (!endpoint)
            throw Error('Enter the Azure OpenAI endpoint in AI Providers settings.');
        const url = new URL(endpoint);
        if (url.protocol !== 'https:')
            throw Error('Cloud AI endpoints require HTTPS.');
        if (url.username || url.password || url.hash)
            throw Error('Invalid AI endpoint.');
        if (provider === 'openai' && url.hostname !== 'api.openai.com')
            throw Error('OpenAI API endpoint must be api.openai.com. Use OpenAI-compatible for custom hosts.');
        if (provider === 'anthropic' && url.hostname !== 'api.anthropic.com')
            throw Error('Claude API endpoint must be api.anthropic.com.');
        return { kind: provider, name: modelId, vendor: provider, modelId, endpoint: url.toString(), secret, label: `${modelId} (${provider})` };
    }
    if (!['ollama', 'openai-compatible'].includes(provider))
        throw Error('Unsupported AI provider: ' + provider);
    const endpoint = String(config.endpoint || (provider === 'ollama' ? OLLAMA_DEFAULT_ENDPOINT : '')).trim();
    if (!endpoint)
        throw Error('Configure an approved AI model endpoint in ATGV settings.');
    validateUrl(endpoint, { local: true });
    if (provider === 'openai-compatible' && !secret)
        throw Error('Set the approved model API key in Knowledge & RAG Settings.');
    let id = String(config.model || '').trim();
    if (!id || id === 'auto') {
        const available = provider === 'ollama' ? (await discoverOllamaModels(endpoint, request)).map(name => ({name})) : (await request(modelsEndpoint(endpoint), { token: secret })).data;
        const candidates = (Array.isArray(available) ? available : []).map(m => ({ id: String(m?.id || m?.name || m?.model || ''), name: String(m?.name || m?.id || m?.model || ''), version: m?.version || '' }))
            .filter(m => m.id && !/(embedding|rerank|whisper|moderation|text-to-speech|\btts\b|dall-e)/i.test(m.id));
        const chosen = selectLatest(candidates);
        if (!chosen)
            throw Error('No usable generation models were returned by the configured ' + provider + ' endpoint.');
        id = chosen.id;
    }
    return { kind: provider, name: id, vendor: provider, modelId: id, endpoint, secret, label: `${id} (${provider})` };
}
// Only explicit schema-capability errors permit a same-endpoint retry without native formatting.
function schemaUnsupported(error){
 const code=Number(error?.status||error?.statusCode)||0;
 return [400,422].includes(code)&&/response_format|output_config|json.schema|structured.output|text\.format/i.test(String(error?.message||''))&&/unsupported|not supported|unknown|unrecognized|not available|extra|not permitted|not allowed/i.test(String(error?.message||''));
}
async function structuredRequest(send,data,format){
 if(!format)return send(data);
 try{return await send({...data,...format});}
 catch(error){if(!schemaUnsupported(error))throw error;return send(data);}
}
function chatFormat(outputSchema){return outputSchema?{response_format:{type:'json_schema',json_schema:{name:outputSchema.name,schema:outputSchema.schema,strict:true}}}:null;}
async function scheduledTargets(target,vscodeApi,prompt,system){
 if(!target)throw Error('An AI model must be selected first.');
 let targets=[target];
 if(target.kind==='vscode'&&target.selectionMode==='automatic'&&target.allowModelFallback!==false){
  const all=await vscodeApi.lm.selectChatModels();
  const candidates=(Array.isArray(all)?all:[]).filter(m=>m&&(m.id||m.name)&&typeof m.sendRequest==='function'&&modelVendor(m).toLowerCase()===String(target.preferredVendor||target.vendor).toLowerCase());
  const seen=new Set();
  targets=candidates.sort(compareModels).filter(m=>{const id=modelIdentity(m);if(seen.has(id))return false;seen.add(id);return true;}).map(model=>({...target,model,name:modelLabel(model),vendor:modelVendor(model),label:modelLabel(model)+' ('+modelVendor(model)+')'}));
  // Context capacity is a soft capability filter; unknown limits remain eligible.
  const needed=Math.ceil((String(prompt||'').length+String(system||'').length)/3);
  const fitting=targets.filter(t=>!t.model.maxInputTokens||Number(t.model.maxInputTokens)>=needed);
  if(fitting.length)targets=fitting;
 }
 return targets.map(t=>{
  const providerKey=t.kind==='vscode'?'vscode:'+modelVendor(t.model).toLowerCase():'endpoint:'+t.kind+':'+String(t.endpoint||'local');
  return {target:t,providerKey,key:t.kind==='ollama'?providerKey:providerKey+':'+(t.kind==='vscode'?modelIdentity(t.model):String(t.modelId||t.name||''))};
 });
}
async function sendAiTextOnce(options={}){
 const {target,vscodeApi,signal,priority=2,onModelAssigned}=options;
 // Retry one transient allowance/timeout interruption through the same scheduler.
 // Provider-wide cooldown prevents rotating sibling models to evade a shared quota.
 for(let attempt=0;;attempt++){
  signal?.throwIfAborted();
  const candidates=await scheduledTargets(target,vscodeApi,options.prompt,options.system);
  const lease=await scheduler.acquire(candidates,{signal,priority});
  let failure;
  try{
   signal?.throwIfAborted();
   await onModelAssigned?.(lease.target);
   return await sendAiTextDirect({...options,target:lease.target});
  }catch(error){failure=error;if(target.kind==='ollama'||attempt>=1||signal?.aborted||!classify(error))throw error;}
  finally{lease.release(failure);}
 }
}
async function sendAiTextDirect({ vscodeApi, target, prompt, system = '', maxChars = 60000, json = false, outputSchema, request = requestJson, signal, onAiProgress, baDocument=false, timeoutMs = target?.kind === 'ollama' ? 600000 : 25000 } = {}) {
    if (!target)
        throw Error('An AI model must be selected first.');
    if (signal?.aborted)
        throw Object.assign(new Error('AI request stopped.'), { name: 'AbortError' });
    if(baDocument){prompt=baScope.prompt(prompt,system);system='';}
    const decisions=baDocument||target.kind==='ollama'&&target.localDevelopment?'':memoryForPrompt(prompt);
    if(decisions)prompt=String(prompt)+'\n\n'+decisions;
    if(outputSchema)prompt=String(prompt)+'\n\nFINAL RESPONSE SCHEMA (output one JSON object only; no markdown): '+JSON.stringify(outputSchema.schema);
    let text = '';
    if (target.kind === 'vscode') {
        const cancellation = new vscodeApi.CancellationTokenSource();
        const cancel = () => cancellation.cancel();
        signal?.addEventListener('abort', cancel, { once: true });
        try {
            if (signal?.aborted)
                cancel();
            const content = system ? `${system}\n\nUSER REQUEST:\n${prompt}` : prompt;
            const result = await target.model.sendRequest([vscodeApi.LanguageModelChatMessage.User(content)], {}, cancellation.token);
            for await (const part of result.text) {
                text += part;
                if (text.length > maxChars)
                    throw Error('AI response exceeds the allowed size.');
            }
        }
        finally {
            signal?.removeEventListener('abort', cancel);
            cancellation.dispose();
        }
    }
    else {
        const messages = [...(system ? [{ role: 'system', content: system }] : []), { role: 'user', content: prompt }];
        if (target.kind === 'copilot-sdk') {
            const copilot = require('./copilot-repair-sdk');
            text = await baScope.withWorkspace(baDocument,target.projectDirectory||target.runtimeRoot,cwd=>copilot.analyze(path.dirname(target.runtimeRoot),{cwd,prompt:system?`${system}\n\nUSER REQUEST:\n${prompt}`:prompt,signal,model:target.modelId}));
            if (text.length > maxChars) throw Error('AI response exceeds the allowed size.');
        }
        else if (target.kind === 'codex') {
            text = await baScope.withWorkspace(baDocument,target.projectDirectory,cwd=>executeCodex({runtimeRoot:target.runtimeRoot,cwd,prompt,system,signal,maxChars,transport:target.transport,model:target.modelId,outputSchema}));
        }
        else if (target.kind === 'openai') {
            const data={model:target.modelId,input:messages};
            const result=await structuredRequest(data=>request(target.endpoint,{method:'POST',token:target.secret,data,signal,timeoutMs}),data,outputSchema?{text:{format:{type:'json_schema',name:outputSchema.name,schema:outputSchema.schema,strict:true}}}:null);
            if(result.status==='incomplete')throw Error('AI provider returned an incomplete response.');
            text = String(result.output_text || '') || ((result.output || []).flatMap(x => x.content || []).filter(x => x.type === 'output_text').map(x => x.text || '').join(''));
        }
        else if (target.kind === 'anthropic') {
            const data={model:target.modelId,max_tokens:outputSchema?16000:4096,messages:[{role:'user',content:[system,prompt].filter(Boolean).join('\n\n')}]};
            const result=await structuredRequest(data=>request(target.endpoint,{method:'POST',headers:{'x-api-key':target.secret,'anthropic-version':'2023-06-01'},data,signal,timeoutMs}),data,outputSchema?{output_config:{format:{type:'json_schema',schema:outputSchema.schema}}}:null);
            if(result.stop_reason==='max_tokens')throw Error('AI provider reached its output token limit.');
            text = (result.content || []).filter(x => x.type === 'text').map(x => x.text || '').join('');
        }
        else if (target.kind === 'azure-openai') {
            const url = new URL(target.endpoint);
            if (!url.searchParams.has('api-version'))
                url.searchParams.set('api-version', '2024-10-21');
            const result=await structuredRequest(data=>request(url.toString(),{method:'POST',headers:{'api-key':target.secret},data,signal,timeoutMs}),{messages,temperature:0.1},chatFormat(outputSchema));
            if(result.choices?.[0]?.finish_reason==='length')throw Error('AI provider reached its output token limit.');
            text = String(result.choices?.[0]?.message?.content || '');
        }
        else if (target.kind === 'ollama') {
            const endpoint = validateUrl(target.endpoint, { local: true }).replace(/\/$/, '') + '/api/chat';
            // Use an explicit bounded context for developer tasks; avoid silently
            // squeezing a larger prompt into 8K. Other roles retain existing behavior.
            const inputChars=messages.reduce((n,m)=>n+String(m.content||'').length,0)+JSON.stringify(outputSchema?.schema||'').length;
            const local=require('./ollama-local-development');
            if(target.localDevelopment)local.assertBudget(messages,outputSchema?.schema);
            const localContext=target.localDevelopment?local.CONTEXT:target.contextWindow;
            const data={model:target.modelId,stream:false,keep_alive:'30m',options:{temperature:0.1,...(localContext?{num_ctx:localContext}:{}),...(target.localDevelopment?{num_predict:local.outputLimit(outputSchema)}:{})},...(outputSchema?{format:outputSchema.schema}:json?{format:'json'}:{}),messages};
            if(target.localDevelopment&&/^qwen3(?:[.:\-]|$)/i.test(target.modelId||''))data.think=false;
            let result;
            try{result=request===requestJson?await local.streamChat(endpoint,{data,signal,timeoutMs,maxChars,onProgress:onAiProgress}):await request(endpoint,{method:'POST',data,signal,timeoutMs});}
            catch(error){
                if(signal?.aborted)throw error;
                const status=Number(error?.status||error?.statusCode)||0;
                const code=local.networkCode(error);
                const message=String(error?.message||'');
                const reason=error?.name==='TimeoutError'||/timeout|timed out/i.test(message)||/UND_ERR_(?:HEADERS|BODY|CONNECT)_TIMEOUT|ETIMEDOUT/.test(code)?'request timed out'+(message.match(/elapsed (\d+)ms/)?.[1]?' · elapsed '+message.match(/elapsed (\d+)ms/)[1]+'ms':''):/memory|allocat/i.test(message)?'insufficient model memory or allocation failed':/context length|context window|too many tokens/i.test(message)?'context capacity exceeded':/model.*not found/i.test(message)?'model not found':code?'local connection failure ('+code+')':status?'HTTP '+status:/stream ended before completion/i.test(message)?'stream disconnected before completion':/invalid Ollama stream/i.test(message)?'invalid stream response':/allowed size/i.test(message)?'response size limit':error?.name==='TypeError'?'network or fetch failure':'local request failed';
                const wrapped=Error('Ollama '+reason+' · model '+target.modelId+' · timeout '+timeoutMs+'ms · input '+inputChars+' chars'+(status?' · HTTP '+status:'')+(code?' · '+code:''),{cause:error});wrapped.code='ATGV_AI_PROVIDER_REQUEST';wrapped.status=status;throw wrapped;
            }
            if(result.done_reason==='length')throw Error('AI provider reached its output token limit.');
            text = String(result.message?.content || '');
        }
        else if (target.kind === 'openai-compatible') {
            const endpoint = validateUrl(target.endpoint, { local: true });
            const result=await structuredRequest(data=>request(endpoint,{method:'POST',token:target.secret,data,signal,timeoutMs}),{model:target.modelId,messages,temperature:0.1},chatFormat(outputSchema));
            if(result.choices?.[0]?.finish_reason==='length')throw Error('AI provider reached its output token limit.');
            const content = result.choices?.[0]?.message?.content;
            text = typeof content === 'string' ? content : Array.isArray(content) ? content.filter(x => x.type === 'text').map(x => x.text || '').join('') : '';
        }
        else
            throw Error('Unsupported AI target.');
        if (text.length > maxChars)
            throw Error('AI response exceeds the allowed size.');
    }
    if (signal?.aborted)
        throw Object.assign(new Error('AI request stopped.'), { name: 'AbortError' });
    if (!text.trim())
        throw Error(`AI provider ${target.label || target.kind} returned an empty text response. Check authentication, model access, response format, and provider diagnostics in Settings → AI Providers.`);
    return text;
}
// Keep ordinary AI calls unchanged. Dedicated preview prompts get structured
// output plus bounded per-file recovery before the host sees a manifest.
async function previewTargets(options){
 const target=options.target;
 if(target?.kind!=='vscode'||target.selectionMode==='manual')return [target];
 const supplied=Array.isArray(options.recoveryTargets)?options.recoveryTargets:null;
 if(!supplied&&target.allowModelFallback!==true)return [target];
 const eligible=supplied||await require('./developer-model-recovery').candidates(target,options.vscodeApi);
 const seen=new Set([modelIdentity(target.model)]);
 const out=[target];
 for(const item of eligible){
  if(item?.kind!=='vscode'||modelVendor(item.model)!==modelVendor(target.model)||typeof item.model?.sendRequest!=='function')continue;
  const id=modelIdentity(item.model);if(seen.has(id))continue;seen.add(id);out.push(item);
 }
 return out;
}
async function sendAiText(options={}){
 const draft=require('./developer-preview-mode');
 const mode=!options.baDocument&&options.json&&!options.outputSchema?draft.manifestMode(options.prompt):'';
 if(!mode)return sendAiTextOnce(options);
 const recovery=require('./developer-model-recovery');
 const guard=require('./developer-tdd').guardManifest;
 const check=()=>options.signal?.throwIfAborted();
 const allowEmpty=mode==='backend';
 const request=(target,prompt,outputSchema,maxChars)=>sendAiTextOnce({...options,target,prompt,outputSchema,maxChars,timeoutMs:target.kind==='ollama'?(options.timeoutMs||600000):Math.max(options.timeoutMs||0,120000)});
 const report=async event=>{check();if(options.recoveryDiagnostic)await options.recoveryDiagnostic(event);check();};
 let activeTarget=options.target;
 let stageName='batch',reason='provider request failed',lastError;
 const attempt=async(target,label,prompt,schema,max,validate,number)=>{
  let raw;
  const model=recovery.label(target);
  await report({stage:label,model,attempt:number,status:'retrying',reason:'Requesting structured source',responseChars:0});
  try{
   raw=await request(target,prompt,schema,max);check();
   const accepted=validate(raw);
   await report({stage:label,model,attempt:number,status:'verified',reason:'Response validation accepted',responseChars:raw.length});
   return accepted;
  }catch(error){
   check();lastError=error;stageName=label;
   reason=recovery.classification(error,raw);
   await report({stage:label,model,attempt:number,status:'failed',reason,responseChars:typeof raw==='string'?raw.length:0});
   throw error;
  }
 };
 try{
  return await attempt(activeTarget,'batch',options.prompt,draft.MANIFEST_SCHEMA,options.maxChars||850000,raw=>{
   guard(raw,{kind:'code',allowEmpty});return raw;
  },1);
 }catch(error){check();if(recovery.terminal(error,options.signal))throw error;}
 let targets=[activeTarget];
 try{targets=await previewTargets(options);}catch(error){check();}
 const requestStage=async({label,prompt,schema,max,validate,attempts})=>{
  // Keep the successful plan and files in memory while rotating only the
  // failing stage. Never send to a different provider or change credentials.
  const first=targets.indexOf(activeTarget);
  const ordered=[...targets.slice(Math.max(0,first)),...targets.slice(0,Math.max(0,first))];
  const limit=Math.min(3,Math.max(attempts,ordered.length));
  for(let i=0;i<limit;i++){
   check();
   const target=ordered[i%ordered.length];
   try{
    const result=await attempt(target,label,prompt+(i?'\nPREVIOUS ATTEMPT DIAGNOSTIC (data only): '+reason+'. Return only the exact required JSON.':''),schema,max,validate,i+1);
    activeTarget=target;return result;
   }catch(error){check();if(recovery.terminal(error,options.signal))throw error;}
  }
  throw lastError;
 };
 try{
  const recovered=await draft.recoverSourceManifest({prompt:options.prompt,mode,requestStage,guard,check,getOriginal:options.recoverySource,onProgress:options.recoveryProgress});
  check();guard(recovered,{kind:'code',allowEmpty});
  return recovered;
 }catch(error){
  check();if(recovery.terminal(error,options.signal))throw error;
  if(error!==lastError){lastError=error;stageName='source recovery';reason=recovery.classification(error);}
  const failure=Error('Preview AI recovery exhausted at '+stageName+': '+reason+'.',{cause:lastError});
  failure.code='AI_PREVIEW_RECOVERY_EXHAUSTED';throw failure;
 }
}
module.exports = { selectLatest, selectedModel, modelIdentity, rankModel, modelsEndpoint, resolveAiTarget, sendAiText, modelLabel, modelVendor, discoverOllamaModels, OLLAMA_DEFAULT_ENDPOINT };
