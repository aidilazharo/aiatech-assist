'use strict';
// Durable sequential BA work queue; only read/AI work may run under deadlines.
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const hash=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const TIMEOUTS=[120000,240000,480000,240000];
async function directory(root){
 let dir=root;
 for(const name of ['artifacts','business-requirements']){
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
async function sourceFiles(root,sourceDigest,units){
 if(!/^[a-f0-9]{64}$/.test(sourceDigest))throw Error('Invalid source fingerprint.');
 const dir=await directory(root),files=[];
 for(const unit of units){
  if(!Number.isInteger(unit.brIndex)||!Number.isInteger(unit.partIndex)||!/^[a-f0-9]{64}$/.test(unit.digest)||crypto.createHash('sha256').update(unit.text,'utf8').digest('hex')!==unit.digest)throw Error('Invalid BR source unit.');
  const name=sourceDigest+'-BR-'+String(unit.brIndex).padStart(3,'0')+'-part-'+unit.partIndex+'-'+unit.digest+'.txt';
  const file=path.join(dir,name),old=await checkedRead(file);
  if(old===null)await atomic(file,unit.text);else if(old!==unit.text)throw Error('BR source artifact changed.');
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
async function run({root,stage,identity,tasks,signal,work,progress=async()=>{},timeouts=TIMEOUTS,allowIncomplete=false}){
 if(!/^[a-z-]+$/.test(stage)||!tasks.length||new Set(tasks.map(t=>t.id)).size!==tasks.length)throw Error('Invalid BR queue.');
 if(!Array.isArray(timeouts)||timeouts.length!==4||timeouts.some(t=>!Number.isFinite(t)||t<=0))throw Error('Invalid BR attempt budgets.');
 const dir=await directory(root),fingerprint=hash({stage,identity,tasks:tasks.map(t=>({id:t.id,input:t.input}))});
 const file=path.join(dir,stage+'-'+fingerprint+'.json');
 const raw=await checkedRead(file);
 const state=raw===null?{schema:1,stage,fingerprint,items:tasks.map(t=>({id:t.id,label:t.label||t.id,status:'pending',attempts:0,history:[]}))}:JSON.parse(raw);
 if(state.schema!==1||state.fingerprint!==fingerprint||JSON.stringify(state.items.map(x=>x.id))!==JSON.stringify(tasks.map(t=>t.id)))throw Error('Invalid BR queue checkpoint.');
 const save=()=>atomic(file,JSON.stringify(state,null,2)+'\n');
 const notify=()=>progress({stage,completed:state.items.filter(x=>x.status==='completed').map(x=>x.label),items:state.items.map(({id,label,status,attempts,history})=>({id,label,status,attempts,history})),total:tasks.length});
 for(const item of state.items){
  if(item.status==='completed'&&(!Object.hasOwn(item,'result')||item.resultHash!==hash(item.result)))throw Error('Invalid completed BR checkpoint.');
  if(item.status!=='completed'){item.status='pending';item.attempts=0;}
 }
 await save();await notify();
 // Each round visits all unfinished BRs once, rather than retrying one BR in place.
 for(let round=0;round<timeouts.length;round++){
  for(let i=0;i<tasks.length;i++){
   signal?.throwIfAborted();
   const item=state.items[i];if(item.status==='completed')continue;
   item.status='running';item.attempts=round+1;await save();await notify();
   const start=Date.now();
   let result,error;
   try{result=await bounded(child=>work(tasks[i],{signal:child,timeoutMs:timeouts[round],attempt:round+1,modelOffset:Math.max(0,round-1),generalize:round===3}),signal,timeouts[round]);if(result===undefined)throw Error('No validated BR result.');}
   catch(e){error=e;}
   signal?.throwIfAborted();
   if(error){
    item.status=round===timeouts.length-1?'failed':'deferred';
    // Avoid storing provider error strings which may contain credentials or source text.
    item.history.push({attempt:round+1,ms:Date.now()-start,status:item.status,reason:error.code==='ATGV_BR_TIMEOUT'?'timeout':'request-or-validation-failed'});
   }else{
    item.status='completed';item.result=result;item.resultHash=hash(result);
    item.history.push({attempt:round+1,ms:Date.now()-start,status:'completed'});
   }
   item.history=item.history.slice(-16);
   await save();await notify();
  }
 }
 const failed=state.items.filter(x=>x.status!=='completed');
 if(failed.length&&!allowIncomplete)throw Error('BR '+stage+' incomplete: '+failed.map(x=>x.label).join(', ')+'. Completed BR checkpoints retained. Resume to retry only unfinished items.');
 return state.items.map(x=>x.status==='completed'?x.result:undefined);
}
module.exports={run,sourceFiles,TIMEOUTS,hash};
