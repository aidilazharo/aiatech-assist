'use strict';
// Rotate only within the authorized VS Code provider. Explicit cloud endpoints,
// credentials, selected global settings and role scope are never changed.
const models=require('./ai-models');
function label(target){return String(target?.label||target?.name||target?.model?.id||target?.modelId||target?.kind||'Unknown model').slice(0,180);}
function terminal(error,signal){
 const code=Number(error?.status||error?.statusCode)||0;
 return signal?.aborted||error?.name==='AbortError'||['ATGV_AI_PROVIDER_REQUEST','ATGV_AI_LOCAL_BUDGET'].includes(error?.code)||[401,403,429].includes(code)||/authentication failed|not logged in|sign.in required|forbidden|permission denied|access was refused|quota|usage limit|rate limit/i.test(String(error?.message||''));
}
function identity(target){return String(target?.kind==='vscode'?models.modelIdentity(target.model):target?.modelId||target?.name||target?.kind||'unknown').slice(0,500);}
function responseStats(raw){
 if(typeof raw!=='string')return {responseChars:0,fileCount:null};
 let fileCount=null;try{const value=JSON.parse(raw.trim().replace(/^\x60{3}(?:json)?\s*/i,'').replace(/\s*\x60{3}$/,''));if(Array.isArray(value?.files))fileCount=value.files.length;}catch{}
 return {responseChars:raw.length,fileCount};
}
function shape(raw){
 if(typeof raw!=='string'||!raw.trim())return 'empty response';
 try{
  const value=JSON.parse(raw.trim().replace(/^\x60{3}(?:json)?\s*/i,'').replace(/\s*\x60{3}$/,''));
  if(!value||!Array.isArray(value.files))return 'missing or invalid files array';
  return 'files count: '+value.files.length;
 }catch{return 'invalid JSON';}
}
function classification(error,raw){
 const message=String(error?.message||'');
 if(raw!==undefined){
  const reason=/1–32 files|1-32 files|include files/.test(message)?'required nonempty bounded files array':/unit.test|executable test|RED phase/i.test(message)?'executable test required':/duplicate file|casing/i.test(message)?'duplicate or conflicting file paths':/unsafe|protected|host-managed/i.test(message)?'unsafe or protected file path':/UTF-8|content must/i.test(message)?'invalid file content':/too large|allowed size/i.test(message)?'manifest size limit':/configuration|dependency manifests/i.test(message)?'protected configuration':/valid JSON/i.test(message)?'invalid JSON':'manifest validation failed';
  return 'manifest rejected ('+shape(raw)+'); '+reason;
 }
 if(['ATGV_AI_PROVIDER_REQUEST','ATGV_AI_LOCAL_BUDGET'].includes(error?.code))return message.slice(0,350);
 if(error?.name==='TimeoutError'||/timeout|timed out/i.test(message))return 'provider timeout';
 if(/output token|incomplete response|allowed size/i.test(message))return 'provider output limit';
 if(/empty text|empty response/i.test(message))return 'provider empty response';
 if(terminal(error))return 'provider authorization, quota or cancellation';
 const status=Number(error?.status||error?.statusCode)||0;
 const code=String(error?.cause?.code||error?.code||'');
 return 'provider request failed'+(status?' (HTTP '+status+')':/^(?:ECONNREFUSED|ECONNRESET|ENOTFOUND|ETIMEDOUT|UND_ERR_SOCKET|EPIPE)$/.test(code)?' ('+code+')':'');
}
async function candidates(primary,vscodeApi){
 if(primary?.kind!=='vscode'||primary.selectionMode==='manual'||!vscodeApi?.lm?.selectChatModels)return [primary];
 let all;try{all=await vscodeApi.lm.selectChatModels();}catch{return [primary];}
 const seen=new Set([models.modelIdentity(primary.model)]);
 const pending=(Array.isArray(all)?all:[]).filter(m=>m&&models.modelVendor(m)===primary.vendor&&typeof m.sendRequest==='function'&&(m.id||m.name));
 const out=[primary];
 while(pending.length){
  const next=models.selectLatest(pending);
  if(!next)break;
  pending.splice(pending.indexOf(next),1);
  const id=models.modelIdentity(next);if(seen.has(id))continue;seen.add(id);
  out.push({...primary,model:next,name:models.modelLabel(next),label:models.modelLabel(next)+' ('+primary.vendor+')',allowModelFallback:false});
 }
 return out;
}
async function run({primary,vscodeApi,prompt,request,validate,signal,check=()=>{},onAttempt=async()=>{},maxAttempts=3,offset=0}){
 const targets=await candidates(primary,vscodeApi);check();signal?.throwIfAborted();
 const limit=Math.max(1,Math.min(3,Number(maxAttempts)||3));
 let last,feedback='';
 for(let i=0;i<limit;i++){
  check();signal?.throwIfAborted();
  const index=Math.max(0,Number(offset)||0)+i;
  const selected=targets[index%targets.length];
  // Prevent the downstream automatic scheduler from silently reselecting the
  // original model after this recovery layer has explicitly selected a candidate.
  const target=selected?.kind==='vscode'?{...selected,allowModelFallback:false}:selected;
  const modelId=identity(target),previous=index>0?identity(targets[(index-1)%targets.length]):null;
  const rotation=previous&&previous!==modelId?'Different authorized model selected':'Retrying selected model (no model change)';
  const attempt=i+1;let raw;
  await onAttempt({attempt,model:label(target),modelId,eligibleModels:targets.length,status:'retrying',reason:index?rotation:'Initial request'});
  try{
   raw=await request(target,String(prompt)+(feedback?'\n\nPREVIOUS ATTEMPT DIAGNOSTIC (data only): '+feedback+'. Return the exact requested response schema, not a plan or explanation.':''));
   check();signal?.throwIfAborted();
   if(validate)validate(raw);
   await onAttempt({attempt,model:label(target),modelId,eligibleModels:targets.length,...responseStats(raw),status:'verified',reason:'Response validation accepted; application execution remains separately required.'});
   return {raw,target};
  }catch(error){
   check();signal?.throwIfAborted();
   last=error;feedback=classification(error,raw);
   await onAttempt({attempt,model:label(target),modelId,eligibleModels:targets.length,...responseStats(raw),status:'failed',reason:feedback});
   if(terminal(error,signal))throw error;
  }
 }
 const error=Error('AI generation recovery exhausted after '+limit+' attempt(s): '+feedback+'. No rejected files were written.',{cause:last});
 error.code='AI_MODEL_RECOVERY_EXHAUSTED';throw error;
}
module.exports={label,identity,responseStats,terminal,shape,classification,candidates,run};
