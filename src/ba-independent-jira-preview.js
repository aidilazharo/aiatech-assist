'use strict';
// Logical Jira preview for an independent BR cycle. No remote mutations.
// Paths retain the permanent cycle/requirement identity; these are NOT
// numeric published BR IDs, issue type IDs or Jira issue keys.
const crypto=require('node:crypto');
const workflow=require('./br-workflow');
const quality=require('./jira-preview-quality');
const details=require('./jira-preview-details');
const hash=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
// Read-only reconstruction is also needed when validating preserved archived evidence.
function prepare(state,{validateArchived=false}={}){
 if(!state.source||!state.review?.confirmed||!state.requirements?.length)throw Error('Automatic discovery, AI review and requirement generation must complete first.');
 if((state.archivedAt&&!validateArchived)||state.transfer)throw Error('Restore the draft or finish its transfer before preparing Jira work.');
 const rows=state.requirements.map(r=>({id:r.id,status:'approved',approvedContent:r,jiraHierarchyVersion:2}));
 // The approved flag is used ONLY in this temporary projection to reuse
 // the legacy hierarchy builder. It does not approve or mutate the BR.
 const roots=new Map(state.requirements.map(r=>[r.id,r]));
 const items=workflow.flattenApproved(rows,{expandedUX:state.jiraRoleCoverageVersion>=2}).map(item=>{
  const root=[...roots.keys()].find(id=>item.path===id||item.path.startsWith(id+'/'));
  // Version 3 applies PM triage only to new plans; preserve prior publication fingerprints.
  if(state.jiraRoleCoverageVersion===3&&item.kind==='Task'&&!item.roleId&&!item.roleLabel)item={...item,roleId:'project-manager',roleLabel:'atgv-role-project-manager'};
  const jiraDetails=details.generalize(item,roots.get(root)||{},undefined,state.automaticGeneralization===true);
  return {...item,action:'create',jiraDetails,marker:'atgv-'+hash([state.projectId,item.path]).slice(0,24)};
 });
 const assessment=quality.assess(items,{});
 if(state.decisionDraft)assessment.warnings.push({path:state.id,problem:'Configurable draft requirements: unresolved policies are not approved facts. Affected business execution must remain blocked until authorized configuration is available.'});
 const seen=new Set(),markers=new Set();
 for(const item of items){
  const root=[...roots.keys()].find(id=>item.path===id||item.path.startsWith(id+'/'));
  if(!root||seen.has(item.path)||markers.has(item.marker)||item.parent&&!seen.has(item.parent))assessment.errors.push({path:item.path,problem:'Duplicate, missing or unordered BR traceability path'});
  if(item.kind==='Epic'&&item.parent!==null)assessment.errors.push({path:item.path,problem:'Epic must be a root'});
  if(!String(item.description||'').trim())assessment.errors.push({path:item.path,problem:'Missing issue description'});
  if(String(item.title||'').length>254||/[\r\n]/.test(item.title))assessment.errors.push({path:item.path,problem:'Jira summary must be a single line up to 254 characters'});
  seen.add(item.path);markers.add(item.marker);
 }
 if(!items.length||items.filter(x=>x.kind==='Epic').length!==roots.size)assessment.errors.push({path:state.id,problem:'Missing requirement root'});
 assessment.counts.conflict=assessment.errors.length;assessment.eligible=!assessment.errors.length;
 const binding=hash({schema:1,projectId:state.projectId,cycleId:state.id,ownerId:state.ownerId,source:state.source,answers:state.answers,review:state.review,requirements:state.requirements,items,warnings:assessment.warnings});
 return {binding,items,assessment};
}
function markdown(state,plan){
 const out=['# Jira work item preview (not published)','',state.title,'','Cycle: '+state.id,'','Plan SHA-256: '+plan.binding,'','Logical hierarchy only. Actual Jira issue types, required fields, permissions and numeric BR identifiers have not been validated. No Jira writes are performed.','',
 '## Validation','',...plan.assessment.errors.map(x=>'- BLOCKER: '+x.path+' — '+x.problem),...plan.assessment.warnings.map(x=>'- WARNING: '+x.path+' — '+x.problem),'','## Work items',''];
 for(const i of plan.items)out.push('### '+i.kind+' · '+i.title,'','Path: '+i.path,'','Parent: '+(i.parent||'None'),'','Role: '+(i.roleId||'Not assigned'),'','Traceability marker: '+i.marker,'',i.description,'',...(i.jiraDetails.acceptanceCriteria?['Acceptance criteria: '+i.jiraDetails.acceptanceCriteria,'']:[]),...(i.jiraDetails.definitionOfDone?['Definition of done: '+i.jiraDetails.definitionOfDone,'']:[]));
 return out.join('\n');
}
module.exports={prepare,markdown};
