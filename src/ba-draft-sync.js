'use strict';
const {createHash,randomUUID}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const sqlite=require('./ba-local-sqlite');
const {assertWritable,validateDraft,body}=require('./ba-independent-cycle-store');

const json=value=>JSON.parse(JSON.stringify(value));
const digest=state=>createHash('sha256').update(JSON.stringify(json(state),(_key,value)=>
 value&&typeof value==='object'&&!Array.isArray(value)
  ?Object.fromEntries(Object.keys(value).sort().map(key=>[key,value[key]])):value)).digest('hex');
const matches=(row,point)=>point&&row.revision===point.revision&&digest(row.state)===point.hash;
const pendingKey='draft-confluence-outbox-v1';
const conflict=()=>Object.assign(Error('Confluence changed since this draft was opened. Local edits are retained; nothing was overwritten.'),{code:'ATGV_BR_SYNC_CONFLICT'});
const approvalChanged=()=>Error('The saved draft changed. Review the latest Jira work items and approve again.');
const point=(revision,state)=>({revision,hash:digest(state)});
function create({root,scope,actor,store,verify}){
 const active=new Map();
 const namespace=row=>[...scope(row),row.pageId];
 const entry=row=>sqlite.get(root,namespace(row),pendingKey);
 const get=row=>{const value=entry(row);return value?.clean?null:value;};
 const update=(row,fn)=>sqlite.updateCheckpoint(root,namespace(row),pendingKey,fn);
 function view(remote){
  const pending=entry(remote);
  if(!pending)return remote;
  // Never source remote ownership, lifecycle or publication authorization from SQLite.
  if(remote.state.ownerId!==actor||remote.state.transfer||remote.state.archivedAt||remote.state.publicationJournal||
     remote.state.source?.checksum!==pending.state.source?.checksum)return remote;
  if(pending.clean)return remote.revision<pending.base.revision?{...remote,state:pending.state,revision:pending.base.revision}:remote;
  return {...remote,state:pending.state,revision:pending.localRevision,syncPending:true,
   syncConflict:!matches(remote,pending.base)&&!matches(remote,pending.flight)};
 }
 function stage(row,next){
  assertWritable(row.state,actor);
  assertWritable(next,actor);
  if(row.state.id!==next.id||row.state.projectId!==next.projectId||
     row.state.source?.checksum!==next.source?.checksum)throw Error('Local draft identity or source changed.');
  validateDraft(next);
  body(next); // Refuse to queue a checkpoint too large for the shared record.
  const value=update(row,old=>{
   const continuing=old?.localRevision===row.revision;
   if(old&&!old.clean&&!continuing||!continuing&&!Number.isSafeInteger(row.revision)||
      old?.clean&&!continuing&&row.revision<old.base.revision)throw Error('Local draft changed. Reopen its latest checkpoint.');
   return {base:continuing?old.base:point(row.revision,row.state),flight:continuing?old.flight:null,localRevision:'local-'+randomUUID(),state:json(next)};
  });
  if(!value)throw Error('Local SQLite is unavailable. The current draft was not saved.');
  return {...row,state:value.state,revision:value.localRevision,syncPending:true};
 }
 async function drain(row){
  // Snapshot each attempted write durably. A lost response is reconciled by an
  // exact revision and content match before attempting another write.
  for(let round=0;round<8;round++){
   let queued=get(row);
   if(!queued)return;
   await verify();
   let remote=await store.read(row.pageId);
   if(remote.state.ownerId!==actor||remote.state.transfer||remote.state.archivedAt||remote.state.publicationJournal||
      remote.state.source?.checksum!==queued.state.source?.checksum)throw conflict();
   if(matches(remote,queued.flight)){
    update(row,current=>{
     if(!current||current.flight?.hash!==queued.flight.hash||current.flight?.revision!==queued.flight.revision)return current;
     return {...current,clean:current.localRevision===queued.flight.localRevision,base:point(remote.revision,remote.state),flight:null};
    });
    continue;
   }
   if(!matches(remote,queued.base))throw conflict();
   queued=update(row,current=>{
    if(!current||current.clean||!matches(remote,current.base))return current;
    if(current.flight)return current;
    return {...current,flight:{...point(remote.revision+1,current.state),localRevision:current.localRevision,state:current.state}};
   });
   if(!queued||queued.clean||!matches(remote,queued.base))continue;
   await verify();
   remote=await store.syncDraftState(row.pageId,remote.revision,remote.state,queued.flight.state,actor);
   if(!matches(remote,queued.flight)||!isDeepStrictEqual(remote.state,queued.flight.state))throw Error('Confluence has not confirmed the saved draft. SQLite retains it for retry.');
   update(row,current=>{
    if(!current||current.flight?.hash!==queued.flight.hash||current.flight?.revision!==queued.flight.revision)return current;
    return {...current,clean:current.localRevision===queued.flight.localRevision,base:point(remote.revision,remote.state),flight:null};
   });
  }
 }
 function flush(row){
  if(active.has(row.pageId))return active.get(row.pageId);
  const run=drain(row).finally(()=>active.delete(row.pageId));
  active.set(row.pageId,run);
  return run;
 }
 async function flushApproved(row){
  // The user's approval applies to the draft shown, not edits staged by
  // another window while the Confluence write was in progress.
  const pending=get(row);
  if(pending){
   if(!row.syncPending||pending.localRevision!==row.revision)throw approvalChanged();
   try{await flush(row);}
   catch(error){
    if(error?.code==='ATGV_BR_SYNC_CONFLICT')throw error;
    throw Error('Confluence could not verify the saved draft. Your local edits are safe. No Jira items were published by this attempt.');
   }
  }
  if(row.syncPending){
   await verify();
   const remote=await store.read(row.pageId);
   if(get(row)||digest(remote.state)!==digest(row.state))throw approvalChanged();
   return remote;
  }
  if(get(row))throw approvalChanged();
 }
 return {get,view,stage,flush,flushApproved};
}
// Bound the manual UI wait without dropping the in-flight write or starting
// another one. The outbox still reconciles the exact revision in the background.
async function waitForFeedback(work,{timeoutMs=8000,signal}={}){
 let timer;
 let abort;
 try{
  signal?.throwIfAborted();
  const limit=new Promise((resolve,reject)=>{
   timer=setTimeout(()=>resolve({status:'pending'}),timeoutMs);
   if(signal){
    abort=()=>reject(signal.reason);
    signal.addEventListener('abort',abort,{once:true});
   }
  });
  return await Promise.race([limit,work()]);
 }finally{
  clearTimeout(timer);
  if(abort)signal.removeEventListener('abort',abort);
 }
}
module.exports={create,digest,waitForFeedback};
