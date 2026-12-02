'use strict';
// Journal every remote create before sending it. Never retry an ambiguous write.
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
   const current=await read();
   if(current.state.publicationJournal?.items.some(i=>['in-flight','uncertain'].includes(i.status)))throw error;
   await delay(1000*(attempt+1));check();
  }
 }
}
const complete=s=>!!s.publicationJournal?.items?.length&&s.publicationJournal.items.every(i=>i.status==='confirmed');
function completedRequirements(s){
 const j=s.publicationJournal;
 if(!j?.items?.length)return [];
 return j.assignments.filter(a=>j.items.some(i=>i.path===a.root)&&j.items.filter(i=>i.path===a.root||i.path.startsWith(a.root+'/')).every(i=>i.status==='confirmed')).map(a=>({id:a.brId,title:s.requirements.find(r=>r.id===a.root)?.title||a.brId,key:j.items.find(i=>i.path===a.root).key}));
}
async function publish({row,store,actor,config,token,site,auth,projectId,projectKey,reserve,verifyReservations,request,guard,check=()=>{},onProgress=()=>{},onPhase=async()=>{},loadMetadata=remote.jiraIssueFieldMetadata,createIssue=remote.jiraCreateIssue,inspect=preflight.inspect,readMarkers=preflight.readMarkers}){
 const verify=async()=>{check();await guard();check();};
 await onPhase('Verify BR ownership');
 await verify();
 if(row.state.ownerId!==actor||row.state.archivedAt||row.state.transfer)throw Error('Only the current BR owner may publish.');
 if(complete(row.state))return row;
 if(!row.state.publicationJournal){
  await onPhase('Prepare and approve Jira plan');
  const plan=preview.prepare(row.state);
  if(!plan.assessment.eligible)throw Error('Jira preview contains validation blockers.');
  if(row.state.jiraPlan?.binding!==plan.binding)row=await store.save(row.pageId,row.revision,'prepare-jira',{binding:plan.binding},actor);
  if(row.state.jiraPlanApproval?.binding!==plan.binding)row=await store.save(row.pageId,row.revision,'approve-jira-plan',{binding:plan.binding,warningsAccepted:true},actor);
  await verify();
  await onPhase('Live Jira field and permission preflight');
  const report=await inspect({state:row.state,config,token,projectId,expectedActor:actor,request,check});
  if(!report.checksPassed)throw Error('Jira field mapping or publication blocked: '+report.errors.slice(0,5).map(x=>x.problem).join('; '));
  await verify();
  await onPhase('Persist Jira preflight evidence');
  row=await store.save(row.pageId,row.revision,'record-jira-preflight',{report},actor);
  await onPhase('Reserve shared BR numbers');
  const assignments=await reserve(row);await verify();
  await onPhase('Initialize durable publication journal');
  row=await store.startPublicationJournal(row.pageId,row.revision,{expectedActor:actor,verifyReservations:async({roots})=>{
   await verify();const canonical=await verifyReservations(roots);
   if(JSON.stringify(canonical)!==JSON.stringify(assignments))throw Error('Shared BR reservations changed.');
   return canonical;
  }});
 }
 await onPhase('Validate saved journal and reservations');
 const state=row.state,intent=intentModule.validate(state,state.publicationIntent),journal=journalModule.validate(intent,state.publicationJournal);
 if(intent.projectId!==projectId||intent.projectKey!==projectKey||intent.actor!==actor)throw Error('Publication target changed.');
 // An attempted create is reconciled by independently verified marker identity below; never blindly retry.
 const canonical=await verifyReservations(journal.assignments.map(a=>a.root));
 if(JSON.stringify(canonical)!==JSON.stringify(journal.assignments))throw Error('Shared BR reservations no longer match the journal.');
 await verify();
 await onPhase('Recheck Jira identity and permissions');
 const [me,project,permissions]=await Promise.all([
  request(site+'/rest/api/3/myself',auth),request(site+'/rest/api/3/project/'+encodeURIComponent(projectKey),auth),
  request(site+'/rest/api/3/mypermissions?projectKey='+encodeURIComponent(projectKey)+'&permissions=BROWSE_PROJECTS%2CCREATE_ISSUES',auth)
 ]);
 if(me?.accountId!==actor||String(project?.id)!==projectId||project?.key!==projectKey||['BROWSE_PROJECTS','CREATE_ISSUES'].some(p=>permissions?.permissions?.[p]?.havePermission!==true))throw Error('Jira identity, project or permissions could not be verified.');
 await onPhase('Validate Jira create-field mappings');
 const plan=preview.prepare(state),cache=new Map(),payloads=new Map();
 // Validate all mapped payloads before the first Jira create, including AC/DoD.
 for(let index=0;index<plan.items.length;index++){
  await verify();const item=plan.items[index],prepared=intent.items[index];
  if(journal.items[index].status==='confirmed')continue;
  if(!cache.has(prepared.issueTypeId))cache.set(prepared.issueTypeId,await loadMetadata(config,token,{issueTypeId:prepared.issueTypeId}));
  const metadata=cache.get(prepared.issueTypeId),root=state.requirements.find(r=>item.path===r.id||item.path.startsWith(r.id+'/'));
  const assigned=journal.assignments.find(a=>a.root===root?.id);
  if(!root||!assigned)throw Error('Missing canonical BR number.');
  const fp=fieldPlanner.planFields(item,metadata,{approvedBR:root,discoveryAnswers:state.answers,automaticGeneralization:state.automaticGeneralization===true});
  const fields=fp.fields.map(f=>({id:f.id,name:f.name,required:f.required,status:f.status,display:f.display}));
  if(fp.blocking.length||hash([fp.schema,fields])!==prepared.fieldSchemaHash)throw Error('Jira field metadata or values changed since preflight.');
  const translated={...item,path:item.path.replace(root.id,assigned.brId),title:item.title.replaceAll(root.id,assigned.brId),description:item.description.replaceAll(root.id,assigned.brId)};
  const mapped=fieldPlanner.planFields(translated,metadata,{approvedBR:root,discoveryAnswers:state.answers,automaticGeneralization:state.automaticGeneralization===true});
  if(mapped.blocking.length||translated.title.length>254)throw Error('Published BR number or fields could not be mapped.');
  remote.safeExtraFields(mapped.extraFields,metadata);
  payloads.set(item.path,{summary:translated.title,description:mapped.description,issueType:prepared.issueType,
   issueTypes:[{id:prepared.issueTypeId,name:prepared.issueType,subtask:prepared.subtask}],marker:item.marker,
   extraLabels:item.roleLabel?[item.roleLabel]:[],extraFields:mapped.extraFields,fieldMetadata:metadata});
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
   if(matches.length!==1)throw Error('Uncertain Jira write '+entry.path+' has no unique verified marker; no duplicate will be created.');
   const parentKey=entry.parent?row.state.publicationJournal.items.find(i=>i.path===entry.parent)?.key:'';
   row=await store.advancePublicationJournal(row.pageId,row.revision,{expectedActor:actor,action:'confirm',path:entry.path,attemptId:entry.attemptId,verifyIssue:()=>verifyIssue(matches[0].key,entry,parentKey)});
  }
 }
 const pending=row.state.publicationJournal.items.filter(i=>i.status==='pending');
 if(pending.length){
  const matches=await readMarkers({request,site,auth,projectKey,projectId,markers:pending.map(i=>i.marker),check});
  if(pending.some(i=>matches.get(i.marker)?.length))throw Error('An existing marker requires reconciliation before publication.');
 }
 await onPhase('Create and independently verify Jira issues');
 for(const initial of journal.items){
  await verify();
  const current=row.state.publicationJournal.items.find(i=>i.path===initial.path),parentKey=current.parent?row.state.publicationJournal.items.find(i=>i.path===current.parent)?.key:'';
  if(current.parent&&!parentKey)throw Error('Parent Jira issue not verified.');
  if(current.status==='confirmed')continue;
  const attemptId=crypto.randomUUID(),path=current.path;
  row=await store.advancePublicationJournal(row.pageId,row.revision,{expectedActor:actor,action:'begin',path,attemptId});
  try{
   await verify();
   const result=await createIssue(config,token,{...payloads.get(path),parentKey:parentKey||undefined});
   row=await store.advancePublicationJournal(row.pageId,row.revision,{expectedActor:actor,action:'confirm',path,attemptId,verifyIssue:({journal})=>verifyIssue(result.key,journal.items.find(i=>i.path===path),parentKey)});
  }catch(error){
   try{await store.advancePublicationJournal(row.pageId,row.revision,{expectedActor:actor,action:'uncertain',path,attemptId});}catch{}
   throw Error('Jira publication stopped; inspect the durable journal before retrying: '+String(error.message||error));
  }
  onProgress(completedRequirements(row.state).length,row.state.requirements.length);
 }
 if(!complete(row.state))throw Error('Publication is not fully verified.');
 return row;
}
module.exports={publish,complete,completedRequirements,retryable,retryPublication};
