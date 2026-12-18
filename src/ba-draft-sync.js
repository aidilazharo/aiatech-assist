'use strict';
const {createHash,randomUUID}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const sqlite=require('./ba-local-sqlite');
const {assertWritable,assertDraftSyncCompatible,assertRequirementRecovery,repairApprovedRequirements,validateDraft,body}=require('./ba-independent-cycle-store');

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
const alreadySaved=(_row,hash,pending)=>hash===digest(pending.state);
const pendingKey='draft-confluence-outbox-v1';
const conflict=()=>Object.assign(Error('Confluence changed since this draft was opened. Local edits are retained; nothing was overwritten.'),{code:'ATGV_BR_SYNC_CONFLICT'});
const approvalChanged=reason=>Object.assign(Error('The saved draft changed. Review the latest Jira work items and approve again.'),reason?{publicationReason:reason}:{});
// Ignore only audit metadata. Answers, source, requirements, edits and
// additional draft material must still match the snapshot the user saw.
function publicationDraftContent(state,{ignoreApproval=false}={}){
 const {updatedAt,history,...content}=state;
 if(ignoreApproval){delete content.jiraPlanApproval;delete content.publicationIntent;}
 return digest(content);
}
const point=(revision,state,storageHash)=>({revision,hash:digest(state),storageHash});
function create({root,scope,actor,store,verify}){
 const active=new Map();
 const namespace=row=>[...scope(row),row.pageId];
 const entry=row=>sqlite.get(root,namespace(row),pendingKey);
 const get=row=>{const value=entry(row);return value?.clean?null:value;};
 const update=(row,fn)=>sqlite.updateCheckpoint(root,namespace(row),pendingKey,fn);
 const compatibleIdentity=(remote,pending)=>!remote.decisionRecovery&&!remote.identityRecovery&&remote.state.ownerId===actor&&pending.state.ownerId===actor&&
  !remote.state.transfer&&!remote.state.archivedAt&&!remote.state.publicationJournal&&
  remote.state.id===pending.state.id&&remote.state.projectId===pending.state.projectId&&
  remote.state.source?.checksum===pending.state.source?.checksum;
 const withoutRequirementContent=(state,options)=>publicationDraftContent({...state,requirements:state.requirements.map(({id})=>({id}))},options);
 const withoutDecisionBinding=state=>{
  if(!state.decisionDraft)return state;
  const {binding,...metadata}=state.decisionDraft;
  return {...state,decisionDraft:metadata};
 };
 const approvedRepairPossible=(remote,pending)=>{
  if(!remote.identityRecovery||!pending||pending.clean||
     remote.state.publicationJournal||!remote.state.jiraPlanApproval||
     remote.revision<pending.base.revision||
     withoutRequirementContent(remote.decisionRecovery?withoutDecisionBinding(remote.state):remote.state,{ignoreApproval:true})!==
     withoutRequirementContent(remote.decisionRecovery?withoutDecisionBinding(pending.state):pending.state,{ignoreApproval:true}))
   return false;
  try{repairApprovedRequirements(remote.state,pending.state,actor);return true;}catch{return false;}
 };
 // Prefer a verified, newer SQLite draft over a stale shared draft with the
 // same immutable identity. Never override newer/equal unanchored shared
 // data, changed lifecycle fields, or prior publication evidence.
 function recoveryBlocker(remote,pending){
  if(!remote.decisionRecovery&&!remote.identityRecovery)return 'not-needed';
  if(!pending||pending.clean)return 'no-pending-local-draft';
  if(remote.state.publicationJournal)return 'publication-journal-exists';
  if(remote.state.jiraPlanApproval||remote.state.publicationIntent)
   return approvedRepairPossible(remote,pending)?'':'approved-plan-does-not-match-local-history';
  if(remote.revision<pending.base.revision)return 'shared-revision-is-older';
  const {decisionRecovery,identityRecovery,...envelope}=remote;
  if(!compatibleIdentity(envelope,pending))return 'owner-source-or-lifecycle-changed';
  try{
   if(identityRecovery)assertRequirementRecovery(remote.state,pending.state,actor);
   else assertDraftSyncCompatible(remote.state,pending.state,actor);
  }catch(error){return error.historyReason||'local-draft-not-compatible';}
  const hash=digest(remote.state);
  // A shared audit update can make a damaged record look newer. If the
  // immutable ledger, ordered IDs and every other authored field match, the
  // validated SQLite rows are the exact content proved by the shared hashes.
  if(identityRecovery&&!decisionRecovery&&withoutRequirementContent(remote.state)===withoutRequirementContent(pending.state))return '';
  if(!covered(remote,hash,pending.base)&&!covered(remote,hash,pending.flight)&&latestChoice(envelope,pending)!=='local')
   return 'local-draft-not-newer-or-anchored';
  return '';
 }
 const recoverableBase=(remote,pending)=>!recoveryBlocker(remote,pending);
 function latestChoice(remote,pending){
  if(!compatibleIdentity(remote,pending))return null;
  const localTime=Date.parse(pending.state.updatedAt),sharedTime=Date.parse(remote.state.updatedAt);
  if(!Number.isFinite(localTime)||!Number.isFinite(sharedTime))return null;
  // Equal timestamps cannot establish a newer local draft. Keep the already
  // durable shared version rather than overwriting it.
  if(sharedTime>=localTime)return 'shared';
  if(remote.state.jiraPlanApproval||remote.state.publicationIntent)return null;
  try{assertDraftSyncCompatible(remote.state,pending.state,actor);}catch{return null;}
  return 'local';
 }
 function recordLatest(row,remote,reviewed,chosen){
  const base=point(remote.revision,remote.state,remote.storageHash);
  const result=update(row,current=>{
   if(!current||current.clean||current.localRevision!==reviewed.localRevision||
      !samePoint(current.base,reviewed.base)||!samePoint(current.flight,reviewed.flight))return current;
   const {previousConflict,...kept}=current;
   return {...kept,base,flight:null,clean:chosen==='shared',
    localRevision:chosen==='shared'?'local-'+randomUUID():current.localRevision,
    state:chosen==='local'?current.state:remote.state};
  });
  if(!result)throw Error('SQLite could not save the selected draft. Neither draft was changed.');
 }
 function divergent(remote,hash,pending){
  return remote.revision>=pending.base.revision&&!covered(remote,hash,pending.base)&&
   !covered(remote,hash,pending.flight)&&!alreadySaved(remote,hash,pending);
 }
 function adoptNewerShared(remote){
  const existing=entry(remote);
  if(existing?.previousConflict&&compatibleIdentity(remote,existing))update(remote,current=>{
   if(!current?.previousConflict||!compatibleIdentity(remote,current))return current;
   const {previousConflict,...kept}=current;
   return kept;
  });
  const pending=get(remote);
  if(!pending||active.has(remote.pageId)||!divergent(remote,digest(remote.state),pending))return;
  if(latestChoice(remote,pending)==='shared')recordLatest(remote,remote,pending,'shared');
 }
 function view(remote){
  const pending=entry(remote);
  if(!pending)return remote;
  // Never source remote ownership, lifecycle or publication authorization from SQLite.
  const recoverable=recoverableBase(remote,pending);
  if(!compatibleIdentity(remote,pending)&&!recoverable)return remote;
  if(pending.clean)return remote.revision<pending.base.revision?{...remote,state:pending.state,revision:pending.base.revision}:remote;
  const hash=digest(remote.state);
  return {...remote,decisionRecovery:recoverable?false:remote.decisionRecovery,identityRecovery:recoverable?false:remote.identityRecovery,state:pending.state,revision:pending.localRevision,syncPending:true,
   syncConflict:divergent(remote,hash,pending)&&!latestChoice(remote,pending)};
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
   if(!compatibleIdentity(remote,queued))throw conflict();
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
   if(!covered(remote,hash,queued.base)){
    const chosen=latestChoice(remote,queued);
    if(!chosen)throw conflict();
    recordLatest(row,remote,queued,chosen);
    continue;
   }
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
 // Do not drain the optional Confluence draft outbox before Jira. Compare
 // the exact displayed snapshot against SQLite and the shared lifecycle,
 // then save the selected draft and Jira approval in a single CAS.
 async function approveForPublication(row,binding){
  await verify();
  let remote=await store.read(row.pageId).catch(error=>{
   if(!['ATGV_STALE_DECISION_DRAFT','ATGV_REQUIREMENT_IDENTITY_MISMATCH'].includes(error?.code))throw error;
   return store.readForDraftRecovery(row.pageId);
  });
  const shown=publicationDraftContent(row.state);
  const identicalDraft=state=>publicationDraftContent(state)===shown;
  if(remote.state.ownerId!==actor||remote.state.transfer||remote.state.archivedAt||
     remote.state.id!==row.state.id||
     remote.state.projectId!==row.state.projectId||remote.state.source?.checksum!==row.state.source?.checksum||
     remote.state.jiraPlan?.binding!==binding&&remote.state.publicationJournal)throw approvalChanged('shared-lifecycle-or-identity');
  // An obsolete decision hash alone can be repaired even after Jira approval.
  // Require the exact preview from this click; do not regenerate or reapprove.
  if(remote.decisionRecovery&&!remote.identityRecovery&&binding&&row.state.jiraPlan?.binding===binding&&
     remote.state.jiraPlan?.binding===binding){
   await verify();
   remote=await store.recoverDecisionDraft(row.pageId,remote.revision,actor,{expectedBinding:binding});
   await verify();
  }
  const pending=get(row),blocker=recoveryBlocker(remote,pending),recoverable=!blocker;
  if(remote.identityRecovery&&!recoverable)throw Object.assign(Error('Requirement history cannot be verified against the saved draft. Your work was kept; no Jira items were sent.'),{publicationReason:'requirement-history-mismatch',publicationRecoveryReason:blocker});
  if(remote.decisionRecovery&&!recoverable)throw Object.assign(approvalChanged('stale-shared-decision'),{publicationRecoveryReason:blocker});
  if(approvedRepairPossible(remote,pending)){
   const assertSelection=()=>{
    const latest=get(row);
    if(!row.syncPending||!latest||!identicalDraft(latest.state))
     throw approvalChanged('sqlite-preview-changed-during-publish');
   };
   assertSelection();
   const saved=await store.repairApprovedRequirementHistory(remote,pending.state,binding,actor,assertSelection);
   markAccepted(saved,pending);
   if(get(row))throw approvalChanged('sqlite-preview-changed-during-publish');
   return saved;
  }
  if(!remote.decisionRecovery&&!remote.identityRecovery&&identicalDraft(remote.state)&&(!pending||identicalDraft(pending.state))){
   if(pending)markAccepted(remote,pending);
   if(get(row))throw approvalChanged('sqlite-preview-changed-during-publish');
   return remote;
  }
  // Reconcile a previous atomic approval whose response was lost. The
  // approval transition changes only approval, intent and its audit event.
  if(pending&&remote.state.jiraPlanApproval?.actor===actor&&remote.state.jiraPlanApproval.binding===binding&&
     !remote.state.publicationJournal&&identicalDraft(pending.state)&&
     publicationDraftContent(remote.state,{ignoreApproval:true})===publicationDraftContent(row.state,{ignoreApproval:true})){
   markAccepted(remote,pending);
   if(get(row))throw approvalChanged('sqlite-preview-changed-during-publish');
   return remote;
  }
  // A background save can advance the audit metadata without changing what
  // appears in the Jira preview. Compare the prepared binding, not timestamps.
  const samePlan=state=>{
   if(state.jiraPlan?.binding!==binding||!binding)return false;
   const plan=require('./ba-independent-jira-preview').prepare(state);
   return plan.assessment.eligible&&plan.binding===binding;
  };
  if(!pending&&!remote.decisionRecovery&&!remote.identityRecovery&&!remote.state.publicationJournal&&samePlan(remote.state)&&samePlan(row.state))
   return remote;
  if(!pending||!row.syncPending||!identicalDraft(pending.state))
   throw approvalChanged('sqlite-preview-changed');
  if(remote.revision<pending.base.revision||remote.state.jiraPlanApproval||remote.state.publicationIntent||
     (!compatibleIdentity(remote,pending)&&!recoverable))throw approvalChanged('shared-checkpoint-protected');
  if(!recoverable&&divergent(remote,digest(remote.state),pending)&&latestChoice(remote,pending)!=='local')
   throw approvalChanged('latest-shared-preview-changed');
  const assertSelection=()=>{
   const latest=get(row);
   if(!latest||!identicalDraft(latest.state))throw approvalChanged('sqlite-preview-changed-during-publish');
  };
  const saved=await store.commitJiraApproval(remote,pending.state,binding,actor,assertSelection);
  markAccepted(saved,pending);
  if(get(row))throw approvalChanged('sqlite-preview-changed-during-publish');
  return saved;
 }
 function markAccepted(saved,pending){
  update(saved,current=>{
   if(!current||current.clean||publicationDraftContent(current.state)!==publicationDraftContent(pending.state))return current;
   const {previousConflict,...kept}=current;
   return {...kept,base:point(saved.revision,saved.state,saved.storageHash),flight:null,clean:true,state:saved.state};
  });
 }
 const canRecover=row=>recoverableBase(row,get(row));
 return {get,view,stage,adoptNewerShared,flush,flushApproved,approveForPublication,canRecover};
}
module.exports={create,digest};
