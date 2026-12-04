'use strict';
const {setTimeout:sleep}=require('node:timers/promises');
const COOLDOWN_MS=60000;
function temporaryAIError(error){
 const status=Number(error?.status||error?.statusCode)||0;
 const message=String(error?.message||error);
 if(error?.name==='AbortError'||[401,403].includes(status)||/authentication failed|not logged in|sign.in required|forbidden|permission denied/i.test(message))return false;
 return status===429||[408,504].includes(status)||/timeout|timed out|ETIMEDOUT|rate.limit|quota|usage.limit|allowance|too many requests|throttl/i.test(message);
}
async function withCooldown(request,{signal,check=()=>{},onCooldown=async()=>{},delay=(ms)=>sleep(ms,undefined,{signal}),maxRetries=2}={}){
 for(let retry=0;;retry++){
  check();signal?.throwIfAborted();
  try{return await request();}catch(error){
   check();signal?.throwIfAborted();
   if(!temporaryAIError(error)||retry>=maxRetries)throw error;
   await onCooldown({retry:retry+1,seconds:60,reason:'AI timeout or usage allowance limit'});
   await delay(COOLDOWN_MS);check();signal?.throwIfAborted();
  }
 }
}
function resumeIndex(criteria){
 if(!Array.isArray(criteria)||!criteria.length)return -1;
 const index=criteria.findIndex(row=>!['complete','already-implemented'].includes(row.status));
 return index<0?criteria.length:index;
}
module.exports={COOLDOWN_MS,temporaryAIError,withCooldown,resumeIndex};
