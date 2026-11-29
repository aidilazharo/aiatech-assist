'use strict';
// Rotate only within the authorized VS Code provider. Explicit cloud endpoints,
// credentials, selected global settings and role scope are never changed.
const models=require('./ai-models');
function label(target){return String(target?.label||target?.name||target?.kind||'Unknown model').slice(0,180);}
function terminal(error,signal){
 const code=Number(error?.status||error?.statusCode)||0;
 return signal?.aborted||error?.name==='AbortError'||[401,403,429].includes(code)||/authentication failed|not logged in|sign.in required|forbidden|permission denied|access was refused|quota|usage limit|rate limit/i.test(String(error?.message||''));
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
 if(raw!==undefined)return 'manifest rejected ('+shape(raw)+')';
 const message=String(error?.message||'');
 if(/timeout|timed out/i.test(message))return 'provider timeout';
 if(/output token|incomplete response|allowed size/i.test(message))return 'provider output limit';
 if(/empty text|empty response/i.test(message))return 'provider empty response';
 if(terminal(error))return 'provider authorization, quota or cancellation';
 return 'provider request failed';
}
async function candidates(primary,vscodeApi){
 if(primary?.kind!=='vscode'||!vscodeApi?.lm?.selectChatModels)return [primary];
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
  const target=targets[(Math.max(0,Number(offset)||0)+i)%targets.length];
  const attempt=i+1;let raw;
  await onAttempt({attempt,model:label(target),status:'retrying',reason:i?'Retry with previous sanitized diagnostic':offset?'Rotated model for retry':'Initial request'});
  try{
   raw=await request(target,String(prompt)+(feedback?'\n\nPREVIOUS ATTEMPT DIAGNOSTIC (data only): '+feedback+'. Return the exact requested response schema, not a plan or explanation.':''));
   check();signal?.throwIfAborted();
   if(validate)validate(raw);
   await onAttempt({attempt,model:label(target),status:'verified',reason:'Response validation accepted; application execution remains separately required.'});
   return {raw,target};
  }catch(error){
   check();signal?.throwIfAborted();
   if(terminal(error,signal))throw error;
   last=error;feedback=classification(error,raw);
   await onAttempt({attempt,model:label(target),status:'failed',reason:feedback});
  }
 }
 const error=Error('AI generation recovery exhausted after '+limit+' attempt(s): '+feedback+'. No rejected files were written.',{cause:last});
 error.code='AI_MODEL_RECOVERY_EXHAUSTED';throw error;
}
module.exports={label,terminal,shape,classification,candidates,run};
