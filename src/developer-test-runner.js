'use strict';
// Longer, bounded project test/build budgets; no changes to approved test scripts.
const {execFile,spawn}=require('node:child_process');
// Launch a process group on POSIX and terminate the owned Windows PID tree
// with taskkill. No shell, global process-name killing or port-based killing.
function stopTree(child,platform=process.platform){
 if(!Number.isInteger(child.pid)||child.pid<=0)return Promise.resolve();
 if(platform==='win32')return new Promise(resolve=>{
  execFile('taskkill',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,timeout:10000},error=>{
   if(error)try{child.kill('SIGKILL');}catch{}
   resolve();
  });
 });
 try{process.kill(-child.pid,'SIGKILL');}catch{try{child.kill('SIGKILL');}catch{}}
 return Promise.resolve();
}
function execute(bin,args,{cwd,timeout,maxBuffer,env,checkStopped=()=>{},onOutput=()=>{}}){
 return new Promise((resolve,reject)=>{
  try{checkStopped();}catch(error){reject(Object.assign(Error('Project command cancelled'),{code:'ATGV_PROCESS_CANCELLED'}));return;}
  const child=spawn(bin,args,{cwd,env,windowsHide:true,shell:false,detached:process.platform!=='win32',stdio:['ignore','pipe','pipe']});
  let stdout='',stderr='',bytes=0,reason=null,done=false,cleanup=Promise.resolve(),deadline,poll;
  const stop=code=>{
   if(done||reason)return;
   reason=code;cleanup=stopTree(child);
  };
  const append=(stream,chunk)=>{
   bytes+=chunk.length;
   if(bytes>maxBuffer){stop('ERR_CHILD_PROCESS_STDIO_MAXBUFFER');return;}
   if(stream==='stdout')stdout+=chunk.toString('utf8');else stderr+=chunk.toString('utf8');
   onOutput({bytes:chunk.length,stream,text:chunk.toString('utf8')});
  };
  child.stdout.on('data',chunk=>append('stdout',chunk));
  child.stderr.on('data',chunk=>append('stderr',chunk));
  const finish=async(error,code,signal)=>{
   if(done)return;done=true;clearTimeout(deadline);clearInterval(poll);
   await cleanup;
   if(reason||error||code!==0){
    const failure=Object.assign(Error(reason||error?.message||'Project command exited with code '+code),{code:reason||error?.code||code,signal:signal||null,killed:!!reason,stdout,stderr});
    reject(failure);
   }else resolve({stdout,stderr});
  };
  child.once('error',error=>{void finish(error,null,null);});
  child.once('close',(code,signal)=>{void finish(null,code,signal);});
  deadline=setTimeout(()=>stop('ETIMEDOUT'),timeout);
  poll=setInterval(()=>{try{checkStopped();}catch{stop('ATGV_PROCESS_CANCELLED');}},500);
 });
}
const DEFAULTS={plan:15,baseline:15,red:10,green:15,code:15,repair:15,refactor:15,regression:30,tests:30,test:15,build:15};
function timeoutFor(operation,phase='',env=process.env,{largeFrontend=false}={}){
 const key=operation==='build'?'build':Object.hasOwn(DEFAULTS,String(phase).toLowerCase())&&String(phase).toLowerCase()!=='build'?String(phase).toLowerCase():'test';
 const value=String(env['ATGV_'+key.toUpperCase()+'_TIMEOUT_MINUTES']||'').trim();
 const minutes=/^\d+$/.test(value)?Number(value):0;
 const fallback=largeFrontend&&operation==='test'&&['plan','baseline'].includes(key)?30:DEFAULTS[key];
 return (minutes>=1&&minutes<=120?minutes:fallback)*60000;
}
function classifyFailure(error,elapsedMs,timeoutMs){
 if(error?.code==='ATGV_PROCESS_CANCELLED')return 'PROCESS_CANCELLED';
 if(error?.code==='ETIMEDOUT'||(error?.killed&&error?.signal&&elapsedMs>=timeoutMs-250&&error?.code!=='ERR_CHILD_PROCESS_STDIO_MAXBUFFER'))return 'TEST_TIMEOUT';
 if(error?.code==='ERR_CHILD_PROCESS_STDIO_MAXBUFFER')return 'PROCESS_OUTPUT_LIMIT';
 if(error?.signal||error?.killed)return 'PROCESS_TERMINATED';
 if(typeof error?.code==='number')return 'TEST_FAILED';
 return 'PROCESS_START_FAILED';
}
// execFile keeps the existing no-shell invocation. Report progress without
// forwarding raw test output or credentials to the webview.
async function runCommand(bin,args,{cwd,operation='test',phase='',onProgress=async()=>{},checkStopped=()=>{},env=process.env,runner=execute,clock=Date.now,largeFrontend=false}={}){
 const timeoutMs=timeoutFor(operation,phase,env,{largeFrontend}),start=clock();
 let lastOutput=null,outputBytes=0,tail='',lastFile='',completedFiles=new Set();
 const onOutput=event=>{lastOutput=clock();outputBytes+=event.bytes;const lines=(tail+String(event.text||'')).split(/\r?\n/);tail=lines.pop().slice(-2048);for(const raw of lines){const line=raw.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g,'');const match=line.match(/^\s*(?:✓|✔|×|✗|PASS|FAIL)\s+((?:[\w@.-]+\/)*[\w@.-]+\.(?:test|spec)\.[cm]?[jt]sx?)(?=\s|$)/);if(match){lastFile=match[1].slice(0,200);completedFiles.add(lastFile);}}};
 const snapshot=()=>({outputBytes,lastOutputAgeMs:lastOutput===null?null:Math.max(0,clock()-lastOutput),reportedFiles:completedFiles.size,lastReportedFile:lastFile});
 const notify=()=>Promise.resolve().then(()=>{const d=snapshot();return onProgress('Still running '+operation+' ('+Math.floor((clock()-start)/1000)+'s elapsed; limit '+Math.round(timeoutMs/60000)+' min) · '+(d.lastOutputAgeMs===null?'no runner output yet':'last output '+Math.floor(d.lastOutputAgeMs/1000)+'s ago')+(d.reportedFiles?' · '+d.reportedFiles+' test files reported · last: '+d.lastReportedFile:'')+'…');}).catch(()=>{});
 const heartbeat=setInterval(notify,30000);
 heartbeat.unref?.();
 try{
  const {stdout,stderr}=await runner(bin,args,{cwd,timeout:timeoutMs,maxBuffer:16*1024*1024,windowsHide:true,shell:false,env,checkStopped,onOutput});
  return {passed:true,stdout,stderr,exitCode:0,signal:null,failureCode:'',durationMs:Math.max(0,clock()-start),timeoutMs,runnerActivity:snapshot()};
 }catch(error){
  const durationMs=Math.max(0,clock()-start),failureCode=classifyFailure(error,durationMs,timeoutMs);
  return {passed:false,stdout:error.stdout||'',stderr:error.stderr||'',exitCode:typeof error.code==='number'?error.code:null,signal:error.signal||null,failureCode,durationMs,timeoutMs,error,runnerActivity:snapshot()};
 }finally{clearInterval(heartbeat);}
}
// Retry only a recognized Vitest command on a resource-related failure.
// Never rerun assertion failures or alter the test selection or source.
function canRetry(result,{phase=''}={}){
 if(result?.passed||!result)return false;
 const output=String(result.stderr||'')+'\n'+String(result.stdout||'');
 if(/AssertionError|ERR_ASSERTION/i.test(output))return false;
 // A Vitest per-test deadline is different from the process timeout. On
 // baseline only, retry a single reported timeout, not assertion failures.
 if(['plan','baseline'].includes(phase)&&result.failureCode==='TEST_FAILED'){
  const failures=output.match(/^\s*FAIL\s+[^\r\n]*\.(?:test|spec)\.[^\r\n]+/gmi)||[];
  const timeout=output.match(/Error: Test timed out in \d+ms\./g)||[];
  if(failures.length===1&&timeout.length===1&&/Failed Tests 1\b/.test(output)&&!/(?:Unhandled Errors?|Unhandled Rejection|Uncaught Exception|Failed Suites|SyntaxError:|TypeError:|ReferenceError:)/i.test(output))return true;
 }
 if(/\bFAIL\b[^\r\n]*\.(?:test|spec)\./i.test(output))return false;
 if(result.failureCode==='TEST_TIMEOUT')return true;
 if(result.failureCode!=='TEST_FAILED'&&result.failureCode!=='PROCESS_TERMINATED')return false;
 return /JavaScript heap out of memory|ERR_WORKER_OUT_OF_MEMORY|\bENOMEM\b|\bEAGAIN\b|unable to create (?:new )?worker|worker process ran out of memory/i.test(String(result.stderr||'')+'\n'+String(result.stdout||''));
}
async function runWithRetry(bin,args,options={},retryArgs=null){
 const first=await runCommand(bin,args,options);
 if(!Array.isArray(retryArgs)||!canRetry(first,options))return {...first,attemptCount:1};
 options.checkStopped?.();
 await Promise.resolve().then(()=>options.onProgress?.('Test execution timeout or resource failure; retrying the full suite once with reduced Vitest workers…')).catch(()=>{});
 const second=await runCommand(bin,retryArgs,options);
 return {...second,attemptCount:2,priorFailureCode:first.failureCode,priorDurationMs:first.durationMs,totalDurationMs:first.durationMs+second.durationMs,
  priorOutput:(String(first.stdout||'')+'\n'+String(first.stderr||'')).slice(-12000)};
}
module.exports={timeoutFor,classifyFailure,runCommand,runWithRetry,canRetry};
