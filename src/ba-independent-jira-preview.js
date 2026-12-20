'use strict';
// Logical Jira preview for an independent BR cycle. No remote mutations.
// Paths retain the permanent cycle/requirement identity; these are NOT
// numeric published BR IDs, issue type IDs or Jira issue keys.
const crypto=require('node:crypto');
const workflow=require('./br-workflow');
const quality=require('./jira-preview-quality');
const details=require('./jira-preview-details');
const grill=require('./ba-independent-grill');
const roleRouting=require('./jira-role-routing');
const hash=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
// Preserve existing publication bindings: only hand off from completed, supported records.
function grillHandoff(state,{legacy=false}={}){
 const record=state.grill;
 return record?.completed&&(record.deferred!==undefined||record.stoppedEarly)?grill.deferredFor(record,{legacy}):[];
}
const BA_SCOPE_VERSION=4;
function isBAPlanItem(item){
 return ['Epic','Feature','Story'].includes(item.kind)||
  (['Role','Task'].includes(item.kind)&&roleRouting.normalizeRole(item.roleId)==='business-analyst');
}
const editableFields=['summary','description','acceptanceCriteria','definitionOfDone'];
function normalizeEdits(edits){
 if(!Array.isArray(edits)||edits.length>500)throw Error('Invalid Jira work item edits.');
 const paths=new Set(),clean=[];let size=0;
 for(const edit of edits){
  if(!edit||typeof edit.path!=='string'||!edit.path||edit.path.length>512||paths.has(edit.path)||
    Object.keys(edit).some(k=>k!=='path'&&!editableFields.includes(k))||
    editableFields.some(k=>typeof edit[k]!=='string'))throw Error('Invalid Jira work item edit.');
  paths.add(edit.path);
  const fields=details.normalizeDetails(Object.fromEntries(editableFields.map(k=>[k,edit[k]])));
  const entry={path:edit.path,...fields};size+=Buffer.byteLength(JSON.stringify(entry));
  if(size>240000)throw Error('Jira work item edits exceed the safe size limit.');
  clean.push(entry);
 }
 return clean;
}
// Read-only reconstruction is also needed when validating preserved archived evidence.
function prepare(state,{validateArchived=false,preserveSaved=false}={}){
 if(!state.source||!state.review?.confirmed||!state.requirements?.length)throw Error('Automatic discovery, AI review and requirement generation must complete first.');
 if((state.archivedAt&&!validateArchived)||state.transfer)throw Error('Restore the draft or finish its transfer before preparing Jira work.');
 const rows=state.requirements.map(r=>({id:r.id,status:'approved',approvedContent:r,jiraHierarchyVersion:2}));
 // The approved flag is used ONLY in this temporary projection to reuse
 // the legacy hierarchy builder. It does not approve or mutate the BR.
 // Keep recorded publications reproducible. Unpublished drafts always
 // project the current BA-only scope unless we are checking historical evidence.
 const baOnly=state.jiraRoleCoverageVersion===BA_SCOPE_VERSION||(!state.publicationJournal&&!preserveSaved);
 const roots=new Map(state.requirements.map(r=>[r.id,r]));
 const items=workflow.flattenApproved(rows,{expandedUX:state.jiraRoleCoverageVersion>=2,baOnly}).map(item=>{
  const root=[...roots.keys()].find(id=>item.path===id||item.path.startsWith(id+'/'));
  // Version 3 applies PM triage only to new plans; preserve prior publication fingerprints.
  if(!baOnly&&state.jiraRoleCoverageVersion===3&&item.kind==='Task'&&!item.roleId&&!item.roleLabel)item={...item,roleId:'project-manager',roleLabel:'atgv-role-project-manager'};
  const jiraDetails=details.generalize(item,roots.get(root)||{},undefined,state.automaticGeneralization===true);
  return {...item,action:'create',jiraDetails,marker:'atgv-'+hash([state.projectId,item.path]).slice(0,24)};
 });
 // Only new/migrated Grill records affect the preview; historical approved bindings stay unchanged.
 // Existing saved plans must reconstruct the exact Jira payload they were bound to.
 const legacy=!baOnly&&!!state.jiraPlan&&!state.jiraPlan.grillHandoffScope;
 const handoff=grillHandoff(state,{legacy});
 const open=baOnly?grill.onlyBA(handoff):handoff,lockedDescriptions=new Map();
 const appendHandoff=(item,text)=>{lockedDescriptions.set(item.path,text);item.description+=text;};
 if(open.length){
  const groups=new Map();for(const q of open){const role=grill.questionRole(q);if(!groups.has(role))groups.set(role,[]);groups.get(role).push(q);}
  const epic=items.find(i=>i.kind==='Epic');
  // Source-wide gaps have no verified story mapping. Put the full decision register on the cycle's first Epic and route each group to one role work item, without inventing a specific story relationship.
  const section='Open questions / decisions (ATGV Grill handoff — unresolved, not acceptance criteria)';
  const format=qs=>qs.map(q=>'- ['+grill.questionRole(q)+'] '+q.question).join('\n');
  appendHandoff(epic,'\n\n'+section+'\nScope: entire BR cycle '+state.id+'; confirm the affected stories before implementation.\n'+format(open));
  for(const [role,qs] of groups){
   const target=items.find(i=>(baOnly?roleRouting.normalizeRole(i.roleId):i.roleId)===role&&i.kind==='Role')||items.find(i=>i.roleId===role&&i.kind==='Task');
   if(target){appendHandoff(target,'\n\n'+section+'\n'+format(qs)+'\nRecord the confirmed answer and evidence before affected work is completed.');continue;}
   const story=items.find(i=>i.kind==='Story'&&i.issueLevel==='standard');
   if(!story)continue; // Epic remains the canonical fallback when no valid subtask parent exists.
   const path=story.path+'/GRILL-'+role.toUpperCase();
   const item={path,parent:story.path,storyPath:story.path,kind:'Task',title:'Resolve open questions — '+(roleRouting.roleChoices().find(r=>r.id===role)?.name||role),description:section+'\nCycle-wide handoff; confirm affected stories.\n'+format(qs),roleId:role,roleLabel:roleRouting.roleLabel(role),action:'create',marker:'atgv-'+hash([state.projectId,path]).slice(0,24),jiraDetails:{acceptanceCriteria:'All listed questions have an authorized answer or an explicit documented decision to defer; affected work remains blocked until required decisions are resolved.',definitionOfDone:'[ ] Record answer, decision owner and evidence for each question.\n[ ] Identify affected stories and communicate the decision.'}};
   lockedDescriptions.set(item.path,item.description);
   items.push(item);
  }
 }
 const edits=new Map(normalizeEdits(state.jiraPreviewEdits||[]).map(edit=>[edit.path,edit]));
 const editorItems=items.map(item=>{
  const locked=lockedDescriptions.get(item.path)||'',maxDescription=Math.max(0,32000-(locked.trim()?locked.trim().length+2:0));
  const prefix=item.kind==='Epic'?item.path+': ':'';
  const original={path:item.path,summary:item.title.slice(prefix.length),description:locked?item.description.slice(0,-locked.length):item.description,
   acceptanceCriteria:item.jiraDetails.acceptanceCriteria,definitionOfDone:item.jiraDetails.definitionOfDone};
  const edit=edits.get(item.path);
  if(edit){
   if((original.acceptanceCriteria&&!edit.acceptanceCriteria)||(original.definitionOfDone&&!edit.definitionOfDone)||
      (!locked&&!edit.description))throw Error('Keep the required description and checks for this Jira work item.');
   if(edit.description.length>maxDescription)throw Error('Jira description and its required handoff exceed 32,000 characters. Shorten the editable description.');
   item.title=prefix+edit.summary;
   item.description=[edit.description,locked.trim()].filter(Boolean).join('\n\n');
   item.jiraDetails={...item.jiraDetails,acceptanceCriteria:edit.acceptanceCriteria,definitionOfDone:edit.definitionOfDone};
   edits.delete(item.path);
  }
  return {...(edit||original),kind:item.kind,parent:item.parent,roleId:item.roleId,prefix,locked:locked.trim(),maxSummary:254-prefix.length,maxDescription};
 });
 if(edits.size&&(!baOnly||state.jiraRoleCoverageVersion===BA_SCOPE_VERSION))throw Error('A Jira work item changed. Reopen the current preview before editing.');
 const assessment=quality.assess(items,{});
 if(open.length)assessment.warnings.push({path:state.id,problem:open.length+' unresolved Grill questions will be published in the Jira Epic decision register and '+(baOnly?'BA work items':'role work items')+' where available. Resolve before affected implementation or acceptance.'});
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
 const evidence={schema:1,projectId:state.projectId,cycleId:state.id,ownerId:state.ownerId,source:state.source,answers:state.answers,review:state.review,requirements:state.requirements,items,warnings:assessment.warnings};
 // Old approved plans retain their byte-for-byte verified hashes. New plans
 // do not depend on JSON property ordering; array order stays meaningful.
 const legacyBinding=state.jiraPlan&&hash(evidence);
 const binding=legacyBinding&&state.jiraPlan.binding===legacyBinding?legacyBinding:
  crypto.createHash('sha256').update(JSON.stringify(evidence,(_key,value)=>
   value&&typeof value==='object'&&!Array.isArray(value)
    ?Object.fromEntries(Object.keys(value).sort().map(key=>[key,value[key]])):value)).digest('hex');
 return {binding,items,assessment,editorItems,grillHandoffScope:legacy?undefined:'ba-only'};
}
// Compare only the preview the BA already saw and the verified latest preview.
function changes(before,after){
 const latest=new Map(after.items.map(item=>[item.path,item])),result=[];
 for(const old of before.items){
  const current=latest.get(old.path);
  if(!current){result.push({path:old.path,change:'Removed'});continue;}
  latest.delete(old.path);
  const fields=['title','description','parent','kind','roleId','roleLabel'].filter(key=>old[key]!==current[key]);
  for(const [key,label] of [['acceptanceCriteria','Acceptance criteria'],['definitionOfDone','Definition of Done']])
   if(old.jiraDetails?.[key]!==current.jiraDetails?.[key])fields.push(label);
  if(fields.length)result.push({path:old.path,change:'Changed: '+fields.map(key=>key==='title'?'summary':key).join(', ')});
 }
 for(const item of latest.values())result.push({path:item.path,change:'Added'});
 return result;
}
function markdown(state,plan){
 const out=['# Jira work item preview (not published)','',state.title,'','Cycle: '+state.id,'','Plan SHA-256: '+plan.binding,'','Logical hierarchy only. Actual Jira issue types, required fields, permissions and numeric BR identifiers have not been validated. No Jira writes are performed.','',
 '## Validation','',...plan.assessment.errors.map(x=>'- BLOCKER: '+x.path+' — '+x.problem),...plan.assessment.warnings.map(x=>'- WARNING: '+x.path+' — '+x.problem),'','## Work items',''];
 for(const i of plan.items)out.push('### '+i.kind+' · '+i.title,'','Path: '+i.path,'','Parent: '+(i.parent||'None'),'','Role: '+(i.roleId||'Not assigned'),'','Traceability marker: '+i.marker,'',i.description,'',...(i.jiraDetails.acceptanceCriteria?['Acceptance criteria: '+i.jiraDetails.acceptanceCriteria,'']:[]),...(i.jiraDetails.definitionOfDone?['Definition of done: '+i.jiraDetails.definitionOfDone,'']:[]));
 return out.join('\n');
}
module.exports={BA_SCOPE_VERSION,isBAPlanItem,prepare,changes,markdown,grillHandoff,normalizeEdits};
