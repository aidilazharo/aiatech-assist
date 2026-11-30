'use strict';
// Business Analyst transfer changes Jira Epic Reporter (current BA owner).
// Jira Creator is immutable audit evidence, and development assignees are NOT modified.
const KEY=/^[A-Z][A-Z0-9_]{1,20}-[1-9][0-9]*$/;
const BR=/^BR-[0-9]{1,8}$/;
const ACCOUNT=/^[^\s<>]{1,240}$/;
const clean=(value,n=240)=>String(value||'').trim().slice(0,n);
function assertIssue(issue,projectKey,epicKey,brId='',register={}){
 const key=clean(epicKey).toUpperCase(),project=clean(projectKey).toUpperCase();
 if(!KEY.test(key)||!key.startsWith(project+'-'))throw Error('Invalid Jira Epic or project.');
 if(issue?.key!==key||issue?.fields?.project?.key!==project||String(issue?.fields?.issuetype?.name||'').toLowerCase()!=='epic')
  throw Error('Transfer requires a verified Jira Epic in the active project.');
 const id=clean(brId).toUpperCase();
 if(id&&!BR.test(id))throw Error('Invalid Business Requirement ID.');
 const root=register?.synced?.[id]?.key;
 if(root&&String(root).toUpperCase()!==key)throw Error('Jira Epic does not match the locally mapped Business Requirement.');
 // For Jira-only BRs, the BR ID must come from the real Epic summary.
 const inRegister=(register?.brs||[]).some(br=>br?.id===id);
 if(!inRegister&&id&&!root){
  const match=/^\s*(BR-[0-9]{1,8})(?:\s|:|[·.\-–—]|$)/i.exec(String(issue.fields.summary||''));
  if(!match||match[1].toUpperCase()!==id)throw Error('Jira-only BR identifier does not match its Epic.');
 }
 return {key,brId:id,updated:clean(issue.fields.updated,100),ownerId:clean(issue.fields.reporter?.accountId),creatorId:clean(issue.fields.creator?.accountId)};
}
function candidates(rows,currentOwnerId=''){
 const seen=new Set();
 return (Array.isArray(rows)?rows:[]).filter(row=>{
  const id=clean(row.id);
  if(!id||id===currentOwnerId||!ACCOUNT.test(id)||seen.has(id)||!Array.isArray(row.roles)||
    !row.roles.some(role=>String(role||'').trim().toLowerCase()==='business analyst'))return false;
  seen.add(id);return true;
 }).map(row=>({accountId:clean(row.id),name:clean(row.name,140)||'Business Analyst'})).sort((a,b)=>a.name.localeCompare(b.name)).slice(0,300);
}
function canModifyReporter(permission){
 return permission?.permissions?.MODIFY_REPORTER?.havePermission===true &&
        permission?.permissions?.BROWSE_PROJECTS?.havePermission===true;
}
function assertActor(scope,actorId){
 if(!ACCOUNT.test(String(actorId||'')))throw Error('Unable to verify the signed-in Jira user.');
 if(actorId!==scope.ownerId&&actorId!==scope.creatorId)
  throw Error('Only the current Jira BR Reporter or original Creator may transfer this BR.');
}
async function transfer({readIssue,writeReporter,projectKey,epicKey,brId='',register={},actorId,targetId,expectedUpdated,expectedOwnerId,onProgress=()=>{}}){
 if(typeof readIssue!=='function'||typeof writeReporter!=='function')throw Error('Jira read/write operations unavailable.');
 if(!ACCOUNT.test(String(targetId||'')))throw Error('Select a verified Business Analyst.');
 await onProgress('checking',20,'Verifying the current Jira BR owner…');
 const issue=await readIssue(epicKey);
 const scope=assertIssue(issue,projectKey,epicKey,brId,register);
 assertActor(scope,actorId);
 if(!scope.updated||scope.updated!==expectedUpdated||scope.ownerId!==String(expectedOwnerId||''))
  throw Error('Jira BR ownership changed. Refresh the BR and reopen Transfer BR.');
 if(scope.ownerId===targetId)throw Error('This user already owns the Business Requirement.');
 // The second read prevents a stale form being applied after another Jira edit.
 await onProgress('checking',40,'Checking for concurrent Jira changes…');
 const latest=assertIssue(await readIssue(epicKey),projectKey,epicKey,brId,register);
 if(latest.updated!==scope.updated||latest.ownerId!==scope.ownerId)
  throw Error('Jira BR changed during transfer. No change was made.');
 await onProgress('writing',65,'Updating the Jira Epic reporter…');
 try{
  // The PUT itself can fail after Jira has applied the change (e.g. a lost response).
  // Always re-read the reporter before deciding whether compensation is necessary.
  await writeReporter(epicKey,targetId);
  await onProgress('verifying',85,'Verifying the new BR owner in Jira…');
  const verified=assertIssue(await readIssue(epicKey),projectKey,epicKey,brId,register);
  if(verified.ownerId!==targetId)throw Error('Jira did not confirm the new BR owner.');
  return {epicKey,brId,ownerId:targetId,previousOwnerId:scope.ownerId,creatorId:scope.creatorId};
 }catch(error){
  // Attempt compensation only when the new owner is still present.
  let extra='';
  try{
   const current=assertIssue(await readIssue(epicKey),projectKey,epicKey,brId,register);
   if(current.ownerId===targetId){
    await writeReporter(epicKey,scope.ownerId||null);
    const restored=assertIssue(await readIssue(epicKey),projectKey,epicKey,brId,register);
    if(restored.ownerId!==scope.ownerId)extra=' Rollback could not be verified.';
   }else extra=' Reporter changed externally; rollback not attempted.';
  }catch(rollback){extra=' Rollback failed: '+String(rollback.message||rollback);}
  throw Error('BR transfer could not be verified: '+String(error.message||error)+'.'+extra);
 }
}
// Resolves the complete document membership using verified source digests.
function documentMembers(documentKey,expectedKeys,issues,metadata){
 let digests;
 try{if(!String(documentKey).startsWith('digest:'))throw Error();digests=JSON.parse(documentKey.slice(7));}catch{throw Error('Original document identity unavailable. Synchronize before transferring.');}
 if(!Array.isArray(digests)||!digests.length||digests.some(d=>!/^[a-f0-9]{64}$/i.test(d)))throw Error('Invalid source document identity.');
 const canonical=values=>JSON.stringify(values.map(v=>String(v).toLowerCase()).sort());
 const identity=canonical(digests);
 const keys=issues.filter(i=>String(i.type).toLowerCase()==='epic'&&Array.isArray(metadata[i.key]?.digests)&&canonical(metadata[i.key].digests)===identity).map(i=>i.key).sort();
 if(!Array.isArray(expectedKeys)||!expectedKeys.length||expectedKeys.length>500||new Set(expectedKeys).size!==expectedKeys.length||!keys.length||new Set(keys).size!==keys.length||JSON.stringify([...expectedKeys].sort())!==JSON.stringify(keys))throw Error('Document BR membership is incomplete or changed. Refresh Jira project items.');
 return keys;
}
// Verifies every member and the actor's ownership authority before writing.
async function documentScopes({keys,readIssue,projectKey,register,actorId}){
 const scopes=[];
 for(const key of keys){
  const issue=await readIssue(key);
  const brId=Object.keys(register?.synced||{}).find(id=>BR.test(id)&&register.synced[id]?.key===key)||(/^\s*(BR-[0-9]{1,8})(?:\s|:|[·.\-–—]|$)/i.exec(String(issue?.fields?.summary||''))?.[1]||'').toUpperCase();
  if(!brId)throw Error('Unverified BR identity: '+key);
  const scope=assertIssue(issue,projectKey,key,brId,register);assertActor(scope,actorId);
  if(!scope.updated)throw Error('Unverified Jira revision: '+key);
  scopes.push(scope);
 }
 return scopes;
}
// Changes every reporter and compensates verified earlier writes if a later update fails.
async function transferDocument({keys,expectedScopes,readIssue,writeReporter,projectKey,register,actorId,targetId,assertActive=()=>{},onProgress=()=>{}}){
 if(!ACCOUNT.test(String(targetId||'')))throw Error('Select a verified Business Analyst.');
 const scopes=await documentScopes({keys,readIssue,projectKey,register,actorId});
 if(JSON.stringify(scopes)!==JSON.stringify(expectedScopes))throw Error('Document ownership changed. Reopen transfer.');
 const changes=scopes.filter(s=>s.ownerId!==targetId),attempts=[];
 if(!changes.length)throw Error('Selected user already owns every BR.');
 try{
  for(const [index,scope] of changes.entries()){
   assertActive();
   const latest=assertIssue(await readIssue(scope.key),projectKey,scope.key,scope.brId,register);
   if(latest.updated!==scope.updated||latest.ownerId!==scope.ownerId)throw Error(scope.key+' changed during transfer.');
   await onProgress('writing',20+Math.floor(65*index/changes.length),'Transferring '+(index+1)+' of '+changes.length+' BRs…');
   assertActive();
   const attempt={scope,verified:null};attempts.push(attempt);
   await writeReporter(scope.key,targetId);
   const verified=assertIssue(await readIssue(scope.key),projectKey,scope.key,scope.brId,register);
   if(verified.ownerId!==targetId)throw Error('Ownership not confirmed: '+scope.key);
   attempt.verified=verified;
  }
  for(const scope of scopes){
   assertActive();
   if(assertIssue(await readIssue(scope.key),projectKey,scope.key,scope.brId,register).ownerId!==targetId)throw Error('Final ownership verification failed: '+scope.key);
  }
  return {ownerId:targetId,count:scopes.length};
 }catch(error){
  const uncertain=[];
  for(const {scope,verified} of attempts.reverse()){
   try{
    const current=assertIssue(await readIssue(scope.key),projectKey,scope.key,scope.brId,register);
    if(current.ownerId===scope.ownerId)continue;
    if(!verified||current.ownerId!==targetId||current.updated!==verified.updated){uncertain.push(scope.key);continue;}
    await writeReporter(scope.key,scope.ownerId||null);
    if(assertIssue(await readIssue(scope.key),projectKey,scope.key,scope.brId,register).ownerId!==scope.ownerId)uncertain.push(scope.key);
   }catch{uncertain.push(scope.key);}
  }
  throw Error('Document transfer failed: '+String(error.message||error)+(uncertain.length?'. Manual reconciliation required: '+uncertain.join(', '):'. Earlier changes were restored.'));
 }
}
module.exports={assertIssue,candidates,canModifyReporter,assertActor,transfer,documentMembers,documentScopes,transferDocument};
