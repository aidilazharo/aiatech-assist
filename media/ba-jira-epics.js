'use strict';
// Read-only discovery of Jira Epics whose approval evidence is not present in
// the active ATGV BR register. Never infer approval, publish, or mutate mappings.
(function(root,factory){
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 else root.ATGVBAJiraEpics=api;
})(typeof window!=='undefined'?window:globalThis,function(){
 const keyPattern=/^[A-Z][A-Z0-9_]{0,15}-[1-9][0-9]*$/;
 function brFromSummary(summary){
  const match=/^\s*(BR-[0-9]+)\s*(?:[:·.\-–—]|\s|$)/i.exec(String(summary||''));
  return match?match[1].toUpperCase():'';
 }
 function unlinkedEpics(items,linkedKeys=[],projectKey=''){
  const keyPrefix=String(projectKey||'').trim().toUpperCase();
  if(!/^[A-Z][A-Z0-9_]{0,15}$/.test(keyPrefix))return [];
  const linked=new Set([...linkedKeys].map(value=>String(value||'').toUpperCase()));
  const seen=new Set(),issues=[];
  for(const raw of Array.isArray(items)?items:[]){
   const key=String(raw?.key||'').toUpperCase();
   if(!keyPattern.test(key)||!key.startsWith(keyPrefix+'-')||seen.has(key))continue;
   seen.add(key);
   issues.push({key,type:String(raw.type||''),summary:String(raw.summary||'').slice(0,250),status:String(raw.status||'').slice(0,80),
    reporter:String(raw.reporter||''),reporterId:String(raw.reporterId||''),...(raw.verifiedOwnedPublication===true?{verifiedOwnedPublication:true}:{}),
    parentKey:String(raw.parentKey||'').toUpperCase(),sourceStoryKey:String(raw.sourceStoryKey||'').toUpperCase()});
  }
  const children=new Map();
  for(const issue of issues){
   for(const parent of new Set([issue.parentKey,issue.sourceStoryKey].filter(Boolean))){
    if(!children.has(parent))children.set(parent,[]);
    children.get(parent).push(issue.key);
   }
  }
  function descendants(key){
   const visited=new Set([key]),queue=[key];
   for(let i=0;i<queue.length&&i<20000;i++){
    for(const child of children.get(queue[i])||[]){if(visited.has(child))continue;visited.add(child);queue.push(child);}
   }
   return visited.size-1;
  }
  return issues.filter(issue=>issue.type.trim().toLowerCase()==='epic'&&!linked.has(issue.key)).map(issue=>({
   key:issue.key,summary:issue.summary,status:issue.status,brId:brFromSummary(issue.summary),
   reporter:issue.reporter,reporterId:issue.reporterId,...(issue.verifiedOwnedPublication?{verifiedOwnedPublication:true}:{}),linkedIssueCount:descendants(issue.key)
  })).sort((a,b)=>a.key.localeCompare(b.key,undefined,{numeric:true}));
 }
 // Merge the local BR register with Jira's actual project inventory for display.
 // A local approval is linked only by stored Jira keys and verified parent links;
 // a BR-looking Jira summary alone never associates it with local evidence.
 function combine(items,groups,projectKey){
  const issues=Array.isArray(items)?items:[],records=Array.isArray(groups)?groups:[];
  const normalized=value=>String(value||'').trim().toUpperCase();
  const refs=[],roots=new Map(),known=new Set(),children=new Map(),byKey=new Map();
  const rows=issues.map(issue=>({...issue,_isJiraIssue:true,_brRefs:[],_brRoots:[],brLabel:''}));
  for(const row of rows){
   const key=normalized(row.key);if(!key)continue;if(!byKey.has(key))byKey.set(key,row);
   for(const parent of new Set([normalized(row.parentKey),normalized(row.sourceStoryKey)].filter(Boolean))){
    if(parent===key)continue;if(!children.has(parent))children.set(parent,[]);children.get(parent).push(key);
   }
  }
  function addRoot(key,ref){if(!key)return;if(!roots.has(key))roots.set(key,[]);roots.get(key).push(ref);}
  for(const [index,group] of records.entries()){
   const id=String(group?.id||'').trim(),snapshots=Array.isArray(group?.snapshots)?group.snapshots:[];
   const rootKeys=new Set(),allKeys=new Set();
   for(const {br} of snapshots){
    const key=normalized(br?.jiraKey);if(key){rootKeys.add(key);allKeys.add(key);}
    for(const issue of br?.jiraIssues||[]){
     const issueKey=normalized(issue?.key);if(!issueKey)continue;allKeys.add(issueKey);
     if((id&&String(issue.path||'')===id)||String(issue.kind||'').toLowerCase()==='epic')rootKeys.add(issueKey);
    }
   }
   for(const key of allKeys)known.add(key);
   const latest=snapshots[0]?.br||{},latestKeys=new Set((latest.jiraIssues||[]).map(item=>normalized(item?.key)).filter(Boolean));
   if(!latestKeys.size&&latest.jiraKey)latestKeys.add(normalized(latest.jiraKey));
   const ref={kind:'local',id,scopeId:id||'local-index:'+index,label:id||'Local BR without ID',title:String(group?.title||id||'Business Requirement'),
    sourceName:String(latest.sourceName||''),hasAnswers:snapshots.some(s=>Object.keys(s.cycle?.discoveryAnswers||{}).length>0),linkedIssueCount:latestKeys.size,rootKey:normalized(latest.jiraKey),rootKeys:[...rootKeys],keys:[...allKeys]};
   refs.push(ref);for(const key of rootKeys)addRoot(key,ref);
  }
  // Jira-only Epics retain their own identity and cannot inherit local answers.
  const unlinked=unlinkedEpics(issues,known,projectKey);
  for(const epic of unlinked){
   const ref={kind:'jira',id:epic.brId,scopeId:'jira:'+epic.key,label:epic.brId||(epic.verifiedOwnedPublication?epic.key:'Jira-only Epic'),title:epic.summary,...(epic.verifiedOwnedPublication?{verifiedOwnedPublication:true}:{}),
    hasAnswers:false,linkedIssueCount:epic.linkedIssueCount,rootKey:epic.key,keys:[epic.key]};
   refs.push(ref);addRoot(epic.key,ref);
  }
  const assigned=new Map(),queue=[];
  for(const ref of refs)for(const key of ref.keys)queue.push([key,ref]);
  for(let i=0;i<queue.length;i++){
   const [key,ref]=queue[i];if(!assigned.has(key))assigned.set(key,new Set());const found=assigned.get(key);
   if(found.has(ref))continue;found.add(ref);
   for(const child of children.get(key)||[])queue.push([child,ref]);
  }
  for(const row of rows){
   const key=normalized(row.key);row._brRefs=[...(assigned.get(key)||[])];row._brRoots=roots.get(key)||[];
   row.brLabel=row._brRefs.map(ref=>ref.label).join(', ');
   row.brSearch=row._brRefs.map(ref=>ref.title).join(' ');
  }
  const localOnly=[];
  for(const ref of refs.filter(item=>item.kind==='local')){
   const visible=ref.rootKeys.some(key=>byKey.has(key));
   if(!visible)localOnly.push({key:ref.rootKey,type:'Business Requirement',summary:ref.title,status:'Approved locally',creator:'',created:'',
    _isJiraIssue:false,_brRefs:[ref],_brRoots:[ref],brLabel:ref.label,brSearch:ref.title});
  }
  return {rows:[...localOnly,...rows],refs,unlinked};
 }
 const roles=Object.freeze({"business-analyst":"Business Analyst","solution-architect":"Solution Architect","ux-designer":"UI/UX Designer","software-developer":"Developer","project-manager":"Project Manager","qa-engineer":"QA Engineer","uat-tester":"UAT Tester","product-owner":"Product Owner","scrum-master":"Scrum Master","security-engineer":"Security Engineer","data-engineer":"Data Engineer / DBA","technical-writer":"Technical Writer","operations-support":"Operations / Support","release-manager":"Release / DevOps","technical-lead":"Technical Lead","business-owner":"Business Owner / Approver","ai-ml-engineer":"AI / ML Engineer","compliance-officer":"Compliance / Risk Officer"});
 // Exact Jira issue-type names only; never infer a role from an assignee or generic Story.
 const typeRoles=Object.freeze({
  'business requirement':'business-analyst','business requirements':'business-analyst',
  'solution architecture':'solution-architect','architecture review':'solution-architect',
  'ui/ux design':'ux-designer','ux design':'ux-designer',
  'development task':'software-developer','developer task':'software-developer',
  'qa test case':'qa-engineer','qa verification':'qa-engineer',
  'uat test case':'uat-tester','user acceptance test case':'uat-tester','user acceptance testing':'uat-tester',
  'project coordination':'project-manager','project management':'project-manager',
  'security review':'security-engineer','data engineering':'data-engineer',
  'technical documentation':'technical-writer','release management':'release-manager',
  'operations support':'operations-support','product ownership':'product-owner',
  'scrum management':'scrum-master','compliance review':'compliance-officer',
  'ai/ml engineering':'ai-ml-engineer','technical leadership':'technical-lead','business approval':'business-owner'
 });
 function roleFromType(type){
  const name=String(type||'').trim().toLowerCase().replace(/[_-]+/g,' ').replace(/\s+/g,' ');
  return Object.hasOwn(typeRoles,name)?typeRoles[name]:'';
 }
 function resolveIssueRole(item){
  const inferred=roleFromType(item?.type||item?.issueType);
  const ids=[...new Set((Array.isArray(item?.labels)?item.labels:[]).filter(label=>typeof label==='string'&&/^atgv-role-/i.test(label)).map(label=>label.toLowerCase().slice(10)))];
  if(ids.length){
   if(ids.length!==1||!Object.hasOwn(roles,ids[0])||(inferred&&inferred!==ids[0]))return {id:'',status:'conflict'};
   return {id:ids[0],status:'label'};
  }
  return inferred?{id:inferred,status:'inferred'}:{id:'',status:'unknown'};
 }
 function roleName(item){
  const result=resolveIssueRole(item);
  return result.status==='conflict'?'Needs role review':roles[result.id]||'Not specified';
 }
 // Canonical registry mappings can supply a display role for legacy unlabeled tasks.
 // A conflicting live Jira label always wins over the display hint; never grant permissions here.
 function displayRoleId(row){
  const direct=resolveIssueRole(row);
  return direct.status==='conflict'?'':direct.id||(row.roleMappingVerified===true&&Object.hasOwn(roles,row.taskRole)?row.taskRole:'');
 }
 // Parent roles are display-only: derive them from actual linked descendants.
 function displayRoles(rows){
  const byKey=new Map(rows.map(row=>[row.key,row])),children=new Map();
  for(const row of rows)for(const parent of new Set([row.parentKey,row.sourceStoryKey].filter(Boolean))){
   if(parent!==row.key&&byKey.has(parent)){if(!children.has(parent))children.set(parent,[]);children.get(parent).push(row.key);}
  }
  return rows.map(row=>{
   const direct=resolveIssueRole(row);
   if(direct.status==='conflict')return {...row,roleName:'Needs role review',roleNames:['Needs role review']};
   const id=displayRoleId(row),parent=/^(epic|business requirements?|features?|(?:user )?stor(?:y|ies))$/i.test(row.type||row.issueType||'');
   if(!parent){const name=roles[id]||'Role repair required';return {...row,roleName:name,roleNames:[name]};}
   const visited=new Set([row.key]),queue=[row.key],ids=new Set(id?[id]:[]);
   for(const [role,scope] of Object.entries(row.roleScopes||{}))if(scope?.count>0&&Object.hasOwn(roles,role))ids.add(role);
   for(let i=0;i<queue.length;i++)for(const key of children.get(queue[i])||[]){
    if(visited.has(key))continue;visited.add(key);
    const child=byKey.get(key);if(/^(epic|business requirements?)$/i.test(child.type||child.issueType||''))continue;
    const role=displayRoleId(child);if(role)ids.add(role);
    queue.push(key);
   }
   const names=[...ids].map(id=>roles[id]).sort();
   return {...row,roleName:names.length?names.join(', '):'Role repair required',roleNames:names.length?names:['Role repair required']};
  });
 }
 // Active Jira inventory must never resurrect a missing Epic from a local
 // completed snapshot. Retain the underlying approved BR and audit history.
 // Absence is only meaningful after a complete, successful project scan.
 function activeGroups(groups,items,projectKey,{complete=false,verification={}}={}){
  const key=String(projectKey||'').trim().toUpperCase();
  const visible=new Set((items||[]).map(row=>String(row.key||'').toUpperCase()));
  const unavailable=new Set(Object.values(verification||{}).filter(row=>row.projectKey===key&&row.status==='verification-required'&&row.nodePath===row.brId).map(row=>String(row.key||'').toUpperCase()));
  return (groups||[]).filter(group=>{
   const latest=group.snapshots?.[0]?.br;
   const root=String(latest?.jiraKey||(latest?.jiraIssues||[]).find(row=>row.path===group.id)?.key||'').toUpperCase();
   if(!root||!root.startsWith(key+'-'))return true;
   if(visible.has(root))return true;
   return !unavailable.has(root)&&!complete;
  });
 }
 function projectRows(items,groups,projectKey){return combine(items,groups,projectKey).rows.filter(row=>row._isJiraIssue!==false).map(row=>({...row,roleName:roleName(row)}));}
 function roleRows(rows,roleId){const keys=new Set(),byKey=new Map(rows.map(r=>[r.key,r]));for(const r of rows){if(r.taskRole===roleId||resolveIssueRole(r).id===roleId||r.roleScopes?.[roleId]?.count>0){keys.add(r.key);for(const key of r.roleScopes?.[roleId]?.keys||[])keys.add(key);}}
const queue=[...keys];for(let i=0;i<queue.length;i++){const r=byKey.get(queue[i]);if(!r)continue;for(const key of [r.parentKey,r.sourceStoryKey,r.publishedRootKey,...(r._brRefs||[]).map(ref=>ref.rootKey)])if(byKey.has(key)&&!keys.has(key)){keys.add(key);queue.push(key);}}
return rows.filter(r=>keys.has(r.key));}
 function visibleRoleBrRoots(rows,roleId){
  const visible=(Array.isArray(rows)?rows:[]).filter(row=>row&&!row.brHidden&&row.key);
  const hiddenKeys=new Set((Array.isArray(rows)?rows:[]).filter(row=>row?.brHidden).map(row=>row.key));
  const byKey=new Map(visible.map(row=>[row.key,row]));
  const isRoot=row=>!!row&&(row.brRoot||/^(?:epic|br|business requirements?)$/i.test(String(row.type||row.issueType||'')));
  const roots=visible.filter(isRoot).map(row=>({...row,brId:row.brId||brFromSummary(row.summary)})).filter(row=>/^BR-\d+$/i.test(row.brId||''));
  const rootByKey=new Map(roots.map(row=>[row.key,row]));
  const duplicates=new Map(),scoped=new Map(),found=new Set();
  if(!Object.hasOwn(roles,roleId))return [];
  for(const root of roots){
   duplicates.set(root.brId,(duplicates.get(root.brId)||0)+1);
   for(const key of root.roleScopes?.[roleId]?.keys||[]){
    if(!scoped.has(key))scoped.set(key,new Set());
    scoped.get(key).add(root.key);
   }
  }
  for(const task of visible){
   if(isRoot(task))continue;
   const resolved=resolveIssueRole(task);
   if(resolved.status==='conflict'||(resolved.id?resolved.id!==roleId:!(task.roleMappingVerified===true&&task.taskRole===roleId)))continue;
   const linked=new Set(),seen=new Set([task.key]),queue=[task.parentKey,task.sourceStoryKey].filter(Boolean);
   let hiddenAncestor=false;
   for(let i=0;i<queue.length;i++){
    const key=queue[i];if(seen.has(key))continue;seen.add(key);
    const parent=byKey.get(key);if(!parent){if(hiddenKeys.has(key))hiddenAncestor=true;continue;}
    if(isRoot(parent)){linked.add(key);continue;}
    queue.push(...[parent.parentKey,parent.sourceStoryKey].filter(Boolean));
   }
   // Published identity and canonical task scopes can recover incomplete parent chains;
   // contradictory roots or hidden ancestors never qualify.
   if(hiddenAncestor)continue;
   if(task.publishedRootKey)linked.add(task.publishedRootKey);
   for(const key of scoped.get(task.key)||[])linked.add(key);
   if(linked.size!==1)continue;
   const root=rootByKey.get([...linked][0]);
   if(root&&(!task.brId||task.brId===root.brId))found.add(root.key);
  }
  return roots.filter(root=>found.has(root.key)).map(root=>({...root,duplicate:(duplicates.get(root.brId)||0)>1})).sort((a,b)=>a.brId.localeCompare(b.brId,undefined,{numeric:true})||a.key.localeCompare(b.key));
 }
 return {brFromSummary,unlinkedEpics,combine,roleFromType,resolveIssueRole,roleName,displayRoles,projectRows,activeGroups,roleRows,visibleRoleBrRoots};
});
