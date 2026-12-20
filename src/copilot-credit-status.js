'use strict';

const panelStatus=new WeakMap();
const TYPE='atgvCopilotCreditLimit';

function copilotCreditLimitReached(error){
 if(error?.name==='AbortError')return false;
 const message=String(error?.message??error??'').slice(0,4000);
 // Actual Copilot errors can name the provider in the recovery instructions.
 // Do not attribute a generic HTTP 429, timeout, or another provider's quota to Copilot.
 return /\bcopilot\b/i.test(message)&&(
  /\b(?:reached|exceeded) (?:your |the )?(?:(?:copilot|premium) )?(?:credit|quota) limit\b/i.test(message)||
  /\b(?:credit|quota) limit (?:was |has been )?(?:reached|exceeded)\b/i.test(message)
 );
}

function monitorCopilotCredits(ai,panel){
 if(typeof ai!=='function'||typeof panel?.webview?.postMessage!=='function')return ai;
 let state=panelStatus.get(panel);
 if(!state){state={sequence:0,lastSignal:0,visible:false};panelStatus.set(panel,state);}
 function signal(sequence,visible){
  if(sequence<state.lastSignal)return;
  state.lastSignal=sequence;
  if(state.visible===visible)return;
  state.visible=visible;
  // Diagnostics can contain private data. Send only the boolean.
  try{void Promise.resolve(panel.webview.postMessage({type:TYPE,visible})).catch(()=>{});}catch{}
 }
 return async function(...args){
  const sequence=++state.sequence;
  try{
   const result=await ai.apply(this,args);
   signal(sequence,false);
   return result;
  }catch(error){
   if(copilotCreditLimitReached(error))signal(sequence,true);
   throw error;
  }
 };
}

module.exports={copilotCreditLimitReached,monitorCopilotCredits};
