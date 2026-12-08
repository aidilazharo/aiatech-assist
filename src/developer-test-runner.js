'use strict';
// Longer, bounded project test/build budgets; no changes to approved test scripts.
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const execute=promisify(execFile);
const DEFAULTS={plan:15,baseline:15,red:10,green:15,code:15,repair:15,refactor:15,regression:30,tests:30,test:15,build:15};
function timeoutFor(operation,phase='',env=process.env){
 const key=operation==='build'?'build':Object.hasOwn(DEFAULTS,String(phase).toLowerCase())&&String(phase).toLowerCase()!=='build'?String(phase).toLowerCase():'test';
 const value=String(env['ATGV_'+key.toUpperCase()+'_TIMEOUT_MINUTES']||'').trim();
 const minutes=/^\d+$/.test(value)?Number(value):0;
 return (minutes>=1&&minutes<=120?minutes:DEFAULTS[key])*60000;
}
function classifyFailure(error,elapsedMs,timeoutMs){
 if(error?.code==='ETIMEDOUT'||(error?.killed&&error?.signal&&elapsedMs>=timeoutMs-250&&error?.code!=='ERR_CHILD_PROCESS_STDIO_MAXBUFFER'))return 'TEST_TIMEOUT';
 if(error?.code==='ERR_CHILD_PROCESS_STDIO_MAXBUFFER')return 'PROCESS_OUTPUT_LIMIT';
 if(error?.signal||error?.killed)return 'PROCESS_TERMINATED';
 if(typeof error?.code==='number')return 'TEST_FAILED';
 return 'PROCESS_START_FAILED';
}
// execFile keeps the existing no-shell invocation. Report progress without
// forwarding raw test output or credentials to the webview.
async function runCommand(bin,args,{cwd,operation='test',phase='',onProgress=async()=>{},env=process.env,runner=execute,clock=Date.now}={}){
 const timeoutMs=timeoutFor(operation,phase,env),start=clock();
 const notify=()=>Promise.resolve().then(()=>onProgress('Still running '+operation+' ('+Math.floor((clock()-start)/1000)+'s elapsed; limit '+Math.round(timeoutMs/60000)+' min)…')).catch(()=>{});
 const heartbeat=setInterval(notify,30000);
 heartbeat.unref?.();
 try{
  const {stdout,stderr}=await runner(bin,args,{cwd,timeout:timeoutMs,maxBuffer:16*1024*1024,windowsHide:true,shell:false,env});
  return {passed:true,stdout,stderr,exitCode:0,signal:null,failureCode:'',durationMs:Math.max(0,clock()-start),timeoutMs};
 }catch(error){
  const durationMs=Math.max(0,clock()-start),failureCode=classifyFailure(error,durationMs,timeoutMs);
  return {passed:false,stdout:error.stdout||'',stderr:error.stderr||'',exitCode:typeof error.code==='number'?error.code:null,signal:error.signal||null,failureCode,durationMs,timeoutMs,error};
 }finally{clearInterval(heartbeat);}
}
module.exports={timeoutFor,classifyFailure,runCommand};
