'use strict';
const {createHash,randomUUID}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const sqlite=require('./ba-local-sqlite');
const {assertWritable,validateDraft,body}=require('./ba-independent-cycle-store');

const json=value=>JSON.parse(JSON.stringify(value));
const digest=state=>createHash('sha256').update(JSON.stringify(json(state),(_key,value)=>
 value&&typeof value==='object'&&!Array.isArray(value)
  ?Object.fromEntries(Object.keys(value).sort().map(key=>[key,value[key]])):value)).digest('hex');
// The same record marker is not enough if someone changed the surrounding
// Confluence page. Use the observed storage hash, or canonical generated
// storage for historical outbox entries and writes with a lost response.
const sameStorage=(row,point)=>point?.storageHash?row.storageHash===point.storageHash:row.managedStorage;
const covered=(row,hash,point)=>point&&hash===point.hash&&
 (row.revision===point.revision||row.revision>point.revision&&sameStorage(row,point));
const samePoint=(a,b)=>a?.revision===b?.revision&&a?.hash===b?.hash&&a?.storageHash===b?.storageHash;
const matches=(row,point)=>row.revision===point?.revision&&covered(row,digest(row.state),point);
const alreadySaved=(row,hash,pending)=>hash===digest(pending.state)&&sameStorage(row);
const pendingKey='draft-confluence-outbox-v1';
const conflict=()=>Object.assign(Error('Confluence changed since this draft was opened. Local edits are retained; nothing was overwritten.'),{code:'ATGV_BR_SYNC_CONFLICT'});
const approvalChanged=()=>Error('The saved draft changed. Review the latest Jira work items and approve again.');
const point=(revision,state,storageHash)=>({revision,hash:digest(state),storageHash});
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
  const hash=digest(remote.state);
  return {...remote,state:pending.state,revision:pending.localRevision,syncPending:true,
   syncConflict:remote.revision>=pending.base.revision&&!covered(remote,hash,pending.base)&&
    !covered(remote,hash,pending.flight)&&!alreadySaved(remote,hash,pending)};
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
   return {base:continuing?old.base:point(row.revision,row.state,row.storageHash),flight:continuing?old.flight:null,localRevision:'local-'+randomUUID(),state:json(next)};
  });
  if(!value)throw Error('Local SQLite is unavailable. The current draft was not saved.');
  return {...row,state:value.state,revision:value.localRevision,syncPending:true};
 }
 async function drain(row){
  // Snapshot each attempted write durably. A lost response is reconciled by an
  // verified content match at or after the expected revision before retrying.
  for(let round=0;round<8;round++){
   let queued=get(row);
   if(!queued)return;
   await verify();
   let remote=await store.read(row.pageId);
   if(remote.state.ownerId!==actor||remote.state.transfer||remote.state.archivedAt||remote.state.publicationJournal||
      remote.state.source?.checksum!==queued.state.source?.checksum)throw conflict();
   const {revision}=remote,hash=digest(remote.state),liveBase={revision,hash,storageHash:remote.storageHash};
   if(revision<queued.base.revision)throw Error('Confluence returned an older draft revision. SQLite retains the draft for retry.');
   if(covered(remote,hash,queued.flight)){
    update(row,current=>{
     if(!current||!samePoint(current.flight,queued.flight))return current;
     return {...current,clean:current.localRevision===queued.flight.localRevision,base:liveBase,flight:null};
    });
    continue;
   }
   if(alreadySaved(remote,hash,queued)){
    // The exact pending draft is already durable. Do not create a redundant version
    // or clear a new local edit that arrived while the verified read was in flight.
    update(row,current=>{
     if(!current||current.clean||!samePoint(current.base,queued.base)||!samePoint(current.flight,queued.flight))return current;
     return {...current,clean:current.localRevision===queued.localRevision,base:liveBase,flight:null};
    });
    continue;
   }
   if(!covered(remote,hash,queued.base))throw conflict();
   queued=update(row,current=>{
    if(!current||current.clean||!samePoint(current.base,queued.base)||!covered(remote,hash,current.base))return current;
    // A version-only Confluence change does not require a merge. Point the
    // next conditional write at the verified current revision, not the old one.
    if(current.flight&&revision===current.base.revision)return current;
    return {...current,base:liveBase,flight:{...point(revision+1,current.state),localRevision:current.localRevision,state:current.state}};
   });
   if(!queued||queued.clean||!queued.flight||!matches(remote,queued.base))continue;
   await verify();
   remote=await store.syncDraftState(row.pageId,remote.revision,remote.state,queued.flight.state,actor);
   if(!covered(remote,digest(remote.state),queued.flight)||!isDeepStrictEqual(remote.state,queued.flight.state))throw Error('Confluence has not confirmed the saved draft. SQLite retains it for retry.');
   update(row,current=>{
    if(!current||!samePoint(current.flight,queued.flight))return current;
    return {...current,clean:current.localRevision===queued.flight.localRevision,base:point(remote.revision,remote.state,remote.storageHash),flight:null};
   });
  }
 }
 async function compare(row){
  await verify();
  const remote=await store.read(row.pageId);
  await verify();
  const pending=get(row);
  if(!pending)return null;
  if(remote.state.ownerId!==actor||remote.state.transfer||remote.state.archivedAt||remote.state.publicationJournal||
     remote.state.id!==pending.state.id||remote.state.projectId!==pending.state.projectId||
     remote.state.source?.checksum!==pending.state.source?.checksum)
   throw Error('The shared draft is no longer eligible for comparison. Your saved local draft was kept.');
  const fields=[
   ['Grill questions and answers',s=>s.grill],
   ['Discovery answers',s=>s.answers],
   ['Business decisions',s=>s.decisionDraft],
   ['Requirements review',s=>s.review],
   ['Generated requirements',s=>s.requirements],
   ['Jira preview edits',s=>s.jiraPreviewEdits],
   ['Jira plan status',s=>s.jiraPlan?.binding?{prepared:true}:null]
  ];
  const display=value=>{
   const content=JSON.stringify(value,null,2);
   return content.length>12000?content.slice(0,12000)+'\n[Preview shortened]':content;
  };
  const changes=fields.flatMap(([label,select])=>{
   const saved=select(pending.state)??null,shared=select(remote.state)??null;
   return digest(saved)===digest(shared)?[]:[label+'\n\nSaved on this device:\n'+display(saved)+'\n\nConfluence version '+remote.revision+':\n'+display(shared)];
  });
  const note='Both drafts are unchanged. Jira has not been published by this action. Review the differences before retrying; do not restart or delete the BR.';
  return [note,...(changes.length?changes:['No visible BA content differs. The Confluence page or workflow record changed outside these sections. ATGV did not overwrite it.'])].join('\n\n');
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
 return {get,view,stage,compare,flush,flushApproved};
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
