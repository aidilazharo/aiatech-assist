'use strict';

// Bound each BA model attempt, including providers that ignore cancellation.
const retryable=error=>error?.code==='ATGV_BA_AI_TIMEOUT'||/no choices|empty (?:text )?(?:response|output)|no final message|no usable response|incomplete response|output token limit|timed? out|timeout|rate limit|\b429\b|\b50[234]\b|temporarily unavailable|econnreset|network error|connection reset/i.test(String(error?.message||error));
const abortError=()=>Object.assign(Error('BA preparation stopped.'),{name:'AbortError'});
async function request({ai,prompt,maxChars,signal,parse,progress=()=>{},json=true,attempts=3,timeoutMs=180000}){
 if(typeof ai!=='function'||typeof parse!=='function'||!Number.isInteger(attempts)||attempts<1||attempts>3||!Number.isFinite(timeoutMs)||timeoutMs<=0)throw Error('Invalid BA AI recovery options.');
 let last;
 for(let attempt=1;attempt<=attempts;attempt++){
  if(signal?.aborted)throw abortError();
  const child=new AbortController();let timer,onAbort,invalid=false;
  const stopped=new Promise((_,reject)=>{
   onAbort=()=>{reject(abortError());child.abort();};
   signal?.addEventListener('abort',onAbort,{once:true});
   timer=setTimeout(()=>{reject(Object.assign(Error('BA AI request timed out.'),{code:'ATGV_BA_AI_TIMEOUT'}));child.abort();},timeoutMs);
  });
  try{
   const suffix=attempt===1?'':'\n\nAUTOMATIC RECOVERY: The previous response was missing or invalid. Return '+(json?'only the complete requested JSON object, with all required fields and no Markdown':'a complete concise review of the supplied evidence')+'. Preserve every source-backed requirement, mandatory control and unresolved assumption. Do not ask the user questions.';
   const raw=await Promise.race([Promise.resolve().then(()=>ai(prompt+suffix,maxChars,{json,signal:child.signal,timeoutMs})),stopped]);
   if(signal?.aborted)throw abortError();
   try{if(typeof raw!=='string'||!raw.trim())throw Error('AI returned an empty response.');return parse(raw);}catch(error){invalid=true;throw error;}
  }catch(error){
   if(signal?.aborted||error?.name==='AbortError')throw abortError();
   if(!invalid&&!retryable(error))throw error;
   last=error;
   if(attempt<attempts)progress('AI response unavailable or invalid; retrying automatically ('+(attempt+1)+'/'+attempts+').');
  }finally{clearTimeout(timer);signal?.removeEventListener('abort',onAbort);}
 }
 const error=Error('Automatic BA AI recovery exhausted after '+attempts+' attempts. Saved source and completed preparation are retained. No business input is required.',{cause:last});error.code='ATGV_BA_AI_RECOVERY_EXHAUSTED';throw error;
}
module.exports={request,retryable};
