'use strict';
// Durable sequential BA work queue; only read/AI work may run under deadlines.
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const hash=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const sqlite=require('./ba-local-sqlite');
// Cold-start allowance only; subsequent BRs use the last successful elapsed
// time for this stage. The floor prevents near-zero cached work from causing
// immediate timeouts; the ceiling bounds runaway retries and host timers.
const INITIAL_BENCHMARK_MS=120000,MIN_BENCHMARK_MS=15000,MAX_BENCHMARK_MS=3600000,MAX_ROUNDS=4;
const validMs=value=>Number.isFinite(value)&&value>0;
const clampMs=value=>Math.max(MIN_BENCHMARK_MS,Math.min(MAX_BENCHMARK_MS,Math.ceil(value)));
function nextBudget(benchmark,previous=0){return clampMs(Math.max(benchmark,previous?previous*2:0));}
async function benchmarkStore(root,stage,scope=[]){
 if(!/^[a-z-]+$/.test(stage))throw Error('Invalid BR benchmark stage.');
 const file=path.join(await directory(root,scope),'benchmark-'+stage+'.json');
 const raw=await checkedRead(file),saved=raw?JSON.parse(raw):null;
 let benchmark=validMs(saved?.completionMs)?clampMs(saved.completionMs):INITIAL_BENCHMARK_MS;
 return {get value(){return benchmark;},async record(ms){
  benchmark=clampMs(ms);
  await atomic(file,JSON.stringify({schema:1,stage,completionMs:benchmark,measuredMs:ms,updatedAt:new Date().toISOString()},null,2)+'\n');
  return benchmark;
 }};
}

async function directory(root,scope=[]){
 if(!Array.isArray(scope)||scope.some(part=>typeof part!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,179}$/.test(part)))throw Error('Invalid BR artifact scope.');
 let dir=root;
 for(const name of ['artifacts',...scope,'business-requirements']){
  dir=path.join(dir,name);
  await fs.mkdir(dir,{mode:0o700}).catch(e=>{if(e.code!=='EEXIST')throw e;});
  const st=await fs.lstat(dir);if(!st.isDirectory()||st.isSymbolicLink())throw Error('Unsafe BR artifact directory.');
 }
 return dir;
}
async function checkedRead(file){
 const st=await fs.lstat(file).catch(e=>e.code==='ENOENT'?null:Promise.reject(e));
 if(!st)return null;
 if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||st.size>50*1024*1024)throw Error('Unsafe BR checkpoint file.');
 return fs.readFile(file,'utf8');
}
async function atomic(file,data){
 const temp=file+'.'+crypto.randomUUID()+'.tmp';
 try{await fs.writeFile(temp,data,{flag:'wx',mode:0o600});await fs.rename(temp,file);}
 finally{await fs.rm(temp,{force:true}).catch(()=>{});}
}
async function sourceFiles(root,sourceDigest,units,scope=[]){
 if(!/^[a-f0-9]{64}$/.test(sourceDigest))throw Error('Invalid source fingerprint.');
 const dir=await directory(root,scope),files=[];
 for(const unit of units){
  if(!Number.isInteger(unit.brIndex)||!Number.isInteger(unit.partIndex)||!/^[a-f0-9]{64}$/.test(unit.digest)||crypto.createHash('sha256').update(unit.text,'utf8').digest('hex')!==unit.digest)throw Error('Invalid BR source unit.');
  const name=sourceDigest+'-BR-'+String(unit.brIndex).padStart(3,'0')+'-part-'+unit.partIndex+'-'+unit.digest+'.txt';
  const file=path.join(dir,name),old=await checkedRead(file);
  if(old===null)await atomic(file,unit.text);else if(old!==unit.text)throw Error('BR source artifact changed.');
  sqlite.put(root,scope,'source-unit-'+unit.digest,{brIndex:unit.brIndex,partIndex:unit.partIndex,text:unit.text,digest:unit.digest});
  files.push({brIndex:unit.brIndex,partIndex:unit.partIndex,file:name,digest:unit.digest});
 }
 await atomic(path.join(dir,sourceDigest+'-source-'+hash(files)+'.json'),JSON.stringify({schema:1,sourceDigest,files},null,2)+'\n');
 return files;
}
async function bounded(work,signal,timeoutMs){
 signal?.throwIfAborted();
 const child=new AbortController();let timer,stop;
 const cancelled=new Promise((_,reject)=>{
  stop=()=>{reject(Object.assign(Error('BR processing stopped.'),{name:'AbortError'}));child.abort();};
  signal?.addEventListener('abort',stop,{once:true});
  timer=setTimeout(()=>{reject(Object.assign(Error('BR attempt exceeded its time budget.'),{code:'ATGV_BR_TIMEOUT'}));child.abort();},timeoutMs);
 });
 try{return await Promise.race([Promise.resolve().then(()=>work(child.signal)),cancelled]);}
 finally{clearTimeout(timer);signal?.removeEventListener('abort',stop);child.abort();}
}
async function run({root,scope=[],stage,identity,tasks,signal,work,progress=async()=>{},timeouts,allowIncomplete=false}){
 if(!/^[a-z-]+$/.test(stage)||!tasks.length||new Set(tasks.map(t=>t.id)).size!==tasks.length)throw Error('Invalid BR queue.');
 if(timeouts!==undefined&&(!Array.isArray(timeouts)||timeouts.length!==MAX_ROUNDS||timeouts.some(t=>!validMs(t))))throw Error('Invalid BR attempt budgets.');
 const dir=await directory(root,scope),fingerprint=hash({stage,identity,tasks:tasks.map(t=>({id:t.id,input:t.input}))});
 const file=path.join(dir,stage+'-'+fingerprint+'.json');
 const saved=sqlite.get(root,scope,stage+'-'+fingerprint);
 const raw=saved===null?await checkedRead(file):JSON.stringify(saved);
 const state=raw===null?{schema:1,stage,fingerprint,items:tasks.map(t=>({id:t.id,label:t.label||t.id,status:'pending',attempts:0,history:[]}))}:JSON.parse(raw);
 if(state.schema!==1||state.fingerprint!==fingerprint||JSON.stringify(state.items.map(x=>x.id))!==JSON.stringify(tasks.map(t=>t.id)))throw Error('Invalid BR queue checkpoint.');
 const benchmark=await benchmarkStore(root,stage,scope);
 const save=async()=>{if(!sqlite.put(root,scope,stage+'-'+fingerprint,state))await atomic(file,JSON.stringify(state,null,2)+'\n');};
 const notify=()=>progress({stage,benchmarkMs:benchmark.value,completed:state.items.filter(x=>x.status==='completed').map(x=>x.label),items:state.items.map(({id,label,status,attempts,history,budgetMs})=>({id,label,status,attempts,history,budgetMs})),total:tasks.length});
 for(const item of state.items){
  if(item.status==='completed'&&(!Object.hasOwn(item,'result')||item.resultHash!==hash(item.result)))throw Error('Invalid completed BR checkpoint.');
  if(item.status!=='completed'){
   // A stopped/crashed attempt is not counted as a failure. Preserve its
   // budget and retry escalation for the next explicit resume.
   if(item.status==='running')item.status='paused';
   if(item.status==='failed')item.status='deferred';
   item.attempts=Number.isSafeInteger(item.attempts)?item.attempts:0;
   if(!validMs(item.budgetMs))delete item.budgetMs;
  }
 }
 await save();await notify();
 // Each round visits all unfinished BRs once, rather than retrying one BR in place.
 for(let round=0;round<MAX_ROUNDS;round++){
  for(let i=0;i<tasks.length;i++){
   signal?.throwIfAborted();
   const item=state.items[i];if(item.status==='completed')continue;
   const paused=item.status==='paused';
   const attempt=paused?Math.max(1,item.attempts):item.attempts+1;
   const budget=timeouts?timeouts[round]:paused&&item.budgetMs?item.budgetMs:nextBudget(benchmark.value,item.budgetMs);
   item.status='running';item.attempts=attempt;item.budgetMs=budget;await save();await notify();
   const start=Date.now();
   let result,error;
   try{result=await bounded(child=>work(tasks[i],{signal:child,timeoutMs:budget,attempt,modelOffset:Math.max(0,attempt-2),generalize:attempt>=4}),signal,budget);if(result===undefined)throw Error('No validated BR result.');}
   catch(e){error=e;}
   if(signal?.aborted){
    item.status='paused';item.history.push({attempt,ms:Date.now()-start,budgetMs:budget,status:'paused'});
    item.history=item.history.slice(-16);await save();await notify();signal.throwIfAborted();
   }
   if(error){
    item.status=round===MAX_ROUNDS-1?'failed':'deferred';
    // Avoid storing provider error strings which may contain credentials or source text.
    item.history.push({attempt,ms:Date.now()-start,budgetMs:budget,status:item.status,reason:error.code==='ATGV_BR_TIMEOUT'?'timeout':'request-or-validation-failed'});
   }else{
    item.status='completed';item.result=result;item.resultHash=hash(result);
    item.history.push({attempt,ms:Date.now()-start,budgetMs:budget,status:'completed'});
   }
   item.history=item.history.slice(-16);
   await save();if(!error)await benchmark.record(item.history.at(-1).ms);await notify();
  }
 }
 const failed=state.items.filter(x=>x.status!=='completed');
 if(failed.length&&!allowIncomplete)throw Error('BR '+stage+' incomplete: '+failed.map(x=>x.label).join(', ')+'. Completed BR checkpoints retained. Resume to retry only unfinished items.');
 return state.items.map(x=>x.status==='completed'?x.result:undefined);
}
// Local preparation actions are kept beside the private BR queue, keyed by
// the exact canonical base revision; a changed remote draft cannot reuse them.
async function preparationCheckpoint({root,scope,identity}){
 const fingerprint=hash(identity),file=path.join(await directory(root,scope),'preparation-'+fingerprint+'.json');
 const local=sqlite.get(root,scope,'preparation-'+fingerprint);
 const raw=local===null?await checkedRead(file):null,saved=local??(raw===null?{schema:1,fingerprint,actions:[]}:JSON.parse(raw));
 if(saved.schema!==1||saved.fingerprint!==fingerprint||!Array.isArray(saved.actions)||saved.actions.length>6)throw Error('Invalid local BR preparation checkpoint.');
 return {actions:structuredClone(saved.actions),async save(actions){
  if(!Array.isArray(actions)||actions.length>6)throw Error('Invalid local BR preparation actions.');
  const value={schema:1,fingerprint,actions};
  if(!sqlite.put(root,scope,'preparation-'+fingerprint,value))await atomic(file,JSON.stringify(value,null,2)+'\n');
 }};
}
module.exports={run,sourceFiles,benchmarkStore,nextBudget,INITIAL_BENCHMARK_MS,MIN_BENCHMARK_MS,MAX_BENCHMARK_MS,MAX_ROUNDS,hash,preparationCheckpoint};
