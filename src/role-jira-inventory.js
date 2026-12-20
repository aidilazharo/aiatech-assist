'use strict';
const ownership = require('./br-ownership');
// Shared parent rows are navigation only. Role-task ownership is separate.
const {ROLES}=require('./my-work-role-prompts');
const {roleFromType,resolveIssueRole}=require('../media/ba-jira-epics');
const {roleLabel}=require('./jira-role-routing');
// Published Jira approval is a read-access fact, not an assignment or
// permission to edit an unpublished local revision.
function isBrRootType(type){return /^(?:epic|br|business requirements?)$/i.test(String(type||'').trim());}
function publishedRoots(issues,register,{projectKey='',verifyMarker=()=>false,independentRoots=[]}={}){
 const prefix=String(projectKey||'').toUpperCase();
 if(!/^[A-Z][A-Z0-9_]{0,19}$/.test(prefix))return [];
 const live=new Map((issues||[]).filter(x=>typeof x.key==='string'&&x.key.startsWith(prefix+'-')&&/^[A-Z][A-Z0-9_]*-[1-9][0-9]*$/.test(x.key)).map(x=>[x.key,x]));
 const known=new Map(),deleted=new Set((register?.deletedRequirements||[]).map(x=>x.id));
 // A confirmed shared publication journal carries the canonical BR identity even if Jira's summary was edited or the local BA register is empty.
 const shared=independentRoots.filter(row=>(/^BR-\d{1,6}$/.test(row?.id||'')||row?.id===row?.key)&&/^atgv-[a-f0-9]{24}$/.test(row?.marker||'')&&live.has(row.key));
 const uniqueShared=shared.filter(row=>shared.filter(other=>other.id===row.id||other.key===row.key||other.marker===row.marker).length===1);
 const sharedByKey=new Map(uniqueShared.map(row=>[row.key,row]));
 const sharedKeys=new Set(shared.map(row=>row.key));
 for(const [id,row] of Object.entries(register?.synced||{})){
  if(!/^BR-[0-9]{1,8}$/.test(id)||!row?.key||deleted.has(id))continue;
  const epic=live.get(row.key);
  if(!epic||!isBrRootType(epic.type)||(row.issueId&&String(row.issueId)!==String(epic.id)))continue;
  if(sharedKeys.has(epic.key)&&sharedByKey.get(epic.key)?.id!==id)continue;
  if(row.marker?!epic.labels?.includes(row.marker):!verifyMarker(id,epic))continue;
  known.set(epic.key,{id,key:epic.key,source:'mapping'});
 }
 for(const row of uniqueShared){
  const epic=live.get(row.key);
  if(!known.has(row.key)&&!deleted.has(row.id)&&isBrRootType(epic.type)&&epic.labels?.includes(row.marker)&&verifyMarker(row.id,epic))known.set(row.key,{id:row.id,key:row.key,source:'shared-publication'});
 }
 for(const epic of live.values()){
  if(known.has(epic.key)||sharedKeys.has(epic.key)||!isBrRootType(epic.type))continue;
  const id=/^\s*(BR-[0-9]{1,8})(?:[:·.\-–—]|\s|$)/i.exec(epic.summary||'')?.[1]?.toUpperCase();
  if(!id||deleted.has(id)||register?.synced?.[id]?.key||!verifyMarker(id,epic))continue;
  known.set(epic.key,{id,key:epic.key,source:'jira'});
 }
 const children=new Map();
 for(const row of live.values())if(row.parentKey&&live.has(row.parentKey)&&row.parentKey!==row.key){
  if(!children.has(row.parentKey))children.set(row.parentKey,[]);
  children.get(row.parentKey).push(row.key);
 }
 const result=[];
 for(const root of known.values()){
  const keys=new Set([root.key]),queue=[root.key];
  for(let n=0;n<queue.length;n++)for(const key of children.get(queue[n])||[]){
   if(keys.has(key)||isBrRootType(live.get(key)?.type))continue;
   keys.add(key);queue.push(key);
  }
  result.push({...root,keys:[...keys]});
 }
 return result;
}
function enrich(issues,register,accountId,options={}){
 const mapped=new Map(), roots=new Map(), brStatuses=new Map(), taskRoles=new Map(), jiraOnlyPublished=new Map();
 const byKey=new Map((issues||[]).map(issue=>[issue.key,issue]));
 for(const br of register?.brs||[]){
  if(!ownership.publishedSnapshot(register,br)&&(br.status!=='approved'||br.needsRefresh||!br.approvedContent))continue;
  brStatuses.set(br.id,br.externalReviewRequired?'Updated':'Completed');
  let scope;try{scope=ownership.tree(register,br.id);}catch{continue;}
  const roleScopes={};
  for(const roleId of Object.keys(ROLES)){
   let role;try{role=ownership.roleTree(register,br.id,roleId);}catch{continue;}
   if(!role.entries.length)continue;
   const tasks=role.entries.map(entry=>({entry,issue:byKey.get(entry.key)}));
   const verified=tasks.filter(({entry,issue})=>issue&&ownership.matchesRoleTask(entry,issue));
   for(const {entry} of verified){mapped.set(entry.key,br.id);taskRoles.set(entry.key,roleId);}
   const complete=verified.length===tasks.length;
   if(!complete)continue;
   const mine=tasks.every(({issue})=>!!accountId&&issue.assigneeId===accountId);
   const available=tasks.every(({issue})=>!issue.assigneeId||issue.assigneeId===accountId);
   roleScopes[roleId]={count:tasks.length,mine,available,ownedCount:tasks.filter(({issue})=>!!accountId&&issue.assigneeId===accountId).length,unassignedCount:tasks.filter(({issue})=>!issue.assigneeId).length,keys:tasks.map(({entry})=>entry.key)};
  }
  roots.set(scope.rootKey,{brId:br.id,descendantCount:scope.entries.length-1,roleScopes});
  for(const entry of scope.entries)mapped.set(entry.key,br.id);
  // Only a successfully verified live snapshot may expose a Jira-only
  // publication to other role screens; an Epic title alone is insufficient.
  if(br.livePublishedSnapshot&&br.publicationSource==='jira-only'&&br.jiraApprovalEvidence&&ownership.publishedSnapshot(register,br)){
   const rootIssue=byKey.get(scope.rootKey),mapping=register.synced?.[br.id];
   if(rootIssue&&!rootIssue.brHidden&&isBrRootType(rootIssue.type)&&mapping?.issueId&&String(mapping.issueId)===String(rootIssue.id)){
    const publishedRoot={id:br.id,key:scope.rootKey,source:'jira-only'};
    for(const entry of scope.entries){
     const live=byKey.get(entry.key),link=register.synced?.[entry.path];
     if(live&&!live.brHidden&&link?.issueId&&String(link.issueId)===String(live.id)&&String(link.parentKey||'')===String(live.parentKey||''))jiraOnlyPublished.set(entry.key,publishedRoot);
    }
   }
  }
 }
 const published=new Map(jiraOnlyPublished),ambiguous=new Set();
 for(const root of publishedRoots(issues,options.discoveryRegister||register,options)){
  for(const key of root.keys){
   if(published.has(key)&&published.get(key).key!==root.key)ambiguous.add(key);
   else published.set(key,root);
  }
 }
 return (issues||[]).map(issue=>{
  const root=roots.get(issue.key);
  const publishedBR=ambiguous.has(issue.key)?null:published.get(issue.key);
  const brId=mapped.get(issue.key)||mapped.get(issue.parentKey)||publishedBR?.id||'';
  const br=register?.brs?.find(row=>row.id===brId);
  const snapshotReady=!!br?.approvedContent&&!!br.approvedRevision&&(ownership.publishedSnapshot(register,br)||(br.status==='approved'&&!br.needsRefresh&&!br.externalReviewRequired&&!br.roleReviewRequired&&!br.dependencyReviewRequired));
  // Live labels on a verified published tree allow discovery, not execution
  // or bulk assignment before canonical mappings have been recovered.
  const inProject=!!options.projectKey&&issue.key?.startsWith(String(options.projectKey).toUpperCase()+'-');
  const labels=(issue.labels||[]).filter(label=>typeof label==='string'&&/^atgv-role-/i.test(label))
   .map(label=>roleLabel(label.slice(10))||label);
  const roleState=resolveIssueRole({...issue,labels});
  const discoveredRole=(publishedBR||inProject&&issue.assigneeId===accountId&&!!accountId)&&!taskRoles.has(issue.key)&&
   (/^(task|subtask|sub-task|sub task|story|user story|feature)$/i.test(issue.type)||!!roleFromType(issue.type)&&!/^business requirements?$/i.test(issue.type))&&
   roleState.status==='label'?roleState.id:'';
  const assigneeId=String(issue.assigneeId||'');
  return {...issue,issueType:issue.type||'Unknown',brId,brStatus:publishedBR?'Approved & Published':brStatuses.get(brId)||'',publishedApproval:!!publishedBR,publishedRootKey:publishedBR?.key||'',brRoot:!!root,
   descendantCount:root?.descendantCount||0,roleScopes:root?.roleScopes||{},taskRole:taskRoles.get(issue.key)||discoveredRole,roleMappingVerified:taskRoles.has(issue.key),publishedSnapshotReady:snapshotReady,
   mine:!!assigneeId&&assigneeId===accountId,unassigned:!assigneeId,
   scopeSummary:root?`${root.descendantCount+1} linked Jira issues in entire BR`:''};
 });
}
module.exports={enrich,publishedRoots,isBrRootType};
