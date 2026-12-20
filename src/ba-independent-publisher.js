'use strict';
// Journal each create and its returned key before verification. Isolate ambiguous writes from independent BRs.
const crypto=require('node:crypto');
const preview=require('./ba-independent-jira-preview');
const preflight=require('./ba-independent-jira-preflight');
const intentModule=require('./ba-independent-publication-intent');
const journalModule=require('./ba-independent-write-journal');
const fieldPlanner=require('./jira-field-preflight');
const remote=require('./remote-actions');
const hash=v=>crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');
// Retry only transient read/CAS failures; an ambiguous Jira create must never be retried.
function retryable(error){const message=String(error?.message||error);return !/uncertain|durable journal|reconcil|not provisioned|permission|blocker|identity|changed since preflight/i.test(message)&&(/HTTP (?:409|412|429|502|503|504)\b|version conflict|ETIMEDOUT|ECONNRESET|EAI_AGAIN|fetch failed|timeout|timed out|Refresh (?:the )?live Jira preflight/i.test(message));}
async function retryPublication({run,read,check=()=>{},delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))}){
 for(let attempt=0;;attempt++){
  check();try{return await run();}catch(error){
   if(attempt>=2||!retryable(error))throw error;
   // The recovery read is also remote. Retry a transient read failure, but
   // do not rerun the publisher without first checking the durable journal.
   let current;
   for(let probe=0;probe<3;probe++){
    check();
    try{current=await read();break;}catch(readError){
     if(probe===2||!retryable(readError))throw readError;
     await delay(1000*(probe+1));
    }
   }
   if(current.state.publicationJournal?.items.some(i=>['in-flight','uncertain'].includes(i.status)))throw error;
   await delay(1000*(attempt+1));check();
  }
 }
}
// The uploaded document is the approval authority; generation and publication remain separate.
function publicationLabels(item,state){
 const labels=item.roleLabel?[item.roleLabel]:[];
 if(item.kind==='Epic'&&item.parent===null&&state.source&&state.requirements?.some(r=>r.id===item.path))labels.push('atgv-br-approved');
 return labels;
}
const complete=s=>!!s.publicationJournal?.items?.length&&s.publicationJournal.items.every(i=>i.status==='confirmed');
function completedRequirements(s){
 const j=s.publicationJournal;
 if(!j?.items?.length)return [];
 return journalModule.rootIdentities(j).filter(a=>j.items.some(i=>i.path===a.root)&&j.items.filter(i=>i.path===a.root||i.path.startsWith(a.root+'/')).every(i=>i.status==='confirmed')).map(a=>({id:a.brId,title:s.requirements.find(r=>r.id===a.root)?.title||a.brId,key:j.items.find(i=>i.path===a.root).key}));
}
function blockedByCheckpoint(item,items,blocked){
 return item.status==='in-flight'||item.status==='uncertain'||blocked.has(item.path)||!!(item.parent&&items.find(i=>i.path===item.parent)?.status!=='confirmed');
}
// Only an explicit rejection of the create endpoint (not a verification GET,
// transport failure or server error) proves the current request failed.
function rejectedCreate(error){return [400,401,403,404,422,429].includes(error?.status)&&/^HTTP \d{3} from [^ ]+ POST \/rest\/api\/3\/issue(?=[:\s]|$)/.test(String(error.message||''));}
// Merge a single checkpoint transition onto a fresh revision only when the
// immutable publication intent, reservation and prior row are unchanged.
async function persistCheckpoint({store,row,actor,transition,verify=async()=>{}}){
 const initial=row.state.publicationJournal,prior=initial.items.find(i=>i.path===transition.path);
 const unchanged=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 const sameScope=j=>j&&['schema','actor','projectId','projectKey','binding','fingerprint','assignments'].every(k=>unchanged(j[k],initial[k]));
 const already=current=>{
  if(!current)return false;
  if(transition.action==='begin')return current.status==='in-flight'&&current.attemptId===transition.attemptId&&!current.observedKey;
  if(transition.action==='record-response')return current.attemptId===transition.attemptId&&(current.observedKey===transition.observedKey||current.status==='confirmed'&&current.key===transition.observedKey);
  if(transition.action==='confirm')return current.status==='confirmed'&&current.attemptId===transition.attemptId;
  if(transition.action==='uncertain')return current.status==='uncertain'&&current.attemptId===transition.attemptId;
  return false;
 };
 for(let n=0;n<3;n++){
  try{return await store.advancePublicationJournal(row.pageId,row.revision,{expectedActor:actor,...transition});}
  catch(error){
   if(n===2||!(/version conflict|revision changed|journal write could not be verified|HTTP (409|412|502|503|504)\b|timeout|timed out|ECONNRESET|ETIMEDOUT|fetch failed/i.test(String(error.message||error))))throw error;
   await verify();const fresh=await store.read(row.pageId);
   const j=fresh.state.publicationJournal,current=j?.items?.find(i=>i.path===transition.path);
   if(fresh.state.ownerId!==actor||fresh.state.transfer||fresh.state.archivedAt||!sameScope(j))throw error;
   if(already(current))return fresh;
   if(!unchanged(current,prior))throw error;
   row=fresh;
  }
 }
}
async function publish({row,store,actor,config,token,site,auth,projectId,projectKey,jiraAssigned=false,reserve,verifyReservations,request,guard,check=()=>{},onProgress=()=>{},onPhase=async()=>{},onCheckpoint=async()=>{},loadMetadata=remote.jiraIssueFieldMetadata,createIssue=remote.jiraCreateIssue,inspect=preflight.inspect,readMarkers=preflight.readMarkers,readReservedRootCandidates=preflight.readReservedRootCandidates,scanLegacyRoot=preflight.scanLegacyRoot,scanLegacyChild=preflight.scanLegacyChild}){
 const verify=async()=>{check();await guard();check();};
 await onPhase('Verify BR ownership');
 await verify();
 if(row.state.ownerId!==actor||row.state.archivedAt||row.state.transfer)throw Error('Only the current BR owner may publish.');
 if(complete(row.state))return row;
 require('./ba-independent-reconciliation').assertCreateAllowed(row.state);
 if(!row.state.publicationJournal){
  await onPhase('Prepare and approve Jira plan');
  const plan=preview.prepare(row.state);
  if(!plan.assessment.eligible)throw Error('Jira preview contains validation blockers.');
  if(row.state.jiraPlan?.binding!==plan.binding)row=await store.save(row.pageId,row.revision,'prepare-jira',{binding:plan.binding},actor);
  if(row.state.jiraPlanApproval?.binding!==plan.binding)row=await store.save(row.pageId,row.revision,'approve-jira-plan',{binding:plan.binding,warningsAccepted:true},actor);
  if(jiraAssigned&&row.state.publicationIntent&&Date.now()-Date.parse(row.state.publicationIntent.checkedAt)>300000)
   row=await store.save(row.pageId,row.revision,'clear-jira-preflight',{},actor);
  if(row.state.publicationIntent){
   await onPhase('Verify saved Jira preflight');
   const savedIntent=intentModule.validate(row.state,row.state.publicationIntent);
   if(savedIntent.projectId!==projectId||savedIntent.projectKey!==projectKey||savedIntent.actor!==actor)
    throw Error('Publication target changed. The saved Jira preflight was not replaced.');
   await verify();
  }else{
   await verify();
   await onPhase('Live Jira field and permission preflight');
   const report=await inspect({state:row.state,config,token,projectId,expectedActor:actor,jiraAssigned,request,check});
   if(!report.checksPassed)throw Error('Jira field mapping or publication blocked: '+report.errors.slice(0,5).map(x=>x.problem).join('; '));
   await verify();
   await onPhase('Persist Jira preflight evidence');
   row=await store.save(row.pageId,row.revision,'record-jira-preflight',{report},actor);
  }
  let verifyAssignment;
  if(!jiraAssigned){
   await onPhase('Reserve shared BR numbers');
   const assignments=await reserve(row);await verify();
   verifyAssignment=async({roots})=>{
    await verify();const canonical=await verifyReservations(roots);
    if(JSON.stringify(canonical)!==JSON.stringify(assignments))throw Error('Shared BR reservations changed.');
    return canonical;
   };
  }
  await onPhase('Initialize durable publication journal');
  row=await store.startPublicationJournal(row.pageId,row.revision,{expectedActor:actor,verifyReservations:verifyAssignment});
 }
 await onPhase(jiraAssigned?'Validate saved local Jira journal':'Validate saved journal and reservations');
 await onCheckpoint(row);
 const checkpoint=async transition=>{row=await persistCheckpoint({store,row,actor,transition,verify});await onCheckpoint(row);return row;};
 const state=row.state,intent=intentModule.validate(state,state.publicationIntent),journal=journalModule.validate(intent,state.publicationJournal);
 if(intent.projectId!==projectId||intent.projectKey!==projectKey||intent.actor!==actor)throw Error('Publication target changed.');
 // An attempted create is reconciled by independently verified marker identity below; never blindly retry.
 if((journal.schema===2)!==jiraAssigned)throw Error('Saved Jira journal uses a different publication mode.');
 if(!jiraAssigned){
  const canonical=await verifyReservations(journal.assignments.map(a=>a.root));
  if(JSON.stringify(canonical)!==JSON.stringify(journal.assignments))throw Error('Shared BR reservations no longer match the journal.');
 }
 await verify();
 await onPhase('Recheck Jira identity and permissions');
 const [me,project,permissions]=await Promise.all([
  request(site+'/rest/api/3/myself',auth),request(site+'/rest/api/3/project/'+encodeURIComponent(projectKey),auth),
  request(site+'/rest/api/3/mypermissions?projectKey='+encodeURIComponent(projectKey)+'&permissions=BROWSE_PROJECTS%2CCREATE_ISSUES',auth)
 ]);
 if(me?.accountId!==actor||String(project?.id)!==projectId||project?.key!==projectKey||['BROWSE_PROJECTS','CREATE_ISSUES'].some(p=>permissions?.permissions?.[p]?.havePermission!==true))throw Error('Jira identity, project or permissions could not be verified.');
 await onPhase('Validate Jira create-field mappings');
 const plan=preview.prepare(state),cache=new Map(),payloads=new Map(),blocked=new Map();
 // Validate all mapped payloads before the first Jira create, including AC/DoD.
 for(let index=0;index<plan.items.length;index++){
  await verify();const item=plan.items[index],prepared=intent.items[index];
  if(journal.items[index].status!=='pending')continue;
  if(!preview.isBAPlanItem(item)){
   blocked.set(item.path,'outside BA scope; no new Jira issue will be created');
   continue;
  }
  if(!cache.has(prepared.issueTypeId))cache.set(prepared.issueTypeId,await loadMetadata(config,token,{issueTypeId:prepared.issueTypeId}));
  const metadata=cache.get(prepared.issueTypeId),root=state.requirements.find(r=>item.path===r.id||item.path.startsWith(r.id+'/'));
  const assigned=journal.assignments.find(a=>a.root===root?.id);
  if(!root||!jiraAssigned&&!assigned)throw Error('Missing canonical BR identity.');
  const fp=fieldPlanner.planFields(item,metadata,{approvedBR:root,discoveryAnswers:state.answers,jiraAssigned,automaticGeneralization:state.automaticGeneralization===true});
  const fields=fp.fields.map(f=>({id:f.id,name:f.name,required:f.required,status:f.status,display:f.display}));
  if(fp.blocking.length||hash([fp.schema,fields])!==prepared.fieldSchemaHash)throw Error('Jira field metadata or values changed since preflight.');
  const translated=jiraAssigned?item:{...item,path:item.path.replace(root.id,assigned.brId),title:item.title.replaceAll(root.id,assigned.brId),description:item.description.replaceAll(root.id,assigned.brId)};
  const mapped=fieldPlanner.planFields(translated,metadata,{approvedBR:root,discoveryAnswers:state.answers,jiraAssigned,automaticGeneralization:state.automaticGeneralization===true});
  if(mapped.blocking.length||translated.title.length>254)throw Error('Published BR number or fields could not be mapped.');
  remote.safeExtraFields(mapped.extraFields,metadata);
  payloads.set(item.path,{summary:translated.title,description:mapped.description,issueType:prepared.issueType,
   issueTypes:[{id:prepared.issueTypeId,name:prepared.issueType,subtask:prepared.subtask}],marker:item.marker,
   extraLabels:publicationLabels(item,state),extraFields:mapped.extraFields,fieldMetadata:metadata});
 }
 const verifyIssue=async(key,entry,parentKey)=>{
  await verify();
  if(!new RegExp('^'+projectKey+'-[1-9][0-9]*$').test(String(key)))throw Error('Invalid Jira issue key returned.');
  const issue=await request(site+'/rest/api/3/issue/'+encodeURIComponent(key)+'?fields=project,issuetype,parent,labels,reporter',auth);
  await verify();const f=issue?.fields,markers=Array.isArray(f?.labels)?f.labels.filter(x=>/^atgv-[a-f0-9]{24}$/.test(x)):[];
  if(issue?.key!==key||String(f?.project?.id)!==projectId||f?.project?.key!==projectKey||String(f?.issuetype?.id)!==entry.issueTypeId||f?.reporter?.accountId!==actor||String(f?.parent?.key||'')!==parentKey||markers.length!==1||markers[0]!==entry.marker)throw Error('Jira issue identity could not be independently verified.');
  const expectedRole=plan.items.find(item=>item.path===entry.path)?.roleLabel;
  if(expectedRole){
   const roleLabels=(f.labels||[]).filter(label=>typeof label==='string'&&/^atgv-role-/i.test(label));
   if(roleLabels.length!==1||roleLabels[0]!==expectedRole)throw Error('Jira responsible role could not be independently verified for '+key+'.');
  }
  return {verified:true,attemptId:entry.attemptId,projectId,reporterId:actor,issueTypeId:entry.issueTypeId,key,markers,parentKey};
 };
 onProgress(completedRequirements(row.state).length,row.state.requirements.length);
 await onPhase('Check existing Jira markers');
 const unresolved=journal.items.filter(i=>['in-flight','uncertain'].includes(i.status));
 if(unresolved.length){
  const found=await readMarkers({request,site,auth,projectKey,projectId,markers:unresolved.map(i=>i.marker),check});
  for(const entry of unresolved){
   await verify();const matches=found.get(entry.marker)||[];
   let candidate=matches.length===1?matches[0].key:matches.length===0?entry.observedKey:'';
   if(!candidate&&matches.length===0&&!entry.observedKey&&!entry.parent){
    const assigned=journal.assignments.find(a=>a.root===entry.path),logical=plan.items.find(i=>i.path===entry.path);
    if(assigned&&logical){
     const alternatives=await readReservedRootCandidates({request,site,auth,projectKey,projectId,brId:assigned.brId,summary:logical.title.replaceAll(entry.path,assigned.brId),check});
     if(alternatives.length===1)candidate=alternatives[0].key;
     if(alternatives.length>1){blocked.set(entry.path,'multiple reserved BR summary matches');continue;}
     if(!candidate){
      const inventory=await scanLegacyRoot({request,site,auth,projectKey,projectId,brId:assigned.brId,entry,check});
      if(inventory.length===1&&inventory[0].markerMatch)candidate=inventory[0].key;
      else if(inventory.length){blocked.set(entry.path,'reserved BR identity candidate requires review: '+inventory.map(i=>i.key).slice(0,5).join(', '));continue;}
     }
    }
   }
   const parent=entry.parent?row.state.publicationJournal.items.find(i=>i.path===entry.parent):null;
   if(entry.parent&&parent?.status!=='confirmed'){blocked.set(entry.path,'parent Jira identity not confirmed');continue;}
   if(!candidate&&matches.length===0&&!entry.observedKey&&parent){
    const assigned=journal.assignments.find(a=>entry.path.startsWith(a.root+'/')),logical=plan.items.find(i=>i.path===entry.path);
    if(assigned&&logical){
     const inventory=await scanLegacyChild({request,site,auth,projectKey,projectId,parentKey:parent.key,summary:logical.title.replaceAll(assigned.root,assigned.brId),entry,check});
     const marked=inventory.filter(i=>i.markerMatch);
     if(marked.length===1)candidate=marked[0].key;
     else if(marked.length>1||inventory.length>1){blocked.set(entry.path,'multiple child Jira identity candidates');continue;}
     else if(inventory.length===1)candidate=inventory[0].key;
    }
   }
   if(!candidate||(entry.observedKey&&candidate!==entry.observedKey)){blocked.set(entry.path,matches.length>1?'multiple marker matches':'no verified Jira identity; no safe replay evidence');continue;}
   const parentKey=parent?.key||'';
   let evidence;
   try{evidence=await verifyIssue(candidate,entry,parentKey);}catch(error){check();if(error?.status===404||/could not be independently verified/.test(String(error.message||error))){blocked.set(entry.path,'Jira identity unavailable or changed');continue;}throw error;}
   await checkpoint({action:'confirm',path:entry.path,attemptId:entry.attemptId,verifyIssue:()=>evidence});
   onProgress(completedRequirements(row.state).length,row.state.requirements.length);
  }
 }
 const pending=row.state.publicationJournal.items.filter(i=>i.status==='pending');
 if(pending.some(i=>!blocked.has(i.path))){
  const eligible=pending.filter(i=>!blocked.has(i.path));
  const matches=await readMarkers({request,site,auth,projectKey,projectId,markers:eligible.map(i=>i.marker),check});
  for(const i of eligible)if(matches.get(i.marker)?.length)blocked.set(i.path,'existing Jira marker requires reconciliation');
 }
 await onPhase('Create and independently verify Jira issues');
 for(const initial of journal.items){
  await verify();
  const current=row.state.publicationJournal.items.find(i=>i.path===initial.path),parentKey=current.parent?row.state.publicationJournal.items.find(i=>i.path===current.parent)?.key:'';
  if(current.status==='confirmed')continue;
  if(blockedByCheckpoint(current,row.state.publicationJournal.items,blocked))continue;
  const attemptId=crypto.randomUUID(),path=current.path;
  // Verify before reserving the write slot as well as after; a failure
  // in the post-reservation guard is provably pre-send in this invocation.
  await verify();
  await checkpoint({action:'begin',path,attemptId});
  let result;
  try{await verify();}catch(error){
   // If the guard itself lost ownership, CAS may reject the reset; leaving
   // the checkpoint uncertain is safer than overwriting the new owner.
   await checkpoint({action:'not-sent',path,attemptId});
   throw error;
  }
  try{
   result=await createIssue(config,token,{...payloads.get(path),parentKey:parentKey||undefined});
  }catch(error){
   const rejected=rejectedCreate(error);
   await checkpoint({action:rejected?'rejected':'uncertain',path,attemptId,observedStatus:rejected?error.status:undefined});
   check();
   if(!rejected||[401,403,429].includes(error.status))throw Error('Jira publication checkpoint saved: '+String(error.message||error));
   blocked.set(path,'Jira rejected create: '+String(error.message||error).slice(0,300));continue;
  }
  // Persist the response key before the independent GET; a search-index lag
  // must not lose the only durable handle on an acknowledged create.
  await checkpoint({action:'record-response',path,attemptId,observedKey:result.key});
  try{
   await checkpoint({action:'confirm',path,attemptId,verifyIssue:({journal})=>verifyIssue(result.key,journal.items.find(i=>i.path===path),parentKey)});
  }catch(error){
   await checkpoint({action:'uncertain',path,attemptId});check();
   if(error?.status===404||/could not be independently verified/.test(String(error.message||error))){blocked.set(path,'created Jira key awaits verification');continue;}
   throw Error('Jira response key checkpoint saved: '+String(error.message||error));
  }
  onProgress(completedRequirements(row.state).length,row.state.requirements.length);
 }
 if(!complete(row.state)){const outstanding=row.state.publicationJournal.items.filter(i=>i.status!=='confirmed');throw Error('Publication checkpoint saved: '+completedRequirements(row.state).length+'/'+row.state.requirements.length+' BRs verified; '+outstanding.length+' items remaining; '+[...blocked].slice(0,3).map(([path,reason])=>path.split('/').slice(1).join('/')+': '+reason).join('; ')+'. Uncertain items and their descendants were not recreated. Open View publication recovery journal.'+(!jiraAssigned?' If no response key or Jira candidate exists, the BR owner may use the one-item recovery action after verifying the live inventory and acknowledging duplicate risk.':''));}
 return row;
}
// Explicit last resort for a legacy root or descendant with no saved response key.
// Negative searches are not proof of a failed write. The owner must separately
// acknowledge duplicate risk and confirm no other publication client is active.
async function authorizeLegacyRootRetry({row,store,actor,config,token,site,auth,projectId,projectKey,request,guard,verifyReservations,confirm,check=()=>{},scan=preflight.scanLegacyRoot,scanChild=preflight.scanLegacyChild,readMarkers=preflight.readMarkers}){
 await guard();check();
 const j=journalModule.validate(intentModule.validate(row.state,row.state.publicationIntent),row.state.publicationJournal);
 if(j.actor!==actor||j.projectId!==projectId||j.projectKey!==projectKey||row.state.ownerId!==actor||row.state.transfer||row.state.archivedAt)throw Error('Legacy recovery requires verified current ownership and project.');
 const entry=j.items.find(i=>['in-flight','uncertain'].includes(i.status)&&!i.observedKey&&(i.parent===null||j.items.some(p=>p.path===i.parent&&p.status==='confirmed')));
 if(!entry)throw Error('No unresolved Jira work item without a response key and with a verified parent, if required.');
 const assigned=j.assignments.find(a=>entry.path===a.root||entry.path.startsWith(a.root+'/'));
 const parentKey=entry.parent?j.items.find(i=>i.path===entry.parent)?.key:'';
 const logical=preview.prepare(row.state).items.find(i=>i.path===entry.path);
 if(!assigned||!logical||entry.parent&&!parentKey)throw Error('Missing reserved BR or parent identity.');
 const summary=logical.title.replaceAll(assigned.root,assigned.brId);
 const verify=async()=>{
  await guard();check();
  const canonical=await verifyReservations(j.assignments.map(a=>a.root));
  if(JSON.stringify(canonical)!==JSON.stringify(j.assignments))throw Error('Reserved BR numbers changed.');
  const [me,project,permissions]=await Promise.all([request(site+'/rest/api/3/myself',auth),request(site+'/rest/api/3/project/'+encodeURIComponent(projectKey),auth),request(site+'/rest/api/3/mypermissions?projectKey='+encodeURIComponent(projectKey)+'&permissions=BROWSE_PROJECTS%2CCREATE_ISSUES',auth)]);
  if(me?.accountId!==actor||String(project?.id)!==projectId||project?.key!==projectKey||['BROWSE_PROJECTS','CREATE_ISSUES'].some(p=>permissions?.permissions?.[p]?.havePermission!==true))throw Error('Legacy recovery permissions or identity changed.');
  const matches=await readMarkers({request,site,auth,projectKey,projectId,markers:[entry.marker],check});
  const candidates=entry.parent?await scanChild({request,site,auth,projectKey,projectId,parentKey,summary,entry,check}):await scan({request,site,auth,projectKey,projectId,brId:assigned.brId,entry,check});
  if(matches.get(entry.marker)?.length||candidates.length)throw Error('Existing Jira candidate found. Resume normal recovery; no replay authorized.');
 };
 await verify();
 if(!await confirm('No matching visible Jira issue was found for '+entry.path.replace(assigned.root,assigned.brId)+'. Jira search cannot prove the earlier creation failed. Confirm that no other ATGV client is publishing this BR and that you accept the residual duplicate risk of retrying this one unresolved item. Completed BRs will not be repeated.','Authorize one recovery retry'))return row;
 await verify();
 const fresh=await store.read(row.pageId);
 if(fresh.revision!==row.revision||JSON.stringify(fresh.state.publicationJournal)!==JSON.stringify(j))throw Error('Publication journal changed. Reopen the BR.');
 return store.advancePublicationJournal(row.pageId,row.revision,{expectedActor:actor,action:'authorize-legacy-retry',path:entry.path,attemptId:entry.attemptId,verifyIssue:async()=>{await verify();return {authorized:true,actor,attemptId:entry.attemptId,marker:entry.marker,brId:assigned.brId,parentKey};}});
}
module.exports={publicationLabels,publish,persistCheckpoint,authorizeLegacyRootRetry,complete,completedRequirements,retryable,retryPublication,blockedByCheckpoint,rejectedCreate};
