'use strict';
/*
 * Jira-only BR deletion when local BR source state has been lost.
 * Eligibility: signed-in Atlassian account ID matches the Jira Epic's
 * Creator OR Reporter; Jira project Delete Issues and Browse permissions
 * are independently required. Creator/Reporter does not authorize
 * deletion outside the verified Epic parent/child hierarchy.
 *
 * This is an independent, journaled, explicit-confirmation path. Never
 * manufacture local BR evidence or delete Confluence attachments/pages.
 */
const fs=require('node:fs/promises');
const path=require('node:path');
const crypto=require('node:crypto');
const {requestJson,baseAtlassian}=require('./clients');
const {validIssueKey,validProjectKey,remoteFingerprint}=require('./remote-actions');
const {childrenOfJira,assertChildScope,MAX_ISSUES,MAX_DEPTH}=require('./remote-br-deletion');
const {isIssue404,readOrAbsent}=require('./jira-deletion-404');

const MAX_PLAN_AGE=10*60*1000;
const auth=(config,token)=>({token,basicEmail:String(config.get('jira.email')||'').trim()});
const clip=(value,n=350)=>String(value??'').slice(0,n);
const belongs=(p,id)=>p===id||p.startsWith(id+'/');
const now=()=>new Date().toISOString();
const sha=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const isBrId=id=>/^BR-[0-9]{1,8}$/.test(String(id||''));
const jiraKeyMatch=(key,project)=>key.startsWith(project+'-');
function assertSelection({brId,epicKey,projectKey}){
 const id=String(brId||''),key=validIssueKey(epicKey),project=validProjectKey(projectKey);
 if(!isBrId(id)||!jiraKeyMatch(key,project))throw Error('The selected Jira-only BR has an invalid project, Epic, or BR identifier.');
 return {id,key,project};
}
// A verified independent publication may also have an exact local BR mirror.
 // Only a fresh host-verified publication scope can authorize this exception.
function assertNotLocallyOwned(register,id,keys,verifiedScope=null){
 if((register.brs||[]).some(row=>row.id===id)){
  if(!verifiedScope)throw Error('This BR already exists locally. Use the approved Delete Everywhere workflow instead.');
  const historic=[...(register.completedIndex||[]),...(register.completedCycles||[]).flatMap(c=>c.requirements||[])].filter(row=>row.id===id);
  const roots=new Set([register.synced?.[id]?.key,...historic.map(row=>row.jiraKey),...historic.flatMap(row=>(row.jiraIssues||[]).filter(item=>item.path===id).map(item=>item.key))].filter(Boolean));
  const mappedChild=[...Object.entries(register.synced||{}),...Object.entries(register.roleTaskMappings||{})].some(([p,row])=>p.startsWith(id+'/')&&row?.key&&verifiedScope.keys.has(row.key));
  // BR numbers can be reused by independent documents. When the active local
  // mapping belongs to a different Epic, delete only the verified remote
  // publication and preserve the entire local register, including its audit.
  const activeRoot=register.synced?.[id]?.key;
  const distinct=activeRoot?activeRoot!==verifiedScope.epicKey:roots.size>0&&!roots.has(verifiedScope.epicKey);
  if(distinct){
   const scope=new Set(keys);
   if(!verifiedScope.keys.has(verifiedScope.epicKey)||keys.some(key=>!verifiedScope.keys.has(key)))
    throw Error('Local BR does not match the verified independent publication scope: '+id+' / '+verifiedScope.epicKey+'; unverified Jira children.');
   const refs=[...Object.entries(register.synced||{}),...Object.entries(register.roleTaskMappings||{}),...Object.entries(register.pending||{}),...Object.entries(register.roleTaskPending||{})];
   if(refs.some(([p,row])=>scope.has(row?.key)||((p===id||p.startsWith(id+'/'))&&(!row?.key))))
    throw Error('Local BR does not match the verified independent publication scope: '+id+' / '+verifiedScope.epicKey+'; overlapping or unresolved local mappings.');
   if(Object.keys(register.pending||{}).some(p=>belongs(p,id))||Object.keys(register.roleTaskPending||{}).some(p=>belongs(p,id)))
    throw Error('Pending local BR operations must be reconciled before independent deletion.');
   const histories=[...(register.completedIndex||[]),...(register.completedCycles||[]).flatMap(c=>c.requirements||[]),...(register.deletedRequirements||[])];
   if(histories.some(row=>row.id!==id&&(scope.has(row.jiraKey)||scope.has(row.epicKey)||(row.jiraIssues||[]).some(item=>scope.has(item.key)))))
    throw Error('Verified publication overlaps another local BR history.');
   return 'independent-distinct';
  }
  if([...roots].some(key=>key!==verifiedScope.epicKey)||(!roots.size&&!mappedChild))
   throw Error('Local BR does not match the verified independent publication scope: '+id+' / '+verifiedScope.epicKey+'; local Epic mapping '+([...roots].join(', ')||'missing with no verified child mapping')+'.');
  const outside=keys.filter(key=>!verifiedScope.keys.has(key));
  if(!verifiedScope.keys.has(verifiedScope.epicKey)||outside.length)
   throw Error('Local BR does not match the verified independent publication scope: '+id+' / '+verifiedScope.epicKey+'; unverified Jira children '+outside.join(', ')+'.');
 }
 if((register.deletedRequirements||[]).some(row=>row.id===id))throw Error('The BR has existing local deletion history. Reconcile that history before deleting Jira records.');
 // A reset may preserve the selected orphan's Jira mapping but lose its BR
 // source row. Such mappings are eligible only when every mapped issue still
 // belongs to the exact reviewed Epic hierarchy. Never touch another BR's map.
 const eligible=new Set(keys);
 for(const [path,entry] of [...Object.entries(register.synced||{}),...Object.entries(register.roleTaskMappings||{})]){
  const mapped=entry?.key;
  if(!mapped)continue;
  if(belongs(path,id)){
   if(!eligible.has(mapped)){
    // An explicitly reconciled local reference is not authorization to delete
    // the remote issue. Preserve it outside the reviewed deletion scope.
    const reconciled=(register.jiraLinkReconciliations||[]).some(entry=>entry.brId===id&&entry.reason==='jira-404-not-found-or-not-visible'&&(entry.rows||[]).some(row=>row.key===mapped&&row.nodePath===path));
    if(!reconciled)throw Error('Historical Jira mapping '+mapped+' is outside the selected Epic hierarchy. Reconcile before deletion.');
   }
  }else if(eligible.has(mapped)){
   throw Error('Jira '+mapped+' belongs to another local BR mapping. Use Delete Everywhere or reconcile first.');
  }
 }
 if((register.pending&&Object.keys(register.pending).some(p=>belongs(p,id)))||
    (register.roleTaskPending&&Object.keys(register.roleTaskPending).some(p=>belongs(p,id))))
  throw Error('This Business Requirement has pending Jira operations. Resolve them before deletion.');
}
async function getIdentity(config,token,request=requestJson){
 if(!token)throw Error('Jira token is required for deletion.');
 const project=validProjectKey(config.get('jira.projectKey')),site=baseAtlassian(config),a=auth(config,token);
 const [me,permissions]=await Promise.all([
  request(site+'/rest/api/3/myself',a),
  request(site+'/rest/api/3/mypermissions?projectKey='+encodeURIComponent(project)+'&permissions=BROWSE_PROJECTS%2CDELETE_ISSUES',a)
 ]);
 if(!me?.accountId||typeof me.accountId!=='string')throw Error('The signed-in Jira account could not be verified.');
 if(permissions?.permissions?.BROWSE_PROJECTS?.havePermission!==true||
    permissions?.permissions?.DELETE_ISSUES?.havePermission!==true)
  throw Error('Jira Browse Projects and Delete Issues permissions are required; being Creator or Reporter alone is not enough.');
 return {accountId:me.accountId,project,site};
}
async function readIssue(config,token,key,request=requestJson){
 const valid=validIssueKey(key);
 return request(baseAtlassian(config)+'/rest/api/3/issue/'+encodeURIComponent(valid)+
  '?fields=summary,description,labels,issuetype,parent,project,status,updated,creator,reporter',
  auth(config,token));
}
function assertEpic(issue,key,project,brId,accountId){
 const f=issue?.fields||{},type=String(f.issuetype?.name||'').toLowerCase();
 if(issue?.key!==key||f.project?.key!==project||!(type==='epic'||Number(f.issuetype?.hierarchyLevel)===1))
  throw Error('The selected Jira record is not the verified BR Epic in this project.');
 const title=String(f.summary||'');
 const match=/^\s*(BR-[0-9]{1,8})(?:\s*[:·.\-–—]\s*|\s+|$)/i.exec(title);
 if(!match||match[1].toUpperCase()!==brId)
  throw Error('Epic summary does not contain the selected BR identifier. Refusing to delete an unrelated Epic.');
 const creator=String(f.creator?.accountId||''),reporter=String(f.reporter?.accountId||'');
 if(!accountId||(creator!==accountId&&reporter!==accountId))
  throw Error('Only the matching BR Epic Creator or Reporter account may request deletion.');
 return {creatorId:creator,reporterId:reporter,match:creator===accountId?'Creator':'Reporter'};
}
function snapshotIssue(issue,parentKey,depth,project){
 const f=issue?.fields||{},key=validIssueKey(issue?.key);
 if(f.project?.key!==project)throw Error('Linked Jira '+key+' belongs to another project.');
 if(depth>0&&f.parent?.key!==parentKey)throw Error('Jira '+key+' has a different Epic/parent relationship. No deletion is allowed.');
 if(!f.updated)throw Error('Jira '+key+' does not provide an updated timestamp; a safe preview cannot be prepared.');
 return {key,issueId:String(issue.id||''),parentKey,depth,type:clip(f.issuetype?.name,70),
  summary:clip(f.summary,250),status:clip(f.status?.name,80),updated:String(f.updated),
  fingerprint:remoteFingerprint(issue)};
}
async function discover(config,token,epicKey,project,{request=requestJson,read=readIssue,maxIssues=MAX_ISSUES}={}){
 if(!Number.isSafeInteger(maxIssues)||maxIssues<1||maxIssues>MAX_ISSUES)throw Error('Invalid Jira deletion scope cap.');
 const queue=[{key:epicKey,parentKey:'',depth:0}],seen=new Set(),rows=[];
 while(queue.length){
  const node=queue.shift();
  if(seen.has(node.key))throw Error('Duplicate or cyclic Jira parent relationship detected. Deletion blocked.');
  seen.add(node.key);
  if(seen.size>maxIssues)throw Error('Jira BR hierarchy exceeds '+maxIssues+' verified issues. No Jira items deleted.');
  if(node.depth>MAX_DEPTH)throw Error('Jira hierarchy is deeper than the verified safety limit.');
  const issue=await readOrAbsent(()=>read(config,token,node.key,request),node.key);
  if(!issue){rows.push({...node,type:'',summary:node.key,status:'Unavailable (404)',absent404:true});continue;}
  const row=snapshotIssue(issue,node.parentKey,node.depth,project);
  rows.push(row);
  const children=await childrenOfJira(config,token,node.key,request);
  for(const child of children){
   const key=validIssueKey(child);
   if(!jiraKeyMatch(key,project))throw Error('Jira Epic has cross-project child '+key+'; manual review required.');
   if(seen.has(key)||queue.some(x=>x.key===key))throw Error('Duplicated Jira child '+key+'; hierarchy requires manual reconciliation.');
   queue.push({key,parentKey:node.key,depth:node.depth+1});
   if(rows.length+queue.length>maxIssues)throw Error('Jira BR hierarchy exceeds '+maxIssues+' verified issues. Narrow the scope before deleting.');
  }
 }
 return rows.sort((a,b)=>b.depth-a.depth||a.key.localeCompare(b.key));
}
// Extend only a host-verified publication root with real, same-BR Jira descendants.
async function reconcileIndependentScope({register,brId,epicKey,projectKey,config,token,journalKeys,otherJournalKeys=new Set(),previousRows=[],request=requestJson,read=readIssue}){
 const keys=new Set(journalKeys);
 if(!keys.has(epicKey))throw Error('Missing publication Epic: '+epicKey);
 const rows=await discover(config,token,epicKey,projectKey,{request,read});
 for(const row of rows){
  if(otherJournalKeys.has(row.key))throw Error('Jira '+row.key+' belongs to another published BR.');
  if(keys.has(row.key))continue;
  const issue=await readOrAbsent(()=>read(config,token,row.key,request),row.key);
  if(!issue)throw Error('New Jira child '+row.key+' became unavailable during scope review. Refresh and retry.');
  assertChildScope(register,[brId],{nodePath:brId,key:row.parentKey,projectKey},row.key,issue);
  keys.add(row.key);
 }
 // An interrupted job may have already deleted a newly discovered child.
 // Carry only previously reviewed, now unavailable keys; never widen live scope from disk.
 for(const row of previousRows){
  if(keys.has(row.key)||otherJournalKeys.has(row.key))continue;
  if(!jiraKeyMatch(validIssueKey(row.key),projectKey)||!row.parentKey)throw Error('Invalid prior Jira deletion scope: '+row.key);
  if(await readOrAbsent(()=>read(config,token,row.key,request),row.key))throw Error('Previously reviewed Jira child '+row.key+' is outside its original BR hierarchy.');
  assertChildScope(register,[brId],{nodePath:brId,key:row.parentKey,projectKey},row.key,null);
  keys.add(row.key);
 }
 if(keys.size>MAX_ISSUES)throw Error('Verified BR hierarchy exceeds '+MAX_ISSUES+' Jira issues.');
 return keys;
}
async function preflight({register,brId,epicKey,projectId,config,token,request=requestJson,read=readIssue,verifiedScope=null}){
 const identity=await getIdentity(config,token,request);
 const {id,key,project}=assertSelection({brId,epicKey,projectKey:identity.project});
 // Do not prematurely reject this orphan's own child mappings. Verify the
 // complete approved Jira hierarchy first and compare every stored mapping.
 const root=await readOrAbsent(()=>read(config,token,key,request),key);
 const local=(register.brs||[]).some(row=>row.id===id);
 if(verifiedScope&&(verifiedScope.actor!==identity.accountId||verifiedScope.epicKey!==key||!verifiedScope.keys.has(key)))throw Error('Verified independent deletion identity changed.');
 if(!root&&!(local&&verifiedScope)){
  if((register.brs||[]).some(row=>row.id===id))throw Error('This BR already exists locally. Use Delete Everywhere.');
  if([...Object.entries(register.synced||{}),...Object.entries(register.roleTaskMappings||{})].some(([p,r])=>!belongs(p,id)&&r?.key===key))throw Error('Jira issue is mapped to another BR.');
  if(Object.keys(register.pending||{}).some(p=>belongs(p,id))||Object.keys(register.roleTaskPending||{}).some(p=>belongs(p,id)))throw Error('Pending Jira operations must be reconciled first.');
  return {kind:'creator-reporter-jira-only-br',localOnly404:true,projectId,brId:id,epicKey:key,projectKey:project,site:identity.site,actorId:identity.accountId,registerRevision:register.revision,rows:[{key,parentKey:'',depth:0,absent404:true}]};
 }
 const eligible=root?assertEpic(root,key,project,id,identity.accountId):{match:'Verified publication owner (Jira unavailable)'};
 const rows=root?await discover(config,token,key,project,{request,read}):[{key,parentKey:'',depth:0,absent404:true}];
 if(local&&verifiedScope){
  // Retain explicitly verified missing journal members in the deletion plan.
  // A visible member absent from the discovered hierarchy must block deletion.
  const known=new Set(rows.map(row=>row.key));
  for(const missing of verifiedScope.keys){
   if(known.has(missing))continue;
   if(!jiraKeyMatch(validIssueKey(missing),project))throw Error('Verified publication contains a cross-project key.');
   if(await readOrAbsent(()=>read(config,token,missing,request),missing))throw Error('Published Jira issue is outside the verified live hierarchy: '+missing);
   rows.unshift({key:missing,parentKey:'',depth:1,absent404:true,summary:missing,status:'Unavailable (404)'});
  }
 }
 const localMode=assertNotLocallyOwned(register,id,rows.map(r=>r.key),verifiedScope);
 const plan={schema:1,kind:'creator-reporter-jira-only-br',projectId,brId:id,epicKey:key,
  projectKey:project,site:identity.site,actorId:identity.accountId,eligibility:eligible,
  registerRevision:register.revision,rows,createdAt:now(),...(localMode==='independent-distinct'?{independentDistinct:true}:local&&verifiedScope?{independentLocal:true}:{})};
 plan.fingerprint=sha({projectId,id,key,actorId:identity.accountId,rows:rows.map(r=>[r.key,r.parentKey,r.issueId,r.fingerprint,r.updated])});
 return plan;
}
function preview(plan,job){
 if(!plan||plan.kind!=='creator-reporter-jira-only-br'||!Array.isArray(plan.rows))throw Error('Invalid deletion preview.');
 const pending=plan.rows.filter(row=>job?.results?.[row.key]?.status!=='deleted').length;
 const detail=[
  '# ATGV Jira-only Business Requirement deletion — irreversible',
  '',
  'Project: '+plan.projectKey,'Business Requirement: '+plan.brId,
  'Epic: '+plan.epicKey,'Verified matching Jira field: '+plan.eligibility.match,
  'Signed-in Atlassian Account ID: '+plan.actorId,
  'Jira issues: '+plan.rows.length+' (remaining: '+pending+')',
  plan.independentDistinct?'A different local Epic uses this BR number. The entire local BR register is preserved; only the selected verified Jira publication is deleted.':plan.independentLocal?'The exact local BR register entry will be removed; original uploaded documents and Confluence pages are preserved.':'Original local BR documents and Confluence pages are NOT deleted in this operation.',
  'Epic descendants are ordered deepest-first. The full list below is authoritative.',
  '',
  '| Key | Type | Summary | Parent | Status |',
  '| --- | --- | --- | --- | --- |',
  ...plan.rows.map(row=>'| '+[row.key,row.type,row.summary,row.parentKey||'—',row.status].map(x=>String(x||'').replace(/\|/g,'/').replace(/[\r\n]/g,' ')).join(' | ')+' |')
 ].join('\n');
 const sample=plan.rows.slice(0,8).map(x=>x.key).join(', ');
 const summary=['DELETE JIRA-ONLY BR — PERMANENT AND IRREVERSIBLE',
  'BR: '+plan.brId+' · Epic: '+plan.epicKey,
  (plan.independentLocal||plan.independentDistinct)&&plan.eligibility.match.startsWith('Verified publication')?'Verified publication owner; Jira issues are unavailable.':'Verified on Epic: '+plan.eligibility.match+' account ID matches your signed-in Jira account.',
  'Jira issues: '+plan.rows.length+' ('+pending+' remaining).',
  'First keys: '+sample+(plan.rows.length>8?' … +'+(plan.rows.length-8)+' more':''),
  'Every parent/child relationship is checked before deletion.',
  'No other Jira Epics, Confluence pages or original uploaded files are deleted.',
  'Review the full deletion list in the opened editor, then confirm and type the exact phrase.'].join('\n');
 return {detail,summary};
}
function file(registry,projectId){return path.join(path.dirname(registry.fileFor(projectId)),'documents','requirements','creator-reporter-jira-deletion-jobs.json');}
async function readJobs(registry,projectId){
 const target=file(registry,projectId);
 const stat=await fs.lstat(target).catch(e=>e.code==='ENOENT'?null:Promise.reject(e));
 if(!stat)return {schema:1,jobs:[]};
 if(!stat.isFile()||stat.isSymbolicLink())throw Error('Unsafe creator/reporter Jira deletion audit file.');
 const state=JSON.parse(await fs.readFile(target,'utf8'));
 if(state.schema!==1||!Array.isArray(state.jobs))throw Error('Invalid Jira-only deletion audit history.');
 return state;
}
async function saveJobs(registry,projectId,state){
 const target=file(registry,projectId),folder=path.dirname(target);
 await fs.mkdir(folder,{recursive:true});
 const dir=await fs.lstat(folder);
 if(!dir.isDirectory()||dir.isSymbolicLink())throw Error('Unsafe Jira-only deletion audit directory.');
 const tmp=target+'.'+crypto.randomBytes(8).toString('hex')+'.tmp';
 try{await fs.writeFile(tmp,JSON.stringify(state,null,2)+'\n',{flag:'wx',mode:0o600});await fs.rename(tmp,target);}
 finally{await fs.rm(tmp,{force:true});}
}
function createJob(plan){return {id:crypto.randomUUID(),kind:plan.kind,plan,status:'pending',results:{},createdAt:now(),lastError:'',finalized:false};}
function assertCurrentRow(plan,row,issue,deleted){
 const f=issue?.fields||{};
 if(issue?.key!==row.key||f.project?.key!==plan.projectKey||f.parent?.key!==(row.parentKey||undefined)&&!!row.parentKey)
  throw Error('Jira '+row.key+' changed project or parent after preview.');
 if(row.issueId&&String(issue.id||'')!==row.issueId)throw Error('Jira '+row.key+' identity changed.');
 if(remoteFingerprint(issue)!==row.fingerprint)throw Error('Jira '+row.key+' content changed after preview. Start again.');
 if(String(f.issuetype?.name||'')!==row.type||String(f.status?.name||'')!==row.status)
  throw Error('Jira '+row.key+' type/status changed after preview.');
 // Parent timestamps may be updated by Jira when a verified child is deleted.
 const hasDeletedChildren=plan.rows.some(other=>other.parentKey===row.key&&deleted.has(other.key));
 if(String(f.updated||'')!==row.updated&&!hasDeletedChildren)
  throw Error('Jira '+row.key+' has changed since the deletion preview.');
}
async function execute({registry,projectId,job,config,token,loadRegister,finalize,request=requestJson,read=readIssue,onProgress=async()=>{},verifiedScope=null}){
 const state=await readJobs(registry,projectId),saved=state.jobs.find(x=>x.id===job.id);
 if(!saved||saved.kind!=='creator-reporter-jira-only-br')throw Error('Deletion job was not found. Review the plan again.');
 if(saved.status==='completed')return saved;
 const plan=saved.plan;
 if(plan.localOnly404)throw Error('Unavailable Epic is a local-only cleanup, not a remote delete job.');
 if(plan.projectId!==projectId)throw Error('Deletion project changed.');
 if(new Date(plan.createdAt).getTime()+MAX_PLAN_AGE<Date.now()&&Object.keys(saved.results||{}).length===0)
  throw Error('Jira deletion preview expired. Refresh before deleting.');
 const allowed=new Set(plan.rows.map(r=>r.key));
 if(!allowed.has(plan.epicKey)||allowed.size!==plan.rows.length)throw Error('Untrusted Jira deletion plan.');
 const persist=()=>saveJobs(registry,projectId,state);
 const verify=async()=>{
  const identity=await getIdentity(config,token,request);
  if(identity.accountId!==plan.actorId||identity.project!==plan.projectKey||identity.site!==plan.site)
   throw Error('Jira account or project changed since deletion approval.');
  const current=await loadRegister();
  if(current.revision!==plan.registerRevision)throw Error('Local BR register changed. Review the deletion again.');
  if((plan.independentLocal||plan.independentDistinct)&&(!verifiedScope||verifiedScope.actor!==identity.accountId||verifiedScope.epicKey!==plan.epicKey||plan.rows.some(row=>!verifiedScope.keys.has(row.key))))
   throw Error('Fresh verified independent publication scope required to resume deletion.');
  const mode=assertNotLocallyOwned(current,plan.brId,plan.rows.map(r=>r.key),(plan.independentLocal||plan.independentDistinct)?verifiedScope:null);
  if(!!plan.independentDistinct!==(mode==='independent-distinct'))throw Error('Local BR publication identity changed since preview. Review the deletion again.');
  const epic=await readOrAbsent(()=>read(config,token,plan.epicKey,request),plan.epicKey);
  if(epic)assertEpic(epic,plan.epicKey,plan.projectKey,plan.brId,identity.accountId);
  return {...identity,epicVisible:!!epic};
 };
 try{
  // Re-scan the complete hierarchy immediately before the FIRST destructive
  // request. If an unseen Story/Task/Subtask appeared after preview, no
  // partial deletion is allowed to begin.
  if(!Object.values(saved.results||{}).some(x=>x.status==='deleted'||x.status==='attempting')){
   await verify();
   const currentRows=await discover(config,token,plan.epicKey,plan.projectKey,{request,read});
   const missing=new Set();
   for(const row of plan.rows)if(!await readOrAbsent(()=>read(config,token,row.key,request),row.key))missing.add(row.key);
   const signature=rows=>JSON.stringify(rows.filter(x=>!missing.has(x.key)).map(x=>[
    x.key,x.parentKey,x.issueId,x.type,x.status,x.updated,x.fingerprint
   ]));
   if(signature(currentRows)!==signature(plan.rows))
    throw Error('Jira Epic hierarchy changed after deletion preview. Review all issues again; nothing deleted.');
  }
  for(const row of plan.rows){
   if(saved.results[row.key]?.status==='deleted')continue;
   const identity=await verify();
   const issue=await readOrAbsent(()=>read(config,token,row.key,request),row.key);
   if(!issue){saved.results[row.key]={status:'deleted',at:now(),disposition:'jira-404-local-only'};await persist();await onProgress({key:row.key,deleted:Object.values(saved.results).filter(x=>x.status==='deleted').length,total:plan.rows.length});continue;}
   if(row.absent404)throw Error('Jira '+row.key+' is visible again; review its identity before deletion.');
   if(saved.results[row.key]?.status==='attempting')throw Error('Deletion of '+row.key+' may have been interrupted. Verify the Jira item manually; no automatic retry.');
   if(!identity.epicVisible)throw Error('BR Epic unavailable; no visible child can be deleted without verified Epic ownership.');
   const completed=new Set(Object.entries(saved.results).filter(([,x])=>x.status==='deleted').map(([key])=>key));
   assertCurrentRow(plan,row,issue,completed);
   const kids=await childrenOfJira(config,token,row.key,request);
   const unplanned=kids.filter(k=>!allowed.has(k));
   if(unplanned.length)throw Error('Jira '+row.key+' gained children outside the approved BR: '+unplanned.join(', '));
   const stillPending=kids.filter(k=>saved.results[k]?.status!=='deleted');
   if(stillPending.length)throw Error('Jira '+row.key+' still has child items; child-first deletion required: '+stillPending.join(', '));
   saved.results[row.key]={status:'attempting',at:now()};await persist();
   try{
    await request(plan.site+'/rest/api/3/issue/'+encodeURIComponent(row.key)+'?deleteSubtasks=false',
     {...auth(config,token),method:'DELETE'});
   }catch(error){
    if(isIssue404(error,row.key)){saved.results[row.key]={status:'deleted',at:now(),disposition:'jira-404-local-only'};await persist();await onProgress({key:row.key,deleted:Object.values(saved.results).filter(x=>x.status==='deleted').length,total:plan.rows.length});continue;}
    if(/HTTP (400|401|403|404|409|412|429)\b/.test(String(error.message||error)))
     saved.results[row.key]={status:'failed',at:now(),reason:clip(error.message||error)};
    await persist();throw error;
   }
   saved.results[row.key]={status:'deleted',at:now()};await persist();
   await onProgress({key:row.key,deleted:Object.values(saved.results).filter(x=>x.status==='deleted').length,total:plan.rows.length});
  }
  // Do not re-fetch the deleted root here. We verified authorization and
  // every issue immediately before the corresponding permanent request.
  const register=await loadRegister();
  if(register.revision!==plan.registerRevision)throw Error('Local BR state changed; deletion completed but audit finalization needs review.');
  if(!saved.finalized){await finalize({...plan,unavailableKeys:plan.rows.filter(row=>saved.results[row.key]?.disposition==='jira-404-local-only').map(row=>row.key)});saved.finalized=true;}
  saved.status='completed';saved.completedAt=now();saved.lastError='';await persist();
  return saved;
 }catch(error){saved.status='partial';saved.lastError=clip(error.message||error,1000);await persist();throw error;}
}
module.exports={getIdentity,readIssue,assertEpic,assertSelection,assertNotLocallyOwned,discover,reconcileIndependentScope,preflight,preview,
 readJobs,saveJobs,createJob,execute,assertCurrentRow};
