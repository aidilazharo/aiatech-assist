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
// Publish only a complete, synced record. An interrupted writer leaves at most
// an unreferenced temporary file, never a partially written execution lock.
async function publishRecord(file,raw){
 const temp=file+'.pending-'+crypto.randomUUID();
 let handle;
 try{
  handle=await fs.open(temp,'wx',0o600);
  await handle.writeFile(raw);await handle.sync();await handle.close();handle=null;
  try{await fs.link(temp,file);return true;}
  catch(error){if(error.code==='EEXIST')return false;throw error;}
 }finally{if(handle)await handle.close().catch(()=>{});await fs.unlink(temp).catch(()=>{});}
}
async function confirmLegacyInVSCode(file){
 let vscode;try{vscode=require('vscode');}catch{return false;}
 const action='Recover Execution Lock';
 return (await vscode.window.showWarningMessage(
  'ATGV found an execution lock without a verifiable owner. Stop all other VS Code/ATGV processes and any development process using this project before recovery.',
  {modal:true,detail:'Only this lock will be removed: '+file+'. BR data and checkpoints are preserved. Do not continue if any writer is still active.'},action))===action;
}
async function snapshot(file){
 try{
  const stat=await fs.lstat(file);
  if(!stat.isFile()||stat.isSymbolicLink()||stat.size>MAX_BYTES)throw blocked('Unexpected local execution lock format. Stop ATGV and inspect '+file+' before retrying.');
  const raw=await fs.readFile(file,'utf8');let record;
  try{record=JSON.parse(raw);}catch{}
  return {raw,record:isRecord(record)?record:null,partial:record,mtime:stat.mtimeMs,ino:stat.ino,dev:stat.dev};
 }catch(error){if(error.code==='ENOENT')return null;throw error;}
}
async function acquire(file,input,{onRecovered=()=>{},state=processState,host=os.hostname(),confirmLegacyRecovery=confirmLegacyInVSCode}={}){
 await fs.mkdir(path.dirname(file),{recursive:true});
 const record={schema:1,runId:crypto.randomUUID(),pid:process.pid,host,brId:String(input.brId||''),roleId:String(input.roleId||''),createdAt:new Date().toISOString()};
 const raw=JSON.stringify(record);
 for(let attempt=0;attempt<4;attempt++){
  if(await publishRecord(file,raw)){
   const assertHeld=async()=>{if((await snapshot(file))?.raw!==raw)throw blocked('Local execution lock changed; stop this run before retrying.');};
   const release=async()=>{await assertHeld();await fs.unlink(file);};
   return {runId:record.runId,assertHeld,release};
  }
  const prior=await snapshot(file);if(!prior)continue;
  const owner=prior.record;
  const knownOwner=owner||prior.partial;
  if(knownOwner?.host&&knownOwner.host!==host)throw blocked('Local output lock belongs to another computer ('+knownOwner.host+'). Stop its execution before retrying.');
  if(Number.isSafeInteger(knownOwner?.pid)&&knownOwner.pid>0){
   const running=state(knownOwner.pid);
   if(running!=='dead')throw blocked('Local execution owner (PID '+knownOwner.pid+') is '+(running==='alive'?'still active':'not verifiably stopped')+'. Stop that run or use a separate local workspace; no lock was removed.');
  }
  if(!owner){
   // Older releases created the file before writing the record. Never mistake
   // a fresh, incomplete write for an abandoned legacy lock.
   if(Date.now()-prior.mtime<30000)throw blocked('Local execution lock is incomplete or newly created. Retry after 30 seconds; no lock was removed.');
   if(!await confirmLegacyRecovery(file))throw blocked('Legacy or incomplete local execution lock. Recovery was not confirmed. Stop all other project writers and retry Recover Execution Lock. No BR data was changed.');
  }
  // Serialize stale recovery so two contenders cannot unlink a replacement lock.
  const guard=file+'.recovery';let recovery;
  try{recovery=await fs.open(guard,'wx',0o600);}
  catch(error){if(error.code==='EEXIST')throw blocked('Local lock recovery is already in progress. Retry after it finishes. If interrupted, stop all ATGV processes and inspect '+guard+'.');throw error;}
  try{
   const latest=await snapshot(file);
   if(!latest||latest.raw!==prior.raw||latest.mtime!==prior.mtime||latest.ino!==prior.ino||latest.dev!==prior.dev)continue;
   if(Number.isSafeInteger(knownOwner?.pid)&&knownOwner.pid>0&&state(knownOwner.pid)!=='dead')throw blocked('Local execution owner could not be verified as stopped.');
   await fs.unlink(file);
   try{await onRecovered(owner||{roleId:'legacy',brId:'unknown BR',pid:'unknown'});}catch{}
  }finally{try{await recovery.close();}finally{await fs.unlink(guard);}}
 }
 throw blocked('Local execution lock changed repeatedly. Retry from the latest checkpoint.');
}
module.exports={acquire,BLOCKED,processState};
