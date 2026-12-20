'use strict';
const {encodeJsonBlock,readJsonBlock,replaceJsonBlock}=require('./confluence-json-record');
// Independent cycles use a revisioned record adapter (SQLite or historical
// Confluence). Never write the legacy project-wide BR register here.
const crypto=require('node:crypto');
const path=require('node:path');
const {isDeepStrictEqual}=require('node:util');
const {setTimeout:wait}=require('node:timers/promises');
const {verifyIdentity,verifyJiraIdentity}=require('./ba-independent-intake');
const {QUESTIONS,MAX_ANSWER_LENGTH,assess}=require('./ba-discovery');
const decisionResolution=require('./ba-discovery-decision-resolution');
const grill=require('./ba-independent-grill');
const {validateProposal}=require('./br-workflow');
const jiraPreview=require('./ba-independent-jira-preview');
const publicationIntent=require('./ba-independent-publication-intent');
const writeJournal=require('./ba-independent-write-journal');
const ID=/^BR-DRAFT-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const PROJECT=/^[a-z][a-z0-9-]{0,48}$/;
const PAGE=/^\d+$/;
const SHA=/^[a-f0-9]{64}$/;
const MAX_STATE=900000;
const digest=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const now=()=>new Date().toISOString();
const samePersistedState=(actual,expected)=>isDeepStrictEqual(actual,JSON.parse(JSON.stringify(expected)));
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const prefix=project=>'ATGV · BR Cycle · '+project+' · ';
const titleFor=(project,id)=>prefix(project)+id;
// The same Jira project/Confluence space must have one shared namespace,
// regardless of local project slug, Jira project name/key or user's machine.
function sharedProjectId(jiraSite,jiraProjectId,confluenceSite,spaceId){
 const origin=value=>{const u=new URL(value);if(u.protocol!=='https:'||u.username||u.password)throw Error('Invalid Atlassian site identity.');return u.origin.toLowerCase();};
 if(!PAGE.test(String(jiraProjectId))||!PAGE.test(String(spaceId)))throw Error('Verified numeric Jira project and Confluence space IDs required.');
 return 'shared-'+digest(JSON.stringify([origin(jiraSite),String(jiraProjectId),origin(confluenceSite),String(spaceId)])).slice(0,40);
}
function answersOf(input={}){
 if(!input||typeof input!=='object'||Array.isArray(input))throw Error('Invalid discovery answers.');
 return Object.fromEntries(QUESTIONS.map(([key])=>{
  const value=input[key]??'';
  if(typeof value!=='string'||value.length>MAX_ANSWER_LENGTH)throw Error('Invalid discovery answer: '+key);
  return [key,value.trim()];
 }));
}
function blank(projectId,ownerId,uuid=crypto.randomUUID){
 if(!PROJECT.test(projectId)||!ownerId)throw Error('Invalid project or owner.');
 const id='BR-DRAFT-'+uuid();
 if(!ID.test(id))throw Error('Invalid cycle ID.');
 return {schema:1,projectId,id,ownerId,createdBy:ownerId,createdAt:now(),updatedAt:now(),title:'New Business Requirements',source:null,sourceHistory:[],answers:answersOf(),review:null,requirements:[],transfer:null,history:[]};
}
function publicationComplete(s){return !!s.publicationJournal?.items?.length&&s.publicationJournal.items.every(i=>i.status==='confirmed');}
function status(s){
 if(s.archivedAt)return 'Archived draft';
 if(!s.source)return 'Upload';
 if(!assess(s.answers).canReview)return 'Discovery';
 if(!s.review)return 'AI Review';
 if(!s.review.confirmed)return 'Finalize AI draft review';
 if(!s.requirements.length)return 'Generate Requirements';
 if(publicationComplete(s))return 'Approved and Published';
 if(s.publicationJournal)return 'Jira publication journal · '+s.publicationJournal.items.filter(i=>i.status==='confirmed').length+'/'+s.publicationJournal.items.length+' verified';
 if(s.publicationIntent)return 'Jira preflight saved · publication pending';
 if(s.jiraPlanApproval)return 'Jira plan approved · publication pending';
 if(s.jiraPlan)return 'Review Jira preview';
 return 'Prepare Jira preview';
}
function progress(s){
 if(s.archivedAt)return 0;
 if(!s.source)return 0;
 if(!assess(s.answers).canReview)return 15+Math.round(25*assess(s.answers).filled/QUESTIONS.length);
 if(!s.review)return 40;
 if(!s.review.confirmed)return 50;
 if(!s.requirements.length)return 60;
 if(publicationComplete(s))return 100;
 if(s.publicationJournal)return 90+Math.floor(9*s.publicationJournal.items.filter(i=>i.status==='confirmed').length/s.publicationJournal.items.length);
 if(s.jiraPlanApproval)return 90;
 if(s.jiraPlan)return 85;
 return 75;
}
// Only genuinely empty owned drafts may be automatically removed from the active worklist.
function emptyDraft(s,actor){
 return s.ownerId===actor&&s.createdBy===actor&&!s.archivedAt&&!s.transfer&&!s.source&&!s.sourceHistory?.length&&
  !s.revisionOf&&!s.grill&&!s.mappingCheckpoint&&!s.decisionDraft&&
  !s.review&&!s.requirements?.length&&!s.requirementIdentities?.length&&
  !Object.values(s.answers||{}).some(value=>String(value||'').trim())&&
  !s.jiraPlan&&!s.jiraPlanApproval&&!s.publicationIntent&&!s.publicationJournal;
}
function staleDecision(s){return s.decisionDraft!==undefined&&(!s.source||!assess(s.answers).needsDecision||!decisionResolution.matchesBinding(s.answers,s.decisionDraft?.binding));}
function validate(s,projectId,id,{allowStaleDecision=false,allowIdentityMismatch=false}={}){
 if(!s||s.schema!==1||s.projectId!==projectId||s.id!==id||!PROJECT.test(projectId)||!ID.test(id)||
  typeof s.ownerId!=='string'||!s.ownerId||typeof s.createdBy!=='string'||!s.createdBy||
  typeof s.title!=='string'||s.title.length>220||!Array.isArray(s.requirements)||!Array.isArray(s.history))
  throw Error('Independent BR state is invalid or belongs to another project.');
 if(s.grill!==undefined)grill.validate(s.grill,s.source?.checksum);
 if(s.visibility!==undefined&&!['hide','show'].includes(s.visibility))throw Error('Invalid shared BR visibility.');
 if(s.revisionOf!==undefined)require('./ba-independent-reconciliation').revisionLink(s);
 answersOf(s.answers);
 if(s.mappingCheckpoint!==undefined){const cp=s.mappingCheckpoint;if(!s.source||cp.sourceChecksum!==s.source.checksum||!Number.isSafeInteger(cp.total)||cp.total<1||cp.total>500||!Array.isArray(cp.parts)||cp.parts.length>cp.total||cp.parts.some(part=>!SHA.test(part.sectionHash)||Object.values(answersOf(part.answers)).some(value=>value.length>5000)))throw Error('Invalid source mapping checkpoint.');}
 if(s.automaticGeneralization!==undefined&&s.automaticGeneralization!==true)throw Error('Invalid automatic generalization mode.');
 if(s.jiraRoleCoverageVersion!==undefined&&![2,3,jiraPreview.BA_SCOPE_VERSION].includes(s.jiraRoleCoverageVersion))throw Error('Invalid Jira role coverage version.');
 const stale=staleDecision(s);
 if(stale&&!allowStaleDecision){const error=Error('Stale generalized decision draft.');error.code='ATGV_STALE_DECISION_DRAFT';throw error;}
 if(s.source&&(!SHA.test(s.source.checksum)||!/^source-[a-f0-9]{64}\.[a-z0-9]{1,16}$/.test(s.source.attachment)||
  !s.source.attachment.startsWith('source-'+s.source.checksum+'.')||typeof s.source.name!=='string'))throw Error('Invalid source identity.');
 if(s.sourceHistory!==undefined&&(!Array.isArray(s.sourceHistory)||s.sourceHistory.length>50||s.sourceHistory.some(x=>!x||!SHA.test(x.checksum)||!/^source-[a-f0-9]{64}\.(pdf|docx|xlsx)$/.test(x.attachment)||!x.attachment.startsWith('source-'+x.checksum+'.')||typeof x.name!=='string')))throw Error('Invalid prior source identity.');
 if(s.transfer&&(s.transfer.from!==s.ownerId||typeof s.transfer.to!=='string'||!s.transfer.to||s.transfer.to===s.ownerId))throw Error('Invalid transfer state.');
 if(s.review&&(typeof s.review.text!=='string'||!s.review.text.trim()||s.review.text.length>60000||typeof s.review.confirmed!=='boolean'))throw Error('Invalid review.');
 if(s.requirements.length){
  if(!s.review?.confirmed||(!decisionResolution.canDraft(s)&&!(allowStaleDecision&&stale)))throw Error('Generated requirements are not bound to confirmed discovery.');
  validateProposal(s.requirements);
  const ids=s.requirements.map(r=>r.id);
  if(new Set(ids).size!==ids.length||ids.some(id=>!Number.isSafeInteger(requirementNumber(s,id))))throw Error('Invalid cycle-scoped requirement identity.');
 }
 const recovery=s.identityMismatchArchive;
 if(recovery!==undefined&&(!s.archivedAt||s.archivedBy!==s.ownerId||recovery?.reason!=='requirement-history-mismatch'||recovery.actor!==s.archivedBy||recovery.at!==s.archivedAt||s.publishedDeletion))throw Error('Invalid identity mismatch archive audit.');
 let identityMismatch=false;
 if(s.requirementIdentities!==undefined){
  const ledger=s.requirementIdentities;
  if(!Array.isArray(ledger)||ledger.length>2000||new Set(ledger.map(x=>x?.id)).size!==ledger.length||ledger.some(x=>!x||!SHA.test(x.hash)||!Number.isSafeInteger(requirementNumber(s,x.id))))throw Error('Invalid requirement identity history.');
  const index=new Map(ledger.map(x=>[x.id,x.hash]));
  identityMismatch=s.requirements.some(r=>!matchesRequirementHash(r,index.get(r.id)));
  if(!recovery&&!allowIdentityMismatch&&identityMismatch){const error=Error('Current requirement identity does not match the history.');error.code='ATGV_REQUIREMENT_IDENTITY_MISMATCH';throw error;}
 }
 if(recovery&&!identityMismatch)throw Error('Identity mismatch archive requires retained mismatched history.');
 // Completed publication evidence is historical. Keep the original publisher's
 // immutable binding even when the current document owner changes.
 const publicationOwner=publicationComplete(s)?s.publicationJournal.actor:s.ownerId;
 if(s.transfer?.acceptedAt!==undefined&&(!publicationComplete(s)||typeof s.transfer.acceptedAt!=='string'||!Number.isFinite(Date.parse(s.transfer.acceptedAt))))throw Error('Invalid accepted transfer state.');
 if(s.jiraPlan!==undefined&&(!s.requirements.length||!SHA.test(s.jiraPlan?.binding)||!Number.isSafeInteger(s.jiraPlan.itemCount)||s.jiraPlan.itemCount<1||typeof s.jiraPlan.preparedBy!=='string'||s.jiraPlan.preparedBy!==publicationOwner||typeof s.jiraPlan.at!=='string'||(s.jiraPlan.grillHandoffScope!==undefined&&s.jiraPlan.grillHandoffScope!=='ba-only')))throw Error('Invalid independent Jira preview record.');
 if(s.jiraPreviewEdits!==undefined){
  if(!s.requirements.length)throw Error('Jira work item edits require generated requirements.');
  jiraPreview.normalizeEdits(s.jiraPreviewEdits);
 }
 if(s.jiraPlanApproval!==undefined&&(!s.jiraPlan||s.jiraPlanApproval?.binding!==s.jiraPlan.binding||s.jiraPlanApproval.actor!==publicationOwner||typeof s.jiraPlanApproval.at!=='string'||s.jiraPlanApproval.warningsAccepted!==true))throw Error('Invalid independent Jira plan approval.');
 if(s.publicationIntent!==undefined){
  const intentState=publicationComplete(s)?{...s,ownerId:publicationOwner,transfer:null}:s;
  // A preflight by itself has never written to Jira. An obsolete approval
  // must not make a draft unreadable or prevent local archive. The exact live
  // plan is still required explicitly before starting a publication journal.
  // A recovery archive retains the original journal, not a replacement plan.
  // Verify its saved evidence and journal below without rebuilding approval
  // from the damaged requirement. The archived record cannot publish or restore.
  if(!s.publicationJournal||identityMismatch&&(allowIdentityMismatch||recovery))publicationIntent.validateEnvelope(intentState,s.publicationIntent);
  else publicationIntent.validate(intentState,s.publicationIntent);
 }
 if(s.publicationJournal!==undefined)writeJournal.validate(s.publicationIntent,s.publicationJournal);
 if(s.publishedDeletion!==undefined&&(!s.archivedAt||!s.publicationJournal||s.publishedDeletion.fingerprint!==s.publicationJournal.fingerprint||s.publishedDeletion.actor!==s.archivedBy||s.publishedDeletion.at!==s.archivedAt))throw Error('Invalid published BR deletion audit.');
 const unavailable=s.jiraUnavailableArchive;
 if(unavailable!==undefined&&(!s.archivedAt||!publicationComplete(s)||s.publishedDeletion||recovery||
  unavailable?.fingerprint!==s.publicationJournal.fingerprint||unavailable.actor!==s.ownerId||
  unavailable.actor!==s.archivedBy||unavailable.at!==s.archivedAt))throw Error('Invalid Jira unavailable archive audit.');
 if(s.archivedAt!==undefined&&(typeof s.archivedAt!=='string'||!s.archivedAt||typeof s.archivedBy!=='string'||!s.archivedBy||s.transfer))throw Error('Invalid archived draft state.');
 if(s.migratedFrom!==undefined&&(!PROJECT.test(s.migratedFrom)||s.migratedFrom===projectId))throw Error('Invalid migration source scope.');
 return s;
}
function validateDraft(state){return validate(state,state.projectId,state.id);}
// Keep text that HTML editors may normalize or treat as entities inside
// JSON escapes. The record remains plain JSON and older pages still decode.
function storageJson(state){
 return JSON.stringify(state).replace(/ {2,}|[&<>\u00a0\u1680\u2000-\u200b\u2028\u2029\u202f\u205f\u3000\ufeff]/gu,
  text=>Array.from(text,ch=>'\\u'+ch.charCodeAt(0).toString(16).padStart(4,'0')).join(''));
}
function body(state,{legacy=false}={}){
 const raw=legacy?JSON.stringify(state):storageJson(state);
 if(Buffer.byteLength(raw)>MAX_STATE)throw Error('Independent BR state exceeds the safe size limit. Split the source before retrying; no state was overwritten.');
 return '<h1>'+esc(state.title)+'</h1><p>Cycle: '+esc(state.id)+'</p><p>Owner account: '+esc(state.ownerId)+'</p><p>Status: '+esc(status(state))+'</p><p>Source: '+esc(state.source?.name||'Not uploaded')+'</p><p>'+(publicationComplete(state)?'Jira publication verified.':'Jira publication not yet verified.')+' Manage this record using ATGV; do not edit the state marker.</p>'+encodeJsonBlock('ATGV-BR-STATE-V1:',raw,MAX_STATE);
}
function managedStorage(html,state){
 // Escaping can expand a near-limit historical record. Do not let the
 // current write limit hide a readable shared draft.
 try{return html===body(state,{legacy:true})||html===body(state);}catch{return false;}
}
function decode(page,projectId,spaceId,{allowStaleDecision=false,allowIdentityMismatch=false}={}){
 const title=String(page?.title||''),id=title.slice(prefix(projectId).length);
 if(!PAGE.test(String(page?.id||''))||String(page.spaceId)!==String(spaceId)||page.status!=='current'||title!==titleFor(projectId,id)||!ID.test(id))
  throw Error('Unverified independent BR page identity.');
 const html=String(page.body?.storage?.value||'');
 const raw=readJsonBlock(html,'ATGV-BR-STATE-V1:',MAX_STATE,{missing:'Missing or invalid independent BR state marker.'});
 if(Buffer.byteLength(raw)>MAX_STATE)throw Error('Independent BR state exceeds the safe size limit.');
 const state=validate(JSON.parse(raw),projectId,id,{allowStaleDecision,allowIdentityMismatch});
 const revision=Number(page.version?.number);
 if(!Number.isSafeInteger(revision)||revision<1)throw Error('Unverified independent BR page revision.');
 const row={pageId:String(page.id),revision,state,storageHash:digest(html),managedStorage:managedStorage(html,state),...(allowStaleDecision&&staleDecision(state)?{decisionRecovery:true}:{})};
 // Keep provider storage out of view models; writes may patch only the managed marker.
 return Object.defineProperty(row,'storageHtml',{value:html});
}
function updatedBody(row,next){
 const generated=body(next);
 if(row.managedStorage)return generated;
 if(typeof row.storageHtml!=='string')throw Error('The verified Confluence page body is unavailable.');
 return replaceJsonBlock(row.storageHtml,'ATGV-BR-STATE-V1:',storageJson(next),MAX_STATE);
}
// Overview removal is deliberately reversible and never touches Jira or attachments.
function overviewRemovalBlocker(state,actor){
 if(state.ownerId!==actor)return 'Read-only: this BR belongs to another account.';
 if(state.archivedAt)return 'This BR is already archived.';
 if(state.transfer)return 'This BR has a pending ownership transfer.';

 if(state.publicationJournal&&(!Array.isArray(state.publicationJournal.items)||!state.publicationJournal.items.length))return 'Invalid publication journal; refresh before removing this BR.';
 return '';
}
// Source replacement is allowed on an owned published record only as a new
// linked revision. Never edit a completed or unresolved publication journal.
function sourceReplacementAllowed(state,actor){
 return !!(actor&&state?.ownerId===actor&&state.source&&!state.transfer&&!state.archivedAt&&
  (!state.publicationJournal||publicationComplete(state)));
}
function assertWritable(state,actor){
 if(state.ownerId!==actor)throw Error('Read-only: this BR belongs to another account.');
 if(state.transfer)throw Error('This BR has a pending ownership transfer.');
 if(state.archivedAt)throw Error('This BR is archived. Restore it before editing.');
 if(state.publicationJournal)throw Error('Publication journal exists. Recover the publication before editing this BR.');
}
function assertDraftSyncCompatible(current,next,actor){
 assertWritable(current,actor);
 assertWritable(next,actor);
 if(current.id!==next.id||current.createdBy!==next.createdBy||
    current.source?.checksum!==next.source?.checksum||next.jiraPlanApproval||next.publicationIntent)
  throw Error('Shared BR changed or the local draft is not eligible for synchronization.');
 // Draft sync must never change shared identity, lifecycle, or publication evidence.
 const draftFields=new Set(['answers','grill','decisionDraft','mappingCheckpoint','review','requirements','requirementIdentities',
  'automaticGeneralization','jiraRoleCoverageVersion','jiraPlan','jiraPreviewEdits','jiraPlanApproval','publicationIntent','updatedAt','history']);
 const sharedFields=state=>Object.fromEntries(Object.entries(state).filter(([key])=>!draftFields.has(key)));
 if(!samePersistedState(sharedFields(current),sharedFields(next)))throw Error('The local draft cannot change shared identity, source, or lifecycle fields.');
 validate(next,current.projectId,current.id);
}
// Restore only a validated local draft which preserves every existing
// requirement-ID binding. Do not rebuild history or adopt a different hash.
function assertRequirementRecovery(current,next,actor){
 assertDraftSyncCompatible(current,next,actor);
 if(current.jiraPlanApproval||current.publicationIntent||current.publicationJournal||
    !Array.isArray(current.requirementIdentities)||!Array.isArray(next.requirementIdentities))
  throw Object.assign(Error('Requirement history recovery cannot replace shared publication evidence.'),{historyReason:'protected-or-missing-ledger'});
 const saved=new Map(next.requirementIdentities.map(item=>[item.id,item.hash]));
 if(current.requirementIdentities.some(item=>saved.get(item.id)!==item.hash)||
    current.requirements.some(item=>!saved.has(item.id)))
  throw Object.assign(Error('Requirement history cannot be reconciled without changing existing IDs.'),{historyReason:'existing-id-binding-differs'});
}
// An earlier approval or read-only preflight is not a Jira write. Repair
// only the authored rows proven by the existing ledger and approved plan.
function repairApprovedRequirements(current,local,actor){
 assertWritable(current,actor); // A journal may represent an uncertain Jira write.
 if(!current.jiraPlanApproval||current.id!==local.id||current.projectId!==local.projectId||
    current.ownerId!==local.ownerId||current.source?.checksum!==local.source?.checksum||
    !Array.isArray(current.requirementIdentities)||
    !samePersistedState(current.requirementIdentities,local.requirementIdentities)||
    !samePersistedState(current.requirements.map(r=>r.id),local.requirements.map(r=>r.id)))
  throw Error('The local draft does not match the approved requirement history.');
 const restoreAnswers=staleDecision(current)&&!samePersistedState(current.answers,local.answers);
 // An approval-only checkpoint binds both the answers and requirements. Once
 // preflight or publication begins, never replace its discovery evidence.
 if(restoreAnswers&&(current.publicationIntent||current.jiraPlanApproval.actor!==actor||
    local.jiraPlan?.binding!==current.jiraPlanApproval.binding))
  throw Error('The approved discovery answers cannot be recovered from this checkpoint.');
 const repaired={...current,requirements:structuredClone(local.requirements),
  ...(restoreAnswers?{answers:structuredClone(local.answers)}:{})};
 if(staleDecision(current)&&current.decisionDraft!==undefined)
  repaired.decisionDraft={...current.decisionDraft,binding:decisionResolution.binding(repaired.answers)};
 validateDraft(repaired);
 const plan=jiraPreview.prepare(repaired);
 if(!plan.assessment.eligible||plan.binding!==current.jiraPlanApproval.binding)
  throw Error('The recovered requirements do not match the approved Jira plan.');
 return repaired;
}
// The shared approval binds the authored discovery answers even if a provider
// read no longer reproduces them. Restore only those exact approved answers;
// never substitute a new plan, requirement ledger or publication evidence.
function repairApprovedAnswers(current,local,binding,actor){
 assertWritable(current,actor);
 if(current.publicationIntent||!staleDecision(current)||current.jiraPlanApproval?.actor!==actor||
    current.jiraPlanApproval?.binding!==binding||current.jiraPlan?.binding!==binding||local.jiraPlan?.binding!==binding||
    local.ownerId!==actor||local.id!==current.id||local.projectId!==current.projectId||
    !Array.isArray(current.requirementIdentities)||!samePersistedState(current.requirementIdentities,local.requirementIdentities))
  throw Error('No approval-only checkpoint matches the saved discovery answers.');
 validateDraft(local);
 const exactPlan=state=>{
  const plan=jiraPreview.prepare(state);
  return plan.assessment.eligible&&plan.binding===binding&&plan.items.length===state.jiraPlan.itemCount;
 };
 if(!exactPlan(local)||exactPlan(current))throw Error('The saved discovery answers do not prove the shared Jira approval.');
 const repaired={...current,answers:structuredClone(local.answers)};
 validateDraft(repaired);
 if(!exactPlan(repaired))throw Error('The recovered discovery answers do not reproduce the approved Jira plan.');
 return repaired;
}

function event(s,actor,action,extra={}){
 s.updatedAt=now();
 s.history=[...s.history,{at:s.updatedAt,actor,action,...extra}].slice(-100);
}
// Identical authored requirements keep their IDs even after reordering or
// discovery invalidation. Changed content receives a new ID; never guess
// identity from a similar title or recycle an unrelated requirement number.
function requirementNumber(s,id){
 const prefix=s.id+'/R-';
 if(typeof id!=='string'||!id.startsWith(prefix)||!/^\d{3,}$/.test(id.slice(prefix.length)))return NaN;
 const n=Number(id.slice(prefix.length));return n>0&&String(n).padStart(3,'0')===id.slice(prefix.length)?n:NaN;
}
// Object property order is not part of a requirement's identity. Preserve
// array order and every value, including optional fields, in the hash.
function canonicalRequirement(value){
 if(Array.isArray(value))return value.map(canonicalRequirement);
 if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonicalRequirement(value[key])]));
 return value;
}
function legacyRequirementHash(row){const {id,...content}=row;return digest(JSON.stringify(content));}
function requirementHash(row){
 const {id,...content}=row;
 return digest(JSON.stringify(canonicalRequirement(content)));
}
function requirementHashes(row){
 const hashes=new Set([requirementHash(row),legacyRequirementHash(row)]);
 // Existing ledgers may use either historical proposal field order. Verify
 // exact content before trying those layouts. Never rewrite the saved ledger.
 const {id,...content}=row;
 let ordered;
 try{[ordered]=validateProposal([content]);}catch{return hashes;}
 if(!isDeepStrictEqual(content,ordered))return hashes;
 const {title,objective,scope,acceptanceCriteria,features,jiraPlacement}=ordered;
 const priorOrder={title,objective,scope,acceptanceCriteria,features,...(Object.hasOwn(ordered,'jiraPlacement')?{jiraPlacement}:{})};
 hashes.add(legacyRequirementHash(ordered));
 hashes.add(legacyRequirementHash(priorOrder));
 return hashes;
}
function matchesRequirementHash(row,expected){
 return !!expected&&(requirementHash(row)===expected||legacyRequirementHash(row)===expected||requirementHashes(row).has(expected));
}
// Recover only an owned draft with no Jira write evidence. Historical
// identities remain immutable and changed content receives a fresh identity.
function canRecoverUnpublishedHistory(row,actor){
 const s=row?.state;
 return !!(row?.identityRecovery&&actor&&s?.ownerId===actor&&s.createdBy===actor&&
  s.source&&s.requirements?.length&&Array.isArray(s.requirementIdentities)&&
  !s.transfer&&!s.archivedAt&&!s.publicationIntent&&!s.publicationJournal&&!s.publishedDeletion);
}
function recoverUnpublishedHistory(row,actor){
 if(!canRecoverUnpublishedHistory(row,actor))throw Error('Only an owned unpublished draft can be recovered.');
 const next=structuredClone(row.state),ledger=next.requirementIdentities;
 const index=new Map(ledger.map(item=>[item.id,item.hash])),mapping=new Map();
 let max=Math.max(0,...ledger.map(item=>requirementNumber(next,item.id)),...next.requirements.map(item=>requirementNumber(next,item.id)));
 for(const req of next.requirements){
  if(matchesRequirementHash(req,index.get(req.id)))continue;
  if(ledger.length>=2000||!Number.isSafeInteger(max+1))throw Error('Requirement identity history limit reached.');
  const oldId=req.id,newId=next.id+'/R-'+String(++max).padStart(3,'0');
  req.id=newId;ledger.push({id:newId,hash:requirementHash(req)});mapping.set(oldId,newId);
 }
 if(!mapping.size)throw Error('No mismatched requirement identities found.');
 if(next.jiraPreviewEdits){
  next.jiraPreviewEdits=jiraPreview.normalizeEdits(next.jiraPreviewEdits.map(edit=>{
   const oldId=[...mapping.keys()].find(id=>edit.path===id||edit.path.startsWith(id+'/'));
   return oldId?{...edit,path:mapping.get(oldId)+edit.path.slice(oldId.length)}:edit;
  }));
 }
 const previousApproval=next.jiraPlanApproval?.binding;
 delete next.jiraPlan;delete next.jiraPlanApproval;
 event(next,actor,'recover-unpublished-requirement-history',{identities:[...mapping].map(([from,to])=>({from,to})),...(previousApproval?{previousApproval}:{})});
 validate(next,next.projectId,next.id,{allowStaleDecision:true});
 return next;
}
function identityLedger(s){
 return s.requirementIdentities||(s.requirementIdentities=s.requirements.map(r=>({id:r.id,hash:requirementHash(r)})));
}
function assignRequirements(s,proposal){
 const rows=validateProposal(proposal),ledger=identityLedger(s),used=new Set(),hashes=new Set();
 let max=Math.max(0,...ledger.map(r=>requirementNumber(s,r.id)));
 return rows.map(row=>{
  const hash=requirementHash(row);if(hashes.has(hash))throw Error('Duplicate identical requirements; merge or distinguish them before generation.');hashes.add(hash);
  const compatibleHashes=requirementHashes(row);
  const prior=ledger.filter(r=>!used.has(r.id)&&compatibleHashes.has(r.hash));
  let id;
  if(prior.length===1)id=prior[0].id;
  else{
   if(ledger.length>=2000||!Number.isSafeInteger(max+1))throw Error('Requirement identity history limit reached; existing draft preserved.');
   id=s.id+'/R-'+String(++max).padStart(3,'0');ledger.push({id,hash});
  }
  used.add(id);return {...row,id};
 });
}
function clearJiraPlan(s){delete s.jiraPlan;delete s.jiraPlanApproval;delete s.publicationIntent;}
function invalidate(s){identityLedger(s);s.review=null;s.requirements=[];delete s.jiraPreviewEdits;clearJiraPlan(s);}
function change(s,actor,action,payload={}){
 const next=structuredClone(s);
 if(action==='set-visibility'){
  if(!actor||next.ownerId!==actor||next.archivedAt||next.transfer||!publicationComplete(next))throw Error('Only the owner of a published BR set may change shared visibility.');
  if(!['hide','show'].includes(payload.visibility))throw Error('Invalid shared BR visibility.');
  next.visibility=payload.visibility;event(next,actor,action,{visibility:next.visibility});return next;
 }
 // Archiving an incomplete publication is reversible and preserves every
 // reservation, source and write attempt, including unknown Jira outcomes.
 if(action==='archive-overview'){
  const blocker=overviewRemovalBlocker(next,actor);if(blocker)throw Error(blocker);
  if(next.publicationJournal)throw Error('Published or incomplete BRs require verified Jira deletion first.');
  next.archivedAt=now();next.archivedBy=actor;
  event(next,actor,action,{publicationRetained:!!next.publicationJournal});
  return next;
 }
 if(action==='archive-published-deleted'){
  const blocker=overviewRemovalBlocker(next,actor);if(blocker)throw Error(blocker);
  if(!next.publicationJournal||payload.fingerprint!==next.publicationJournal.fingerprint||payload.verifiedUnavailable!==true)throw Error('Verified published Jira deletion evidence required.');
  next.archivedAt=now();next.archivedBy=actor;next.publishedDeletion={fingerprint:payload.fingerprint,at:next.archivedAt,actor};
  event(next,actor,action,{fingerprint:payload.fingerprint});return next;
 }
 const published=publicationComplete(next);
 if(next.publicationJournal&&action!=='restore'&&!(published&&['transfer','begin-transfer-acceptance','accept','reject','cancel'].includes(action)))throw Error('Publication journal exists. Recover the publication before editing this BR.');
 if(action==='transfer'&&published){
  if(!actor||next.ownerId!==actor||next.archivedAt||next.transfer)throw Error('Only the current owner of a published BR set may initiate a transfer.');
  if(payload.eligible!==true||typeof payload.to!=='string'||!payload.to||payload.to===actor)throw Error('Select another verified Business Analyst.');
  next.transfer={from:actor,to:payload.to,at:now()};
  event(next,actor,'transfer',{to:payload.to});return next;
 }
 if(action==='begin-transfer-acceptance'){
  const transfer=next.transfer;
  if(!published||next.archivedAt||!transfer||transfer.to!==actor||payload.eligible!==true)throw Error('Only the verified recipient may accept a published BR transfer.');
  if(transfer.acceptedAt)throw Error('Transfer acceptance is already in progress.');
  transfer.acceptedAt=now();event(next,actor,action,{from:transfer.from,to:transfer.to});return next;
 }
 if(action==='accept'||action==='reject'||action==='cancel'){
  const transfer=next.transfer;
  if(!transfer||next.archivedAt||(action==='cancel'?actor!==transfer.from:actor!==transfer.to))throw Error('This account cannot respond to this transfer.');
  if(transfer.acceptedAt&&action!=='accept')throw Error('Accepted transfer is synchronizing. Resume acceptance before making another ownership change.');
  if(action==='accept'){
   if(payload.eligible!==true)throw Error('Recipient must be a verified Business Analyst.');
   if(published&&(!transfer.acceptedAt||payload.reportersVerified!==true))throw Error('Verify all published BR reporters before completing the ownership transfer.');
   next.ownerId=actor;if(!published)clearJiraPlan(next);
  }
  next.transfer=null;event(next,actor,action+'-transfer',{from:transfer.from,to:transfer.to});return next;
 }
 if(action==='restore'){
  if(next.identityMismatchArchive)throw Error('Identity mismatch archive cannot be restored; start a new BR instead.');
  if(next.publishedDeletion)throw Error('Published Jira items were deleted; start a new BR instead.');
  if(next.ownerId!==actor||!next.archivedAt||next.transfer)throw Error('Only the owner can restore this archived draft.');
  delete next.archivedAt;delete next.archivedBy;delete next.jiraUnavailableArchive;event(next,actor,'restore');return next;
 }
 assertWritable(next,actor);
 switch(action){
  case 'auto-archive-empty':
   if(!emptyDraft(next,actor))throw Error('BR is no longer an empty owned draft.');
   next.archivedAt=now();next.archivedBy=actor;break;
  case 'archive':
   clearJiraPlan(next);next.archivedAt=now();next.archivedBy=actor;break;
  case 'upload':
   if(next.source)throw Error('This BR already has a source. Use Replace source document.');
   next.source=payload.source;next.title=payload.source.name.slice(0,220);next.answers=answersOf();delete next.grill;delete next.decisionDraft;delete next.mappingCheckpoint;invalidate(next);break;
  case 'replace-source':
   if(!next.source)throw Error('Upload a source first.');
   if(next.source.checksum===payload.source.checksum)throw Error('The replacement has identical bytes; existing BR is unchanged.');
   if((next.sourceHistory||[]).length>=50)throw Error('Source history limit reached; existing history preserved.');
   next.sourceHistory=[...(next.sourceHistory||[]),{...next.source,replacedAt:now(),replacedBy:actor}];
   next.source=payload.source;next.title=payload.source.name.slice(0,220);
   next.answers=answersOf();delete next.grill;delete next.decisionDraft;delete next.mappingCheckpoint;invalidate(next);break;
  case 'grill-questions':{
   if(!grill.pending(next)||next.grill||payload.sourceChecksum!==next.source.checksum)throw Error('Grill questions are stale or already saved.');
   const {questions,deferred}=grill.splitRound(grill.normalizeQuestions(payload.questions));
   next.grill={sourceChecksum:next.source.checksum,questions,answers:questions.map(()=>''),completed:payload.completeWhenEmpty===true&&!questions.length,...(payload.deferred!==undefined||deferred.length?{deferred:grill.onlyBA(grill.uniqueQuestions([...(payload.deferred||[]),...deferred]))}:{}),...(payload.assessment?{assessment:payload.assessment}:{})};break;
  }
  case 'grill-limit-round':{
   if(!grill.pending(next)||!next.grill||payload.sourceChecksum!==next.source.checksum)throw Error('Grill review changed.');
   const prior=next.grill;
   const pairs=prior.questions.map((question,i)=>({question,answer:prior.answers[i]}));
   const answered=pairs.filter(x=>!grill.isUnanswered(x.answer)),pending=pairs.filter(x=>grill.isUnanswered(x.answer));
   const {questions,deferred}=grill.splitRound(pending.map(x=>x.question));
   next.grill={...prior,history:[...(prior.history||[]),...answered],questions,answers:questions.map(()=>''),deferred:grill.onlyBA(grill.uniqueQuestions([...(prior.deferred||[]),...deferred])),completed:false};break;
  }
  case 'grill-next':{
   if(!grill.pending(next)||!next.grill||payload.sourceChecksum!==next.source.checksum)throw Error('Grill review changed.');
   const answers=grill.answersFor(next.grill.questions,payload.answers,false);
   grill.requireBatchAnswers(next.grill.questions,answers);
   const questions=grill.normalizeQuestions(payload.questions);
   if(!questions.length||grill.needsScope({questions}))throw Error('Invalid next Grill round.');
   const history=[...(next.grill.history||[]),...next.grill.questions.map((question,i)=>({question,answer:answers[i]}))];
   const inNextRound=new Set(questions.map(grill.questionKey));
   const deferred=grill.uniqueQuestions([...(next.grill.deferred||[]),...(payload.deferred||[])]).filter(q=>grill.isInterviewQuestion(q)&&!inNextRound.has(grill.questionKey(q)));
   next.grill={...next.grill,history,questions,answers:questions.map(()=>''),...(next.grill.deferred!==undefined||payload.deferred!==undefined?{deferred}:{}),completed:false};break;
  }
  case 'grill-save':
  case 'grill-done':
  case 'grill-complete':{
   if(!grill.pending(next)||!next.grill||payload.sourceChecksum!==next.source.checksum)throw Error('Grill review changed. Reopen the BR.');
   const stoppedEarly=action==='grill-done',completed=action==='grill-complete'||stoppedEarly;
   if(stoppedEarly&&payload.acknowledged!==true)throw Error('Confirm the impact of ending Grill early.');
   const answers=grill.answersFor(next.grill.questions,payload.answers,false);
   if(completed&&!stoppedEarly)grill.requireBatchAnswers(next.grill.questions,answers);
   next.grill={...next.grill,answers,completed,...(stoppedEarly?{stoppedEarly:true}:{}),...(payload.deferred!==undefined?{deferred:grill.uniqueQuestions(stoppedEarly?[...payload.deferred,...(next.grill.deferred||[])]:[...(next.grill.deferred||[]),...payload.deferred])}:{})};
   if(completed&&(next.grill.deferred!==undefined||stoppedEarly))next.grill.deferred=grill.deferredFor(next.grill);
   if(completed&&assess(next.answers).canReview){next.answers=answersOf(grill.merge(next.answers,next.grill));delete next.decisionDraft;delete next.mappingCheckpoint;invalidate(next);}
   break;
  }
  case 'mapping-checkpoint':{
   if(!next.source||next.review||next.requirements.length)throw Error('Source mapping is not editable.');
   const {sourceChecksum,sectionHash,index,total,answers}=payload;
   if(sourceChecksum!==next.source.checksum||!SHA.test(sectionHash)||!Number.isSafeInteger(total)||total<1||total>500||!Number.isSafeInteger(index)||index<0||index>=total)throw Error('Invalid source mapping checkpoint.');
   const prior=next.mappingCheckpoint||{sourceChecksum,total,parts:[]};
   if(prior.sourceChecksum!==sourceChecksum||prior.total!==total||prior.parts.length!==index)throw Error('Source mapping checkpoint changed; reopen the BR.');
   const clean=answersOf(answers);if(Object.values(clean).some(value=>value.length>5000))throw Error('Invalid mapping section answer.');
   next.mappingCheckpoint={sourceChecksum,total,parts:[...prior.parts,{sectionHash,answers:clean}]};break;
  }
  case 'discovery':
   if(next.grill&&!next.grill.completed)throw Error('Complete the Grill review first.');
   if(!next.source)throw Error('Upload a verified source first.');
   next.answers=answersOf(payload.answers);delete next.decisionDraft;delete next.mappingCheckpoint;invalidate(next);break;
  case 'generalize-decisions':{
   if(next.grill&&!next.grill.completed)throw Error('Complete the Grill review first.');
   if(!next.source||!assess(next.answers).needsDecision)throw Error('No outstanding discovery decisions to generalize.');
   next.answers=answersOf(payload.answers);invalidate(next);delete next.decisionDraft;
   if(assess(next.answers).needsDecision){if(payload.decisionDraft?.binding!==decisionResolution.binding(next.answers))throw Error('Generalized draft binding mismatch.');next.decisionDraft={binding:payload.decisionDraft.binding};}
   break;
  }
  case 'review':
   if(next.grill&&!next.grill.completed)throw Error('Complete the Grill review first.');
   if(!next.source||!assess(next.answers).canReview)throw Error('Complete all 12 discovery answers first.');
   if(typeof payload.text!=='string'||!payload.text.trim()||payload.text.length>60000)throw Error('Invalid AI review.');
   invalidate(next);next.review={text:payload.text,at:now(),confirmed:false};break;
  case 'complete-ai-review':
   if(!next.review||!decisionResolution.canDraft(next))throw Error('Current AI draft review and generalized decisions are required.');
   clearJiraPlan(next);next.review.confirmed=true;next.review.confirmedAt=now();next.review.confirmationSource='automated-draft-review';break;
  case 'confirm-review':
   if(!next.review)throw Error('Generate and inspect the AI review first.');
   clearJiraPlan(next);next.review.confirmed=true;next.review.confirmedAt=now();break;
  case 'generate':
   if(!next.review?.confirmed)throw Error('Confirm the current AI review first.');
   if(!decisionResolution.canDraft(next))throw Error('Resolve or generalize outstanding discovery decisions before generating requirements.');
   if(next.requirements.length)throw Error('Generated requirements are already checkpointed.');
   next.requirements=assignRequirements(next,payload.requirements);next.automaticGeneralization=true;next.jiraRoleCoverageVersion=jiraPreview.BA_SCOPE_VERSION;clearJiraPlan(next);
   break;
  case 'enable-automatic-generalization':{
   if(!next.requirements.length||next.automaticGeneralization)throw Error('Automatic generalization is already enabled or requirements are missing.');
   next.automaticGeneralization=true;clearJiraPlan(next);break;
  }
  case 'prepare-jira':{
   const preview=jiraPreview.prepare(next);
   if(!preview.assessment.eligible)throw Error('Jira preview contains blockers: '+preview.assessment.errors.map(x=>x.problem).slice(0,5).join('; '));
   if(payload.binding!==preview.binding)throw Error('Jira preview changed before saving.');
   const paths=new Set(preview.items.map(item=>item.path));
   if(next.jiraPreviewEdits)next.jiraPreviewEdits=next.jiraPreviewEdits.filter(edit=>paths.has(edit.path));
   next.jiraRoleCoverageVersion=jiraPreview.BA_SCOPE_VERSION;
   clearJiraPlan(next);
   next.jiraPlan={binding:preview.binding,itemCount:preview.items.length,...(preview.grillHandoffScope?{grillHandoffScope:preview.grillHandoffScope}:{}),preparedBy:actor,at:now()};
   break;
  }
  case 'save-jira-preview-edits':{
   const before=jiraPreview.prepare(next);
   if(!next.jiraPlan||next.jiraPlan.binding!==before.binding||payload.binding!==before.binding)throw Error('Jira preview changed. Reopen it before saving edits.');
   const edits=jiraPreview.normalizeEdits(payload.edits);
   if(!edits.length)throw Error('No Jira work item edits to save.');
   const byPath=new Map((next.jiraPreviewEdits||[]).map(edit=>[edit.path,edit]));
   for(const edit of edits)byPath.set(edit.path,edit);
   next.jiraPreviewEdits=jiraPreview.normalizeEdits([...byPath.values()]);
   const updated=jiraPreview.prepare(next);
   if(!updated.assessment.eligible)throw Error('Jira work item edits contain blockers: '+updated.assessment.errors.map(x=>x.problem).slice(0,5).join('; '));
   if(updated.binding===before.binding)break;
   clearJiraPlan(next);
   next.jiraPlan={binding:updated.binding,itemCount:updated.items.length,...(updated.grillHandoffScope?{grillHandoffScope:updated.grillHandoffScope}:{}),preparedBy:actor,at:now()};
   break;
  }
  case 'approve-jira-plan':{
   // Approval of a requirements plan is not approval of an unspecified business policy.
   // Generalized requirements retain fail-closed execution and configuration controls.
   const preview=jiraPreview.prepare(next);
   if(!preview.assessment.eligible||!next.jiraPlan||next.jiraPlan.binding!==preview.binding||payload.binding!==preview.binding)throw Error('Jira preview is stale or has blockers. Prepare it again.');
   if(payload.warningsAccepted!==true)throw Error('Review the plan and acknowledge its warnings before approval.');
   delete next.publicationIntent;
   next.jiraPlanApproval={binding:preview.binding,actor,at:now(),warningsAccepted:true};
   break;
  }
  case 'record-jira-preflight':{
   next.publicationIntent=publicationIntent.prepare(next,payload.report,actor);break;
  }
  case 'clear-jira-preflight':{
   delete next.publicationIntent;break;
  }
  case 'transfer':
   if(payload.eligible!==true||typeof payload.to!=='string'||!payload.to||payload.to===actor)throw Error('Select another verified Business Analyst.');
   clearJiraPlan(next);next.transfer={from:actor,to:payload.to,at:now()};break;
  default:throw Error('Unknown independent BR action.');
 }
 event(next,actor,action);return next;
}
// Reuse the existing validated transitions; offline data cannot grant ownership,
// approve publication, change source, transfer records or create a Jira issue.
const preparationOrder=['discovery','generalize-decisions','review','complete-ai-review','generate','enable-automatic-generalization'];
function applyPreparation(state,actor,actions){
 assertWritable(state,actor);
 if(!Array.isArray(actions)||actions.length>preparationOrder.length)throw Error('Invalid local BR preparation batch.');
 let next=state,previous=-1;
 for(const entry of actions){
  const index=preparationOrder.indexOf(entry?.action);
  if(index<=previous||index<0)throw Error('Invalid local BR preparation action order.');
  next=change(next,actor,entry.action,entry.payload||{});previous=index;
 }
 return next;
}
class CycleStore{
 constructor({projectId,spaceId,identity,createPage,readPage,updatePage,listPages,upload,download,attachments,uuid,local=false}){
  if(!PROJECT.test(projectId)||!PAGE.test(String(spaceId)))throw Error('Invalid project or Confluence space.');
  Object.assign(this,{projectId,spaceId:String(spaceId),identity,createPage,readPage,updatePage,listPages,upload,download,attachments,uuid,local});
 }
 async actor(){return (this.local?verifyJiraIdentity:verifyIdentity)(await this.identity());}
 async create({revisionOf=null,expectedActor=''}={}){
  const actor=await this.actor(),state=blank(this.projectId,actor,this.uuid);
  if(expectedActor&&actor!==expectedActor)throw Error('Verified account changed before creating a BR revision.');
  if(revisionOf){
   const parent=await this.read(revisionOf.pageId);
   if(parent.revision!==revisionOf.revision||parent.state.id!==revisionOf.id||!publicationComplete(parent.state)||!sourceReplacementAllowed(parent.state,actor))throw Error('Published BR changed or is not eligible for a source revision. Reopen the current record.');
   const reconciliation=require('./ba-independent-reconciliation');
   const inventory=await this.list();
   if(inventory.errors.length)throw Error('Cannot verify existing source revisions. Refresh BR inventory before updating.');
   if(inventory.rows.some(r=>!r.state.archivedAt&&reconciliation.revisionLink(r.state)?.priorPageId===parent.pageId))throw Error('An existing linked revision already exists. Open that BR and use Compare BR Revision before uploading another version.');
   state.revisionOf={priorId:parent.state.id,priorPageId:parent.pageId,priorRevision:parent.revision,priorChecksum:parent.state.source.checksum};
   event(state,actor,'create-source-revision',state.revisionOf);
  }else event(state,actor,'create');
  if(await this.actor()!==actor)throw Error('Verified account changed before creating the BR.');
  const page=await this.createPage({spaceId:this.spaceId,title:titleFor(this.projectId,state.id),bodyHtml:body(state)});
  if(!PAGE.test(String(page?.id||'')))throw Error('The BR store did not confirm the created draft identity.');
  return this.read(String(page.id));
 }
 async read(pageId){
  if(!PAGE.test(String(pageId)))throw Error('Invalid BR page ID.');
  const page=await this.readPage(String(pageId));
  if(String(page?.id)!==String(pageId))throw Error('Unverified BR page identity.');
  return decode(page,this.projectId,this.spaceId);
 }
 // A Confluence GET immediately after a PUT can return the older revision.
 // Retry reads only, never the write, and never accept a different revision.
 async readAfterSave(pageId,expectedRevision,read=id=>this.read(id),accept=()=>true){
  let lastError;
  for(const delay of [0,100,250,500]){
   if(delay)await wait(delay);
   try{
    const row=await read(pageId);
    // Some providers can expose the new revision before its storage body is
    // visible. Retry reads only; a later competing revision is never accepted.
    if(row.revision>expectedRevision||row.revision===expectedRevision&&accept(row)||delay===500)return row;
    lastError=null;
   }catch(error){
    // A read replica may still return the pre-write, stale checkpoint.
    // Retry reads only. Never accept an invalid record or repeat the write.
    if(!['ATGV_STALE_DECISION_DRAFT','ATGV_REQUIREMENT_IDENTITY_MISMATCH'].includes(error?.code))throw error;
    lastError=error;
   }
  }
  if(lastError)throw lastError;
 }
 async readForView(pageId){
  if(!PAGE.test(String(pageId)))throw Error('Invalid BR page ID.');
  const page=await this.readPage(String(pageId));
  if(String(page?.id||'')!==String(pageId))throw Error('Unverified BR page identity.');
  return decode(page,this.projectId,this.spaceId,{allowStaleDecision:true});
 }
 // Read the envelope of a legacy draft for a strictly validated SQLite
 // restore. General edits, inventory and Jira journal writes stay strict.
 async readForDraftRecovery(pageId){
  if(!PAGE.test(String(pageId)))throw Error('Invalid BR page ID.');
  const page=await this.readPage(String(pageId));
  if(String(page?.id||'')!==String(pageId))throw Error('Unverified BR page identity.');
  try{return decode(page,this.projectId,this.spaceId,{allowStaleDecision:true});}
  catch(error){
   if(error.code!=='ATGV_REQUIREMENT_IDENTITY_MISMATCH')throw error;
   return Object.assign(decode(page,this.projectId,this.spaceId,{allowStaleDecision:true,allowIdentityMismatch:true}),{identityRecovery:true});
  }
 }
 // This narrow fallback is only for overview removal; normal edits still use read().
 async readForRemoval(pageId){
  if(!PAGE.test(String(pageId)))throw Error('Invalid BR page ID.');
  const page=await this.readPage(String(pageId));
  if(String(page?.id)!==String(pageId))throw Error('Unverified BR page identity.');
  try{return decode(page,this.projectId,this.spaceId);}
  catch(error){
   if(error.code!=='ATGV_REQUIREMENT_IDENTITY_MISMATCH')throw error;
   return Object.assign(decode(page,this.projectId,this.spaceId,{allowIdentityMismatch:true}),{identityRecovery:true});
  }
 }
 async archiveIdentityMismatch(pageId,revision,expectedActor,expectedId){
  const actor=await this.actor();
  if(!expectedActor||actor!==expectedActor)throw Error('Verified BR owner required for removal.');
  const row=await this.readForRemoval(pageId);
  if(!row.identityRecovery||row.revision!==revision||row.state.id!==expectedId)throw Error('BR changed. Refresh before removing it.');
  const blocker=overviewRemovalBlocker(row.state,actor);if(blocker)throw Error(blocker);
  const next=structuredClone(row.state);
  next.archivedAt=now();next.archivedBy=actor;
  next.identityMismatchArchive={reason:'requirement-history-mismatch',actor,at:next.archivedAt};
  event(next,actor,'archive-identity-mismatch',{jiraRetained:!!next.publicationJournal});
  validate(next,this.projectId,next.id);
  if(await this.actor()!==actor)throw Error('Verified account changed before archiving the BR.');
  await this.updatePage({pageId:row.pageId,title:titleFor(this.projectId,next.id),bodyHtml:updatedBody(row,next),version:row.revision});
  const saved=await this.readForRemoval(row.pageId);
  if(saved.identityRecovery||saved.revision!==row.revision+1||JSON.stringify(saved.state)!==JSON.stringify(next))throw Error('Identity mismatch archive could not be verified.');
  return saved;
 }
 // Local-only, reversible archive of an exact previously published BR.
 // The caller supplies same-account, same-project direct-read observations.
 async reconcileJournalAvailability(shown,{expectedActor,projectId,projectKey,status,shouldContinue=()=>true}){
  if(!this.local||!expectedActor||await this.actor()!==expectedActor||!shouldContinue())return '';
  const row=await this.read(shown.pageId),s=row.state,j=s.publicationJournal;
  if(row.revision!==shown.revision||s.id!==shown.state.id||s.ownerId!==expectedActor||
   !publicationComplete(s)||j.actor!==expectedActor||j.projectId!==projectId||j.projectKey!==projectKey||
   j.fingerprint!==shown.state.publicationJournal?.fingerprint||s.transfer||s.publishedDeletion||s.identityMismatchArchive)return '';
  const issues=j.items.map(item=>item.key);
  if(issues.some(key=>!key||!key.startsWith(projectKey+'-')))return '';
  const next=structuredClone(s);
  let outcome='';
  if(!s.archivedAt&&issues.every(key=>status.get(key)==='unavailable')){
   next.archivedAt=now();next.archivedBy=expectedActor;
   next.jiraUnavailableArchive={fingerprint:j.fingerprint,actor:expectedActor,at:next.archivedAt};
   outcome='archived';
  }else if(s.jiraUnavailableArchive&&issues.some(key=>status.get(key)==='available')){
   delete next.jiraUnavailableArchive;delete next.archivedAt;delete next.archivedBy;
   outcome='restored';
  }else return '';
  event(next,expectedActor,'jira-visibility-'+outcome,{journalRetained:true});
  validate(next,this.projectId,next.id);
  if(await this.actor()!==expectedActor||!shouldContinue())return '';
  await this.updatePage({pageId:row.pageId,title:titleFor(this.projectId,next.id),bodyHtml:updatedBody(row,next),version:row.revision});
  const saved=await this.read(row.pageId);
  if(saved.revision!==row.revision+1||!samePersistedState(saved.state,next))throw Error('Local Jira availability archive could not be verified.');
  return outcome;
 }
 async recoverUnpublishedHistory(current,expectedActor,assertSelection){
  const actor=await this.actor();
  if(!expectedActor||actor!==expectedActor||typeof assertSelection!=='function')throw Error('Verified BR owner required.');
  const live=await this.readForDraftRecovery(current.pageId);
  if(live.revision!==current.revision||live.storageHash!==current.storageHash||!canRecoverUnpublishedHistory(live,actor))
   throw Error('Shared BR changed or cannot be recovered. Reopen the current draft.');
  const next=recoverUnpublishedHistory(live,actor);
  if(await this.actor()!==actor)throw Error('Verified account changed before history recovery.');
  assertSelection();
  await this.updatePage({pageId:live.pageId,title:titleFor(this.projectId,next.id),bodyHtml:updatedBody(live,next),version:live.revision});
  const saved=await this.readAfterSave(live.pageId,live.revision+1,id=>this.readForDraftRecovery(id));
  if(saved.identityRecovery||saved.revision!==live.revision+1||!samePersistedState(saved.state,next))
   throw Error('Recovered history could not be verified. Refresh the BR before continuing.');
  return saved;
 }
 async recoverDecisionDraft(pageId,revision,expectedActor,{expectedBinding}={}){
  const actor=await this.actor();
  if(actor!==expectedActor)throw Error('Verified BR owner required for decision recovery.');
  const row=await this.readForView(pageId),s=row.state;
  if(row.revision!==revision||s.ownerId!==actor||s.transfer||s.archivedAt)throw Error('BR changed or is not writable.');
  if(!row.decisionRecovery||!s.source||expectedBinding!==undefined&&s.jiraPlan?.binding!==expectedBinding)return row;
  const protectedBinding=!!(s.jiraPlanApproval||s.publicationIntent||s.publicationJournal)||expectedBinding!==undefined;
  const next=structuredClone(s);
  if(s.requirements.length||s.jiraPlan){
   // A prepared plan hashes the original source, answers, review, requirements,
   // editable work items and the configurable-draft warning. Recover only if it
   // independently proves the saved inputs are unchanged. Never rebind blindly.
   if(!s.review?.confirmed||!s.requirements.length||!s.jiraPlan)return row;
   let prior;
   try{prior=jiraPreview.prepare(s,{preserveSaved:true});}catch{return row;}
   if(!prior.assessment.eligible||prior.binding!==s.jiraPlan.binding||prior.items.length!==s.jiraPlan.itemCount)return row;
   const assessment=assess(s.answers);
   if(assessment.canApprove)delete next.decisionDraft;
   else if(assessment.canReview&&assessment.needsDecision)next.decisionDraft={...s.decisionDraft,binding:decisionResolution.binding(s.answers)};
   else return row;
   const verified=jiraPreview.prepare(next,{preserveSaved:true});
   if(!verified.assessment.eligible||!isDeepStrictEqual(prior.items,verified.items)||
       protectedBinding&&verified.binding!==s.jiraPlan.binding)return row;
   next.jiraPlan={...s.jiraPlan,binding:verified.binding};
  }else{
   delete next.decisionDraft;
   if(protectedBinding)return row;
   // A review-stage draft has no generated or published work to rebind.
   // Keep its content, but re-run readiness before using its old confirmation.
   if(next.review){
    next.review.confirmed=false;
    delete next.review.confirmedAt;
    delete next.review.confirmationSource;
   }
  }
  event(next,actor,'recover-stale-decision-draft');
  validate(next,this.projectId,s.id);
  if(await this.actor()!==actor)throw Error('Verified account changed before recovery.');
  await this.updatePage({pageId:row.pageId,title:titleFor(this.projectId,s.id),bodyHtml:updatedBody(row,next),version:row.revision});
  const saved=await this.readAfterSave(row.pageId,row.revision+1,id=>this.readForView(id));
  if(saved.decisionRecovery||saved.revision!==row.revision+1||!samePersistedState(saved.state,next))throw Error('Decision recovery could not be verified.');
  return saved;
 }
 async list({viewOnly=false,recoveryOverview=false}={}){
  const actor=await this.actor(),pages=await this.listPages(this.spaceId),rows=[],errors=[];
  const candidates=pages.filter(p=>String(p.title||'').startsWith(prefix(this.projectId)));
  for(let offset=0;offset<candidates.length;offset+=4){
   await Promise.all(candidates.slice(offset,offset+4).map(async p=>{
    try{const row=await (viewOnly?this.readForView(p.id):this.read(p.id));rows.push({...row,status:status(row.state),progress:progress(row.state),mine:row.state.ownerId===actor});}
    catch(e){
     if(recoveryOverview&&e.code==='ATGV_REQUIREMENT_IDENTITY_MISMATCH'){
      try{const row=await this.readForDraftRecovery(p.id);rows.push({...row,status:status(row.state),progress:progress(row.state),mine:row.state.ownerId===actor});return;}catch(recoveryError){e=recoveryError;}
     }
     errors.push({pageId:String(p.id),message:String(e.message||e).slice(0,240)});
    }
   }));
  }
  rows.sort((a,b)=>Number(b.mine)-Number(a.mine)||b.state.updatedAt.localeCompare(a.state.updatedAt));
  return {rows,errors};
 }
 // Archive abandoned 0% placeholders with the same optimistic revision and account safeguards as other edits.
 async archiveEmpty(row,expectedActor='',{minAgeMs=0,canArchive=()=>true}={}){
  const actor=await this.actor();
  if(expectedActor&&actor!==expectedActor)throw Error('Verified account changed during empty BR cleanup.');
  if(!emptyDraft(row.state,actor))return null;
  const updated=Date.parse(row.state.updatedAt);
  if(minAgeMs>0&&(!Number.isFinite(updated)||Date.now()-updated<minAgeMs))return null;
  const current=await this.read(row.pageId);
  if(current.revision!==row.revision||!emptyDraft(current.state,actor))return null;
  if((await this.attachments(row.pageId)).length)return null;
  return this.save(row.pageId,row.revision,'auto-archive-empty',{},actor,{canWrite:canArchive});
 }
 async syncDraftState(pageId,revision,base,next,expectedActor,canWrite=()=>true){
  const actor=await this.actor();
  if(!expectedActor||actor!==expectedActor)throw Error('Verified BR owner required for synchronization.');
  const current=await this.read(pageId);
  if(current.revision!==revision||!samePersistedState(current.state,base))
   throw Error('Shared BR changed or the local draft is not eligible for synchronization.');
  assertDraftSyncCompatible(current.state,next,actor);
  if(await this.actor()!==actor)throw Error('Verified account changed before BR synchronization.');
  if(!canWrite())return null; // A publication check started while this save was verifying identity.
  await this.updatePage({pageId:current.pageId,title:titleFor(this.projectId,next.id),bodyHtml:updatedBody(current,next),version:current.revision});
  return this.readAfterSave(current.pageId,current.revision+1);
 }
 // Commit the displayed draft and the Jira approval as one conditional write.
 // This is not the optional draft sync. The shared journal still uses this
 // record to serialize publishers and ownership changes across devices.
 async commitJiraApproval(current,draft,binding,expectedActor,assertSelection){
  const actor=await this.actor();
  if(!expectedActor||actor!==expectedActor||typeof assertSelection!=='function')throw Error('Verified publication host required.');
  if(current.identityRecovery)assertRequirementRecovery(current.state,draft,actor);
  else assertDraftSyncCompatible(current.state,draft,actor);
  require('./ba-independent-reconciliation').assertCreateAllowed(draft);
  if(grill.pending(draft))throw Error('Finish the BA questions before publishing.');
  const approvalDraft=current.identityRecovery?{...draft,history:[...current.state.history,
   ...draft.history.filter(event=>!current.state.history.some(previous=>isDeepStrictEqual(previous,event)))]
   .sort((left,right)=>String(left?.at||'').localeCompare(String(right?.at||''))).slice(-100)}:draft;
  const next=change(approvalDraft,actor,'approve-jira-plan',{binding,warningsAccepted:true});
  validate(next,this.projectId,current.state.id);
  const bodyHtml=updatedBody(current,next);
  if(await this.actor()!==actor)throw Error('Verified account changed before Jira approval.');
  assertSelection();
  await this.updatePage({pageId:current.pageId,title:titleFor(this.projectId,next.id),bodyHtml,version:current.revision});
  const saved=await this.readAfterSave(current.pageId,current.revision+1);
  if(saved.revision!==current.revision+1||!samePersistedState(saved.state,next))throw Error('Shared Jira publication lock could not be verified. No Jira items were created by this attempt.');
  return saved;
 }
 async repairApprovedDiscoveryAnswers(current,local,binding,expectedActor,assertSelection){
  const actor=await this.actor();
  if(!expectedActor||actor!==expectedActor||typeof assertSelection!=='function')
   throw Error('Verified publication host required.');
  const live=await this.readForDraftRecovery(current.pageId);
  if(live.identityRecovery||!live.decisionRecovery||live.revision!==current.revision||live.storageHash!==current.storageHash)
   throw Error('Shared discovery answers changed before repair. Reopen the current BR.');
  const next=repairApprovedAnswers(live.state,local,binding,actor);
  event(next,actor,'recover-approved-discovery-answers');
  if(await this.actor()!==actor)throw Error('Verified account changed before discovery answer repair.');
  assertSelection();
  await this.updatePage({pageId:live.pageId,title:titleFor(this.projectId,next.id),bodyHtml:updatedBody(live,next),version:live.revision});
  const saved=await this.readAfterSave(live.pageId,live.revision+1,id=>this.readForDraftRecovery(id));
  if(saved.identityRecovery||saved.decisionRecovery||saved.revision!==live.revision+1||!samePersistedState(saved.state,next))
   throw Error('Approved discovery answers could not be verified after saving. No Jira items were sent.');
  return saved;
 }
 async repairApprovedRequirementHistory(current,local,binding,expectedActor,assertSelection){
  const actor=await this.actor();
  if(!expectedActor||actor!==expectedActor||typeof assertSelection!=='function')
   throw Error('Verified publication host required.');
  const live=await this.readForDraftRecovery(current.pageId);
  if(!live.identityRecovery||live.revision!==current.revision||
     live.storageHash!==current.storageHash||live.state.jiraPlanApproval?.binding!==binding)
   throw Error('Shared Jira approval changed; reopen the current draft.');
  const next=repairApprovedRequirements(live.state,local,actor);
  event(next,actor,'recover-approved-requirement-history');
  if(await this.actor()!==actor)throw Error('Verified account changed before history repair.');
  assertSelection();
  await this.updatePage({pageId:live.pageId,title:titleFor(this.projectId,next.id),bodyHtml:updatedBody(live,next),version:live.revision});
  const matches=row=>!row.identityRecovery&&!row.decisionRecovery&&samePersistedState(row.state,next);
  const saved=await this.readAfterSave(live.pageId,live.revision+1,id=>this.readForDraftRecovery(id),matches);
  if(saved.revision!==live.revision+1||!matches(saved))
   throw Object.assign(Error('Approved requirement history repair could not be verified. No Jira items were sent.'),{repairReadback:{
    expectedRevision:live.revision+1,actualRevision:saved.revision,
    identityRecovery:saved.identityRecovery===true,decisionRecovery:saved.decisionRecovery===true,
    contentMatches:samePersistedState(saved.state,next)
   }});
  return saved;
 }
 async syncPreparation(pageId,revision,{actions,sourceChecksum,preparePlan=true}={},expectedActor=''){
  const actor=await this.actor();
  if(!expectedActor||actor!==expectedActor)throw Error('Verified BR owner required for synchronization.');
  const current=await this.read(pageId);
  if(current.revision!==revision||current.state.source?.checksum!==sourceChecksum)throw Error('Remote BR changed. Local preparation retained; reopen the current revision before synchronization.');
  let next=applyPreparation(current.state,actor,actions);
  if(preparePlan&&next.requirements.length&&!next.jiraPlan){
   const plan=jiraPreview.prepare(next);
   if(plan.assessment.eligible)next=change(next,actor,'prepare-jira',{binding:plan.binding});
  }
  validate(next,this.projectId,current.state.id);
  if(await this.actor()!==actor)throw Error('Verified account changed before BR synchronization.');
  await this.updatePage({pageId:current.pageId,title:titleFor(this.projectId,next.id),bodyHtml:updatedBody(current,next),version:current.revision});
  const saved=await this.readAfterSave(current.pageId,current.revision+1);
  if(saved.revision!==current.revision+1||!samePersistedState(saved.state,next))throw Error('Local BR synchronization could not be verified. Checkpoint retained.');
  return saved;
 }
 async save(pageId,revision,action,payload={},expectedActor='',{canWrite=()=>true}={}){
  const actor=await this.actor();
  if(expectedActor&&actor!==expectedActor)throw Error('Verified account changed during the BR operation.');
  const current=await this.read(pageId);
  if(current.revision!==revision)throw Error('This BR changed. Reopen its latest revision; other BRs are unaffected.');
  if(action==='auto-archive-empty'&&(await this.attachments(pageId)).length)throw Error('Source attachments exist; empty BR cleanup skipped.');
  const next=change(current.state,actor,action,payload);
  validate(next,this.projectId,current.state.id);
  if(await this.actor()!==actor)throw Error('Verified account changed before saving the BR.');
  if(!canWrite())return null;
  await this.updatePage({pageId:current.pageId,title:titleFor(this.projectId,next.id),bodyHtml:updatedBody(current,next),version:current.revision,emptyOnly:action==='auto-archive-empty'});
  const saved=await this.readAfterSave(pageId,current.revision+1);
  if(['auto-archive-empty','archive-overview','archive-published-deleted'].includes(action)&&(saved.revision<=current.revision||saved.state.id!==current.state.id||saved.state.archivedBy!==actor||!saved.state.archivedAt))throw Error('Draft removal could not be verified. Refresh Business Requirements.');
  const grillSave=action.startsWith('grill-');
  if((grillSave||['transfer','begin-transfer-acceptance','accept','reject','cancel'].includes(action))&&(saved.revision!==current.revision+1||!samePersistedState(saved.state,next)))throw Error((grillSave?'Grill checkpoint':'Ownership change')+' could not be verified. Reopen the BR before retrying.');
  if(action==='record-jira-preflight'&&(saved.revision<=current.revision||saved.state.publicationIntent?.fingerprint!==next.publicationIntent.fingerprint))throw Error('Saved Jira preparation could not be verified. Reopen the BR before retrying.');
  return saved;
 }
 // Host-only journal persistence. Historical journals still require canonical
 // shared reservations. New local journals wait for Jira-assigned keys.
 async startPublicationJournal(pageId,revision,{expectedActor,verifyReservations}={}){
  const actor=await this.actor();
  if(!expectedActor||actor!==expectedActor||!this.local&&typeof verifyReservations!=='function')throw Error('Verified publication host required.');
  const current=await this.read(pageId);
  if(current.revision!==revision)throw Error('This BR changed before journal initialization.');
  assertWritable(current.state,actor);
  require('./ba-independent-reconciliation').assertCreateAllowed(current.state);
  const intent=publicationIntent.validate(current.state,current.state.publicationIntent);
  const checked=Date.parse(intent.checkedAt);
  if(checked>Date.now()+5000||Date.now()-checked>300000)throw Error('Refresh live Jira preflight before initializing the journal.');
  const roots=intent.items.filter(i=>i.kind==='Epic').map(i=>i.path);
  const assignments=this.local?[]:await verifyReservations({intent:structuredClone(intent),roots,actor});
  const next=structuredClone(current.state);
  next.publicationJournal=writeJournal.start(intent,assignments,{jiraAssigned:this.local});
  event(next,actor,'initialize-publication-journal');
  return this.persistPublicationJournal(current,next,actor);
 }
 async advancePublicationJournal(pageId,revision,{expectedActor,action,path,attemptId,verifyIssue,observedKey,observedStatus}={}){
  const actor=await this.actor();
  if(!expectedActor||actor!==expectedActor)throw Error('Verified publication host required.');
  const current=await this.read(pageId);
  if(current.revision!==revision||current.state.ownerId!==actor||current.state.transfer||current.state.archivedAt||!current.state.publicationJournal)throw Error('Publication journal ownership or revision changed.');
  const journal=writeJournal.validate(current.state.publicationIntent,current.state.publicationJournal);
  let evidence;
  if(action==='confirm'||action==='authorize-legacy-retry'){
   if(typeof verifyIssue!=='function')throw Error('Independent Jira issue verification required.');
   evidence=await verifyIssue({journal:structuredClone(journal),path,attemptId});
  }
  const next=structuredClone(current.state);
  next.publicationJournal=writeJournal.transition(journal,{action,path,actor,attemptId,evidence,observedKey,observedStatus});
  event(next,actor,'publication-journal-'+action,{path,...(action==='authorize-legacy-retry'?{priorAttemptId:attemptId,brId:evidence.brId,reason:'owner-authorized legacy replay after complete visible inventory'}:{})});
  return this.persistPublicationJournal(current,next,actor);
 }
 async persistPublicationJournal(current,next,actor){
  validate(next,this.projectId,current.state.id);
  if(await this.actor()!==actor)throw Error('Verified account changed before saving publication journal.');
  await this.updatePage({pageId:current.pageId,title:titleFor(this.projectId,next.id),bodyHtml:updatedBody(current,next),version:current.revision});
  const saved=await this.read(current.pageId);
  if(await this.actor()!==actor||saved.revision<=current.revision||saved.state.ownerId!==actor||
   JSON.stringify(saved.state.publicationJournal)!==JSON.stringify(next.publicationJournal))
   throw Error('Publication journal write could not be verified; do not issue a Jira write.');
  return saved;
 }
 // Merge a single manual answer only when the source and original answer
 // are unchanged and no concurrent review or generation could be invalidated.
 // All AI/bulk updates still require an exact page revision.
 async editAnswer(pageId,baseRevision,{key,value,previousValue,sourceChecksum,sourceHistoryLength,baseUnreviewed=false}={},expectedActor=''){
  if(!QUESTIONS.some(([id])=>id===key)||typeof value!=='string'||typeof previousValue!=='string'||!SHA.test(sourceChecksum)||!Number.isSafeInteger(sourceHistoryLength)||sourceHistoryLength<0||!Number.isSafeInteger(baseRevision)||baseRevision<1)throw Error('Invalid discovery edit.');
  const actor=await this.actor();
  if(!expectedActor||actor!==expectedActor)throw Error('Verified account changed while editing discovery.');
  const row=await this.read(pageId);
  assertWritable(row.state,actor);
  if(row.revision<baseRevision||row.state.source?.checksum!==sourceChecksum||(row.state.sourceHistory||[]).length!==sourceHistoryLength||row.state.answers[key]!==previousValue)throw Error('Source or selected answer changed. Reopen this BR before editing.');
  if(row.revision!==baseRevision&&(!baseUnreviewed||row.state.review||row.state.requirements.length))throw Error('Discovery review or BR revision changed. Reopen this BR before editing.');
  if(value.trim()===previousValue)return row;
  return this.save(pageId,row.revision,'discovery',{answers:{...row.state.answers,[key]:value}},actor);
 }
 // Explicit in-place migration only: no copy or delete and no automatic
 // reassignment of legacy records. The original page/version history and
 // attachments are retained. The caller must confirm the project mapping.
 async migrateFrom(legacy,pageId,revision,{confirmed=false,expectedActor=''}={}){
  if(!confirmed||!expectedActor||legacy.spaceId!==this.spaceId||legacy.projectId===this.projectId||!this.projectId.startsWith('shared-')||legacy.projectId.startsWith('shared-'))throw Error('Confirmed legacy project mapping is required.');
  const actor=await this.actor();
  if(actor!==expectedActor||actor!==await legacy.actor())throw Error('Verified account changed during migration.');
  const row=await legacy.read(pageId);
  if(row.revision!==revision)throw Error('Legacy draft changed before migration.');
  assertWritable(row.state,actor);
  const targetTitle=titleFor(this.projectId,row.state.id);
  const pages=await this.listPages(this.spaceId);
  if(pages.some(p=>String(p.title)===targetTitle))throw Error('A shared draft with this identity already exists; no migration attempted.');
  const state={...structuredClone(row.state),projectId:this.projectId,migratedFrom:legacy.projectId};
  clearJiraPlan(state);
  event(state,actor,'migrate-local-namespace',{from:legacy.projectId,to:this.projectId});
  validate(state,this.projectId,state.id);
  if(await this.actor()!==actor)throw Error('Account changed before migration.');
  await this.updatePage({pageId:row.pageId,title:targetTitle,bodyHtml:updatedBody(row,state),version:row.revision});
  const migrated=await this.read(row.pageId);
  if(migrated.state.ownerId!==actor||migrated.state.id!==row.state.id||migrated.revision<=row.revision)throw Error('Migration could not be verified; reopen the shared list before retrying.');
  return migrated;
 }
 async attach(pageId,revision,filename,bytes,expectedActor='',{replace=false}={}){
  const actor=await this.actor();if(expectedActor&&actor!==expectedActor)throw Error('Verified account changed during source selection.');
  const row=await this.read(pageId);
  if(row.revision!==revision)throw Error('This BR changed before source upload.');
  assertWritable(row.state,actor);
  if(row.state.source&&!replace)throw Error('This BR already has a source.');
  if(replace&&!row.state.source)throw Error('Upload a source first.');
  const name=path.basename(String(filename||'')),ext=require('./ba-document-formats').sourceExtension(name);
  if(!name||!Buffer.isBuffer(bytes)||bytes.length<10||bytes.length>12*1024*1024||name.length>220)throw Error('Select a nonempty document of 12 MB or less.');
  const checksum=digest(bytes),attachment='source-'+checksum+ext;
  if(replace&&row.state.source.checksum===checksum)throw Error('The replacement has identical bytes; existing BR is unchanged.');
  const matches=(await this.attachments(pageId)).filter(x=>x.title===attachment);
  if(matches.length>1)throw Error('Duplicate source attachment; inspect this BR only.');
  const entry=matches[0]||await this.upload(pageId,attachment,bytes);
  const verified=await this.download(pageId,entry,checksum);
  if(!Buffer.isBuffer(verified)||!verified.equals(bytes))throw Error('Source bytes could not be verified.');
  return this.save(pageId,revision,replace?'replace-source':'upload',{source:{name,checksum,attachment}},actor);
 }
 async original(row){
  await this.actor();
  const current=await this.read(row.pageId);
  if(current.revision!==row.revision)throw Error('BR changed before source read.');
  const source=current.state.source;
  if(!source)throw Error('Upload a source document first.');
  const matches=(await this.attachments(row.pageId)).filter(x=>x.title===source.attachment);
  if(matches.length!==1)throw Error('Verified source attachment is missing or duplicated.');
  const bytes=await this.download(row.pageId,matches[0],source.checksum);
  if(!Buffer.isBuffer(bytes)||digest(bytes)!==source.checksum)throw Error('Source checksum mismatch.');
  return bytes;
 }
}
module.exports={canRecoverUnpublishedHistory,recoverUnpublishedHistory,CycleStore,validateDraft,applyPreparation,blank,body,decode,change,status,progress,assertWritable,assertDraftSyncCompatible,assertRequirementRecovery,repairApprovedRequirements,repairApprovedAnswers,sourceReplacementAllowed,overviewRemovalBlocker,answersOf,titleFor,prefix,sharedProjectId};

