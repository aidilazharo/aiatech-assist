'use strict';
// Repair only verified ATGV-published Jira trees. Never change assignment, status or non-role labels.
const routing=require('./jira-role-routing');
const {resolveIssueRole,roleFromType}=require('../media/ba-jira-epics');
const {publishedRoots}=require('./role-jira-inventory');
const roleLabels=labels=>(Array.isArray(labels)?labels:[]).filter(x=>typeof x==='string'&&/^atgv-role-/i.test(x));
const signature=labels=>JSON.stringify([...(labels||[])].sort());
const taskType=type=>/^(?:task|subtask|sub-task|sub task)$/i.test(type)||!!roleFromType(type)&&!/^business requirements?$/i.test(type);
function candidates({items,register,projectKey,verifyMarker}){
 const mapped=new Map(),duplicates=new Set();
 for(const [path,row] of [...Object.entries(register?.synced||{}),...Object.entries(register?.roleTaskMappings||{})]){
  if(!row?.key)continue;
  if(mapped.has(row.key)&&mapped.get(row.key).path!==path)duplicates.add(row.key);
  mapped.set(row.key,{path,row});
 }
 const roots=publishedRoots(items,register,{projectKey,verifyMarker}),members=new Map(),ambiguous=new Set();
 for(const root of roots)for(const key of root.keys){if(members.has(key))ambiguous.add(key);members.set(key,root);}
 const parents=new Set(items.map(x=>x.parentKey).filter(Boolean));
 const byKey=new Map(items.map(x=>[x.key,x]));
 return items.flatMap(item=>{
  const root=members.get(item.key),old=mapped.get(item.key);
  if(!root||ambiguous.has(item.key)||duplicates.has(item.key)||!item.id||!item.updated||!Array.isArray(item.labels))return [];
  if(old&&(old.path.split('/')[0]!==root.id||old.row.issueId&&String(old.row.issueId)!==String(item.id)||old.row.marker&&!item.labels.includes(old.row.marker)))return [];
  const labels=roleLabels(item.labels),hints=[old?.row?.roleId,old?.row?.roleLabel?.replace(/^atgv-role-/i,''),old?.path?.match(/\/ROLE-([^/]+)$/i)?.[1]].filter(Boolean).map(routing.normalizeRole);
  if(hints.some(x=>!x)||new Set(hints).size>1)return [];
  const typeRole=roleFromType(item.type);
  if(typeRole&&hints[0]&&typeRole!==hints[0])return [];
  const rootItem=item.key===root.key;
  // Shared parent roles are displayed from descendants, never manufactured as executable assignments.
  if(!rootItem&&!taskType(item.type)&&!hints.length&&(!/^(?:story|user story|feature)$/i.test(item.type)||parents.has(item.key)))return [];
  const known=hints[0]||typeRole||'';
  const state=resolveIssueRole(item);
  if(labels.length===1&&state.status==='label'&&(!known||state.id===known))return [];
  const aliased=labels.length===1?routing.normalizeRole(labels[0].slice(10)):'';
  const direct=known||aliased||(rootItem?'business-analyst':labels.length>1?'':routing.inferTaskRole(item));
  return [{item,root,roleId:direct,context:{key:item.key,summary:item.summary,type:item.type,parent:byKey.get(item.parentKey)?.summary||'',requirement:byKey.get(root.key)?.summary||'',existingRoles:labels}}];
 });
}
function parseProposal(raw,allowed){
 const parsed=JSON.parse(String(raw).replace(/^\s*```(?:json)?\s*/i,'').replace(/\s*```\s*$/,'').trim());
 if(!Array.isArray(parsed?.roles))throw Error('Invalid AI Jira role repair response.');
 const result=new Map(),seen=new Set();
 for(const row of parsed.roles){
  if(!allowed.has(row?.key)||seen.has(row.key))throw Error('Unexpected or duplicate AI Jira role repair key.');
  seen.add(row.key);const id=routing.normalizeRole(row.roleId);
  if(id&&row.confidence==='high')result.set(row.key,id);
 }
 return result;
}
async function repair({items,register,projectKey,verifyMarker,readIssue,updateLabels,canEdit,classify,shouldContinue=()=>true,limit=80,offset=0}){
 const planned=candidates({items,register,projectKey,verifyMarker}),warnings=[],changed=new Map();
 if(!planned.length)return {changed,warnings,pending:0,nextOffset:0};
 if(!shouldContinue()||!await canEdit())return {changed,warnings:['Jira role repair requires Edit Issues permission.'],pending:planned.length,nextOffset:0};
 const start=Math.max(0,Math.floor(Number(offset)||0))%planned.length;
 const batch=planned.slice(start).concat(planned.slice(0,start)).slice(0,limit),verified=[];
 for(const entry of batch){
  if(!shouldContinue())break;
  try{
   const live=await readIssue(entry.item.key),f=live?.fields||{};
   if(live?.key!==entry.item.key||String(live.id)!==String(entry.item.id)||f.project?.key!==projectKey||String(f.updated)!==String(entry.item.updated)||String(f.parent?.key||'')!==String(entry.item.parentKey||'')||String(f.issuetype?.name||'')!==entry.item.type||signature(f.labels)!==signature(entry.item.labels))throw Error('Jira issue changed before repair.');
   verified.push({...entry,live,context:{...entry.context,description:typeof f.description==='string'?f.description.slice(0,3500):JSON.stringify(f.description||{}).slice(0,3500)}});
  }catch(error){warnings.push(entry.item.key+': '+String(error.message||error).slice(0,160));}
 }
 const ai=verified.filter(x=>!x.roleId),proposals=new Map();
 for(let i=0;i<ai.length&&shouldContinue();i+=15){
  const chunk=ai.slice(i,i+15);
  try{
   const raw=await classify(chunk.map(x=>x.context));
   for(const [key,id] of parseProposal(raw,new Set(chunk.map(x=>x.item.key))))proposals.set(key,id);
  }catch(error){warnings.push('AI role classification deferred: '+String(error.message||error).slice(0,160));}
 }
 for(const entry of verified){
  if(!shouldContinue())break;
  // Only unassigned, unstarted tasks with no existing role label can fall
  // back to PM triage. Do not resolve conflicting ownership or role evidence by guessing.
  const f=entry.live.fields||{};
  const fallback=!entry.roleId&&!proposals.has(entry.item.key)&&entry.item.key!==entry.root.key&&
   !roleLabels(f.labels).length&&!f.assignee?.accountId&&!roleFromType(f.issuetype?.name)&&
   String(f.status?.statusCategory?.key||'').toLowerCase()==='new';
  const id=entry.roleId||proposals.get(entry.item.key)||(fallback?'project-manager':''),label=routing.roleLabel(id);
  if(!label)continue;
  try{
   const current=await readIssue(entry.item.key),f=current?.fields||{},old=entry.live.fields;
   if(current?.key!==entry.item.key||String(current.id)!==String(entry.live.id)||f.project?.key!==projectKey||String(f.updated)!==String(old.updated)||String(f.parent?.key||'')!==String(old.parent?.key||'')||String(f.issuetype?.name||'')!==String(old.issuetype?.name||'')||signature(f.labels)!==signature(old.labels))throw Error('Jira issue changed during role analysis.');
   if(roleFromType(f.issuetype?.name)&&roleFromType(f.issuetype?.name)!==id)throw Error('Role conflicts with Jira issue type.');
   const existing=roleLabels(f.labels),ops=[...existing.filter(x=>x!==label).map(remove=>({remove})),...(!existing.includes(label)?[{add:label}]:[])];
   if(!ops.length||!shouldContinue())continue;
   await updateLabels(entry.item.key,ops);
   const checked=await readIssue(entry.item.key),cf=checked?.fields||{};
   if(checked?.key!==entry.item.key||String(checked.id)!==String(current.id)||cf.project?.key!==projectKey||signature(roleLabels(cf.labels))!==signature([label]))throw Error('Jira did not verify the repaired role label.');
   changed.set(entry.item.key,{...entry.item,labels:cf.labels,updated:String(cf.updated||entry.item.updated),assigneeId:String(cf.assignee?.accountId||''),assignee:String(cf.assignee?.displayName||cf.assignee?.accountId||''),status:String(cf.status?.name||entry.item.status),statusCategory:String(cf.status?.statusCategory?.key||entry.item.statusCategory)});
  }catch(error){warnings.push(entry.item.key+': '+String(error.message||error).slice(0,160));}
 }
 const pending=planned.length-changed.size;
 if(pending)warnings.push(pending+' Jira role record(s) await verified repair; unresolved tasks remain blocked.');
 return {changed,warnings,pending,nextOffset:planned.length>batch.length?(start+batch.length)%planned.length:0};
}
module.exports={candidates,parseProposal,repair};
