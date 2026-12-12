'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const BLOCKED='ATGV_LOCAL_EXECUTION_BLOCKED';
const MAX_BYTES=4096;
function blocked(message){return Object.assign(Error(message),{code:BLOCKED});}
function isRecord(value){
 return value?.schema===1&&typeof value.runId==='string'&&/^[a-f0-9-]{36}$/i.test(value.runId)&&Number.isSafeInteger(value.pid)&&value.pid>0&&typeof value.host==='string'&&!!value.host&&typeof value.brId==='string'&&typeof value.roleId==='string';
}
function processState(pid){
 try{process.kill(pid,0);return 'alive';}
 catch(error){return error.code==='ESRCH'?'dead':'unknown';}
}
async function snapshot(file){
 try{
  const stat=await fs.lstat(file);
  if(!stat.isFile()||stat.isSymbolicLink()||stat.size>MAX_BYTES)throw blocked('Unexpected local execution lock format. Stop ATGV and inspect '+file+' before retrying.');
  const raw=await fs.readFile(file,'utf8');let record;
  try{record=JSON.parse(raw);}catch{}
  return {raw,record:isRecord(record)?record:null};
 }catch(error){if(error.code==='ENOENT')return null;throw error;}
}
async function acquire(file,input,{onRecovered=()=>{},state=processState,host=os.hostname()}={}){
 await fs.mkdir(path.dirname(file),{recursive:true});
 const record={schema:1,runId:crypto.randomUUID(),pid:process.pid,host,brId:String(input.brId||''),roleId:String(input.roleId||''),createdAt:new Date().toISOString()};
 const raw=JSON.stringify(record);
 for(let attempt=0;attempt<4;attempt++){
  let handle;
  try{handle=await fs.open(file,'wx',0o600);}
  catch(error){if(error.code!=='EEXIST')throw error;}
  if(handle){
   try{await handle.writeFile(raw);await handle.sync();}
   catch(error){await handle.close().catch(()=>{});await fs.unlink(file).catch(()=>{});throw error;}
   await handle.close();
   const assertHeld=async()=>{if((await snapshot(file))?.raw!==raw)throw blocked('Local execution lock changed; stop this run before retrying.');};
   const release=async()=>{await assertHeld();await fs.unlink(file);};
   return {runId:record.runId,assertHeld,release};
  }
  const prior=await snapshot(file);if(!prior)continue;
  const owner=prior.record;
  if(!owner)throw blocked('Legacy or incomplete local execution lock. Stop all VS Code/ATGV processes using this project, then remove only '+file+' and reopen ATGV. No BR data was changed.');
  if(owner.host!==host)throw blocked('Local output lock belongs to another computer ('+owner.host+'). Stop its execution before retrying.');
  const running=state(owner.pid);
  if(running!=='dead')throw blocked('Local '+owner.roleId+' execution for '+owner.brId+' (PID '+owner.pid+') is '+(running==='alive'?'still active':'not verifiably stopped')+'. Stop that run or use a separate local workspace; no lock was removed.');
  // Serialize stale recovery so two contenders cannot unlink a replacement lock.
  const guard=file+'.recovery';let recovery;
  try{recovery=await fs.open(guard,'wx',0o600);}
  catch(error){if(error.code==='EEXIST')throw blocked('Local lock recovery is already in progress. Retry after it finishes. If interrupted, stop all ATGV processes and inspect '+guard+'.');throw error;}
  try{
   const latest=await snapshot(file);
   if(latest?.raw!==prior.raw)continue;
   if(state(owner.pid)!=='dead')throw blocked('Local execution owner could not be verified as stopped.');
   await fs.unlink(file);
   try{await onRecovered(owner);}catch{}
  }finally{try{await recovery.close();}finally{await fs.unlink(guard);}}
 }
 throw blocked('Local execution lock changed repeatedly. Retry from the latest checkpoint.');
}
module.exports={acquire,BLOCKED,processState};
