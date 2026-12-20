'use strict';
const {createHash,randomUUID}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const sqlite=require('./ba-local-sqlite');
const {assertWritable,assertDraftSyncCompatible,assertRequirementRecovery,repairApprovedRequirements,repairApprovedAnswers,validateDraft,body}=require('./ba-independent-cycle-store');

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
// Only allowlisted field names and array positions leave the comparison;
// answer text, custom field keys, title text, and credentials never do.
const safeFields=new Set('schema projectId id ownerId createdBy title source checksum attachment name sourceHistory requirements requirementIdentities objective scope acceptanceCriteria features function feature description summary definitionOfDone stories tasks answers businessRules questions entities actors review text confirmed grill completed decisionDraft binding jiraPlan jiraPlanApproval publicationIntent publicationJournal jiraPreviewEdits path visibility transfer archivedAt fingerprint items marker parent kind roleId roleLabel itemCount preparedBy automaticGeneralization jiraRoleCoverageVersion mappingCheckpoint'.split(' ').concat(require('./ba-discovery').QUESTIONS.map(([key])=>key)));
function differencePaths(a,b){
 const paths=new Set();
 function walk(x,y,path,depth){
  if(paths.size>=40||isDeepStrictEqual(x,y))return;
  if(depth<6&&x&&y&&typeof x==='object'&&typeof y==='object'&&Array.isArray(x)===Array.isArray(y)){
   for(const key of new Set([...Object.keys(x),...Object.keys(y)])){
    const label=Array.isArray(x)&&/^\d+$/.test(key)?'['+key+']':(path?'.':'')+(safeFields.has(key)?key:'<field>');
    if(!Object.hasOwn(x,key)||!Object.hasOwn(y,key))paths.add(path+label);
    else walk(x[key],y[key],path+label,depth+1);
    if(paths.size>=40)break;
   }
  }else paths.add(path||'<draft>');
 }
 walk(a,b,'',0);
 return [...paths];
}
function draftContent(state,{ignoreApproval=false,ignoreJournal=false,ignoreDecisionBinding=false,ignorePreparationCheckpoint=false}={}){
 if(!state)return null;
 const {updatedAt,history,...content}=state;
 if(content.jiraPlan){const {at,...plan}=content.jiraPlan;content.jiraPlan=plan;}
 if(ignoreApproval){delete content.jiraPlanApproval;delete content.publicationIntent;}
 if(ignoreJournal)delete content.publicationJournal;
 if(ignorePreparationCheckpoint)delete content.mappingCheckpoint;
 if(ignoreDecisionBinding&&content.decisionDraft){
  const {binding,...decision}=content.decisionDraft;
  content.decisionDraft=decision;
 }
 return content;
}
function publicationDraftContent(state,options){return digest(draftContent(state,options));}
function identicalDraft(a,b){return !!a&&!!b&&publicationDraftContent(a)===publicationDraftContent(b);}
function samePlan(state,binding){
 if(!binding||state?.jiraPlan?.binding!==binding)return false;
 try{
  const plan=require('./ba-independent-jira-preview').prepare(state);
  return plan.assessment.eligible&&plan.binding===binding&&plan.items.length===state.jiraPlan.itemCount;
 }catch{return false;}
}
function sameBusiness(a,b,binding){
 if(!samePlan(a,binding)||!samePlan(b,binding))return false;
 const business={ignoreApproval:true,ignoreJournal:true,ignoreDecisionBinding:true,ignorePreparationCheckpoint:true};
 return publicationDraftContent(a,business)===publicationDraftContent(b,business);
}
const approvalLocks=new Set(); // Scoped to one SQLite workspace, verified actor, project, and page.
const safeBinding=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value)?value:null;
const safeRevision=value=>Number.isSafeInteger(value)?value:typeof value==='string'&&/^local-[a-f0-9-]{36}$/.test(value)?value:null;
function approvalChanged(reason,message,row,pending,remote,binding,publicationReason=reason){
 const code='ATGV_JIRA_APPROVAL_'+reason.toUpperCase().replaceAll('-','_');
 const state=row?.state,local=pending?.state,shared=remote?.state?.ownerId===state?.ownerId&&
  remote?.state?.projectId===state?.projectId&&remote?.state?.id===state?.id?remote?.state:null;
 // Paths report business changes rather than changes to approval timestamps
 // or the progress journal. Raw semantic hashes, not values, are exported.
 const business={ignoreApproval:true,ignoreJournal:true};
 const changes=other=>other?differencePaths(draftContent(state,business),draftContent(other,business)):[];
 return Object.assign(Error(message+' ['+code+']'),{code,publicationReason,publicationDiagnostics:{
  code,displayedRevision:safeRevision(row?.revision),localRevision:safeRevision(pending?.localRevision),
  sharedRevision:safeRevision(remote?.revision),baseRevision:safeRevision(pending?.base?.revision),syncPending:row?.syncPending===true,
  displayedDigest:state?publicationDraftContent(state):null,localDigest:local?publicationDraftContent(local):null,
  sharedDigest:shared?publicationDraftContent(shared):null,baseDigest:safeBinding(pending?.base?.hash),
  requestedBinding:safeBinding(binding),displayedBinding:safeBinding(state?.jiraPlan?.binding),
  localBinding:safeBinding(local?.jiraPlan?.binding),sharedBinding:safeBinding(shared?.jiraPlan?.binding),
  approvalBinding:safeBinding(shared?.jiraPlanApproval?.binding),intentBinding:safeBinding(shared?.publicationIntent?.binding),
  journalBinding:safeBinding(shared?.publicationJournal?.binding),decisionRecovery:remote?.decisionRecovery===true,identityRecovery:remote?.identityRecovery===true,
  localChangedFields:changes(local),sharedChangedFields:changes(shared)
 }});
}
const point=(revision,state,storageHash)=>({revision,hash:digest(state),storageHash});
function create({root,scope,actor,store,verify}){
 const active=new Map();
 const namespace=row=>[...scope(row),row.pageId];
 const lockKey=row=>JSON.stringify([root,actor,...namespace(row)]);
 const publishing=row=>approvalLocks.has(lockKey(row));
 const entry=row=>sqlite.get(root,namespace(row),pendingKey);
 const get=row=>{const value=entry(row);return value?.clean?null:value;};
 const update=(row,fn)=>sqlite.updateCheckpoint(root,namespace(row),pendingKey,fn);
 const compatibleIdentity=(remote,pending)=>!remote.decisionRecovery&&!remote.identityRecovery&&remote.state.ownerId===actor&&pending.state.ownerId===actor&&
  !remote.state.transfer&&!remote.state.archivedAt&&!remote.state.publicationJournal&&
  remote.state.id===pending.state.id&&remote.state.projectId===pending.state.projectId&&
  remote.state.source?.checksum===pending.state.source?.checksum;
 const approvedAnswerRepair=(remote,pending,binding=remote.state.jiraPlanApproval?.binding)=>{
  if(!remote.decisionRecovery||remote.identityRecovery||!pending||pending.clean||remote.revision<pending.base.revision)return null;
  try{
   const repaired=repairApprovedAnswers(remote.state,pending.state,binding,actor);
   return sameBusiness(repaired,pending.state,binding)?repaired:null;
  }catch{return null;}
 };
 const withoutRequirementContent=(state,options)=>publicationDraftContent({...state,requirements:state.requirements.map(({id})=>({id}))},options);
 const withoutDecisionBinding=state=>{
  if(!state.decisionDraft)return state;
  const {binding,...metadata}=state.decisionDraft;
  return {...state,decisionDraft:metadata};
 };
 const approvedRepairPossible=(remote,pending)=>{
  const combined=remote.decisionRecovery&&remote.identityRecovery&&!remote.state.publicationIntent;
  const compareRemote=combined?{...remote.state,answers:pending?.state?.answers}:remote.state;
  if(!remote.identityRecovery||!pending||pending.clean||
     remote.state.publicationJournal||!remote.state.jiraPlanApproval||
     remote.revision<pending.base.revision||
     withoutRequirementContent(remote.decisionRecovery?withoutDecisionBinding(compareRemote):compareRemote,{ignoreApproval:true})!==
     withoutRequirementContent(remote.decisionRecovery?withoutDecisionBinding(pending.state):pending.state,{ignoreApproval:true}))
   return false;
  try{
   const repaired=repairApprovedRequirements(remote.state,pending.state,actor);
   return sameBusiness(repaired,pending.state,remote.state.jiraPlanApproval.binding);
  }catch{return false;}
 };
 // Prefer a verified, newer SQLite draft over a stale shared draft with the
 // same immutable identity. Never override newer/equal unanchored shared
 // data, changed lifecycle fields, or prior publication evidence.
 function recoveryBlocker(remote,pending){
  if(!remote.decisionRecovery&&!remote.identityRecovery)return 'not-needed';
  if(!pending||pending.clean)return 'no-pending-local-draft';
  if(remote.state.publicationJournal)return 'publication-journal-exists';
  if(remote.state.jiraPlanApproval||remote.state.publicationIntent)
   return approvedRepairPossible(remote,pending)||approvedAnswerRepair(remote,pending)?'':'approved-plan-does-not-match-local-history';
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
  if(!compatibleIdentity(remote,pending)||remote.state.jiraPlanApproval||remote.state.publicationIntent)return null;
  const localTime=Date.parse(pending.state.updatedAt),sharedTime=Date.parse(remote.state.updatedAt);
  if(!Number.isFinite(localTime)||!Number.isFinite(sharedTime))return null;
  // Equal timestamps cannot establish a newer local draft. Keep the already
  // durable shared version rather than overwriting it.
  if(sharedTime>=localTime)return 'shared';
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
  if(publishing(remote))return;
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
  const approvedMatch=!!remote.state.jiraPlanApproval&&(sameBusiness(remote.state,pending.state,remote.state.jiraPlanApproval.binding)||!!approvedAnswerRepair(remote,pending));
  return {...remote,decisionRecovery:recoverable?false:remote.decisionRecovery,identityRecovery:recoverable?false:remote.identityRecovery,state:pending.state,revision:pending.localRevision,syncPending:true,
   syncConflict:!approvedMatch&&divergent(remote,hash,pending)&&!latestChoice(remote,pending)};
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
   if(publishing(row))return;
   let queued=get(row);
   if(!queued)return;
   await verify();
   let remote=await store.read(row.pageId);
   if(publishing(row))return;
   if(remote.state.jiraPlanApproval&&sameBusiness(remote.state,queued.state,remote.state.jiraPlanApproval.binding))return;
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
   if(publishing(row))return;
   remote=await store.syncDraftState(row.pageId,remote.revision,remote.state,queued.flight.state,actor,()=>!publishing(row));
   if(!remote)return;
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
  // Legacy entry point; no production Jira caller uses the optional outbox.
  const before=get(row);
  if(before){
   if(!row.syncPending||!identicalDraft(before.state,row.state))
    throw approvalChanged('flush-selection-changed','The local draft no longer matches the displayed draft. Review the latest preview.',row,before);
   try{await flush(row);}
   catch(error){
    if(error?.code==='ATGV_BR_SYNC_CONFLICT')throw error;
    throw Error('Confluence could not verify the saved draft. Your local edits are safe. No Jira items were published by this attempt.');
   }
  }
  if(row.syncPending){
   await verify();
   const remote=await store.read(row.pageId),latest=get(row);
   if(latest)throw approvalChanged('flush-new-local-edits','A newer local edit is waiting to sync. Review the latest preview.',row,latest,remote);
   if(!identicalDraft(remote.state,row.state))
    throw approvalChanged('flush-shared-content-changed','The verified shared draft differs from the displayed draft. Review the latest preview.',row,null,remote);
   return remote;
  }
 }
 async function approveForPublication(row,binding,destination){
  const lock=lockKey(row);
  if(approvalLocks.has(lock))
   throw approvalChanged('already-approving','This BR is already being verified for publication. Wait for that attempt to finish.',row,get(row),null,binding);
  approvalLocks.add(lock);
  const trace={};
  try{return await approveSelected(row,binding,destination,trace);}
  catch(error){
   if(error&&typeof error==='object'&&!error.publicationDiagnostics){
    error.publicationDiagnostics=approvalChanged('approval-check-interrupted','Approval verification did not complete.',row,get(row),trace.remote,binding).publicationDiagnostics;
    if(error.repairReadback){
     const {expectedRevision,actualRevision,identityRecovery,decisionRecovery,contentMatches}=error.repairReadback;
     Object.assign(error.publicationDiagnostics,{
      repairExpectedRevision:safeRevision(expectedRevision),repairActualRevision:safeRevision(actualRevision),
      repairIdentityRecovery:identityRecovery===true,repairDecisionRecovery:decisionRecovery===true,repairContentMatches:contentMatches===true
     });
    }
   }
   throw error;
  }
  finally{approvalLocks.delete(lock);}
 }
 async function approveSelected(row,binding,destination,trace){
  await verify();
  let remote=await store.read(row.pageId).catch(error=>{
   if(!['ATGV_STALE_DECISION_DRAFT','ATGV_REQUIREMENT_IDENTITY_MISMATCH'].includes(error?.code))throw error;
   return store.readForDraftRecovery(row.pageId);
  });
  trace.remote=remote;
  const selected=state=>identicalDraft(state,row.state)||sameBusiness(state,row.state,binding);
  const originalRevision=remote.revision,originalStaleDecision=remote.decisionRecovery===true;
  const fail=(code,message,reason,pending=get(row))=>{
   const error=approvalChanged(code,message,row,pending,remote,binding,reason);
   error.publicationDiagnostics.initialSharedRevision=safeRevision(originalRevision);
   error.publicationDiagnostics.initialDecisionRecovery=originalStaleDecision;
   return error;
  };
  if(remote.state.ownerId!==actor||row.state.ownerId!==actor||remote.state.transfer||remote.state.archivedAt||
     remote.state.id!==row.state.id||remote.state.projectId!==row.state.projectId||
     remote.state.source?.checksum!==row.state.source?.checksum)
   throw fail('shared-lifecycle-or-identity','The shared BR ownership, source, or lifecycle changed. Reopen your BR.');
  if(!samePlan(row.state,binding))
   throw fail('displayed-binding-changed','The displayed preview cannot be reconstructed from this approval. Review the latest preview.');
  if(remote.state.publicationJournal&&remote.state.jiraPlan?.binding!==binding)
   throw fail('journal-plan-mismatch','An existing Jira journal belongs to a different plan. Verify that journal before retrying.');
  if(remote.decisionRecovery&&!remote.identityRecovery&&binding&&row.state.jiraPlan?.binding===binding&&remote.state.jiraPlan?.binding===binding){
   await verify();
   trace.remote=remote=await store.recoverDecisionDraft(row.pageId,remote.revision,actor,{expectedBinding:binding});
   await verify();
  }
  const pending=get(row);
  // Approval may have landed even when the response/read altered the shared
  // discovery text. The immutable shared approval, not timestamps or the
  // local draft alone, must prove every restored answer.
  const repaired=approvedAnswerRepair(remote,pending,binding);
  if(repaired&&selected(pending.state)&&sameBusiness(repaired,row.state,binding)){
   const assertSelection=()=>{
    const latest=get(row);
    if(!latest||!selected(latest.state)||!sameBusiness(repaired,latest.state,binding))
     throw fail('answer-repair-selection-changed','A newer local edit arrived before the approved answers could be restored.',undefined,latest);
   };
   assertSelection();
   trace.remote=remote=await store.repairApprovedDiscoveryAnswers(remote,pending.state,binding,actor,assertSelection);
   if(!markAccepted(remote,pending,binding))
    throw fail('answer-repair-newer-edit','Approved answers were restored, but a newer local edit was retained. Review the latest preview.');
   return remote;
  }
  const blocker=repaired?'approved-preview-does-not-match-local-answers':recoveryBlocker(remote,pending),recoverable=!blocker;
  if(remote.identityRecovery&&!recoverable)
   throw Object.assign(fail('requirement-history-mismatch','Requirement history cannot be verified against the saved draft. Your work was kept; no Jira items were sent.'),{publicationRecoveryReason:blocker});
  if(remote.decisionRecovery&&!recoverable)
   throw Object.assign(fail('stale-shared-decision','The shared decision checkpoint could not be verified against this preview. The draft was kept. Review the latest verified preview.'),{publicationRecoveryReason:blocker});
  const verifyDestination=state=>{
   const intent=state.publicationIntent;
   if(!intent)return;
   if(!destination||intent.projectId!==String(destination.projectId)||intent.projectKey!==destination.projectKey)
    throw fail('saved-jira-destination-mismatch','Saved Jira publication evidence targets a different or unverified project. Confirm the configured Jira project.');
  };
  const stillSelected=(code,message)=>{
   const latest=get(row);
   if(!latest||!selected(latest.state))throw fail(code,message,undefined,latest);
  };
  if(approvedRepairPossible(remote,pending)){
   verifyDestination(remote.state);
   const assertSelection=()=>stillSelected('history-repair-selection-changed','A newer local edit arrived before requirement history repair. Review the latest preview.');
   assertSelection();
   const saved=await store.repairApprovedRequirementHistory(remote,pending.state,binding,actor,assertSelection);
   trace.remote=remote=saved;
   if(!markAccepted(saved,pending,binding))
    throw fail('history-repair-newer-edit','Requirement history was recovered, but a newer local edit was retained. Review the latest preview.');
   return saved;
  }
  if(!remote.decisionRecovery&&!remote.identityRecovery){
   if(remote.state.jiraPlanApproval||remote.state.publicationIntent||remote.state.publicationJournal){
    verifyDestination(remote.state);
    if(!samePlan(remote.state,binding)||remote.state.jiraPlanApproval?.actor!==actor||
       remote.state.jiraPlanApproval?.binding!==binding||!sameBusiness(remote.state,row.state,binding))
     throw fail('saved-approval-content-mismatch','The approved Jira payload or its business inputs differ from this preview. Review the latest preview; the original approval was kept.');
    // Strict store.read() validated the ledger and the intent/journal binding.
    if(pending&&(!selected(pending.state)||!sameBusiness(remote.state,pending.state,binding)))
     throw fail('saved-approval-newer-local-edit','A newer local edit differs from the saved Jira approval. Review the latest preview.');
    if(pending&&!markAccepted(remote,pending,binding))
     throw fail('saved-approval-checkpoint-moved','A local edit arrived while recovering the saved approval. Review the latest preview.');
    return remote;
   }
   if((identicalDraft(remote.state,row.state)||sameBusiness(remote.state,row.state,binding))&&(!pending||selected(pending.state))){
    if(pending&&!markAccepted(remote,pending,binding))
     throw fail('shared-match-checkpoint-moved','A newer local edit arrived while verifying the shared draft. Review the latest preview.');
    return remote;
   }
  }
  if(!pending)
   throw fail('no-matching-sqlite-checkpoint',originalRevision!==remote.revision?
    'The decision was recovered, but the shared business content differs from the displayed preview. Review the latest preview.':
    'There is no matching local checkpoint and the shared draft differs from the preview. Review the latest preview.','sqlite-preview-changed');
  if(!selected(pending.state))
   throw fail('sqlite-preview-changed','The local checkpoint contains different business content. Review the latest preview.');
  if(remote.revision<pending.base.revision)
   throw fail('shared-revision-older-than-base','Confluence returned an older revision than the local checkpoint. Retry after the shared revision is visible.','shared-checkpoint-protected');
  if(!recoverable&&divergent(remote,digest(remote.state),pending)&&latestChoice(remote,pending)!=='local')
   throw fail('latest-shared-preview-changed','A newer shared draft has different content. Review the latest preview.');
  const assertSelection=()=>stillSelected('approval-selection-changed','A newer local edit arrived before approval was saved. Review the latest preview.');
  const saved=await store.commitJiraApproval(remote,pending.state,binding,actor,assertSelection);
  trace.remote=remote=saved;
  if(!markAccepted(saved,pending,binding))
   throw fail('approval-saved-newer-edit','Approval was saved for the reviewed content, but a newer local edit was retained. Review the latest preview.');
  return saved;
 }
 function markAccepted(saved,pending,binding){
  const result=update(saved,current=>{
   if(!current||current.clean)return current;
   if(!identicalDraft(current.state,pending.state)&&!sameBusiness(current.state,pending.state,binding))return current;
   const {previousConflict,...kept}=current;
   return {...kept,base:point(saved.revision,saved.state,saved.storageHash),flight:null,clean:true,state:saved.state};
  });
  return !!result?.clean&&(identicalDraft(result.state,saved.state)||sameBusiness(result.state,saved.state,binding));
 }
 const canRecover=row=>recoverableBase(row,get(row));
 return {get,view,stage,adoptNewerShared,flush,flushApproved,approveForPublication,canRecover};
}
module.exports={create,digest};

