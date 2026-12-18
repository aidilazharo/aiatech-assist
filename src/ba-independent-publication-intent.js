'use strict';
// Preparation evidence only: no numeric allocation, Jira writes or authorization.
const crypto=require('node:crypto'),preview=require('./ba-independent-jira-preview');
const hash=v=>crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');
const {fieldSection}=require('./jira-preview-details');
const numeric=v=>typeof v==='string'&&/^[1-9][0-9]*$/.test(v);
const sha=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function planOf(state,actor,{validateArchived=false}={}){
 const plan=preview.prepare(state,{validateArchived});
 if(state.ownerId!==actor||state.transfer||(state.archivedAt&&!validateArchived)||!plan.assessment.eligible||
  state.jiraPlan?.binding!==plan.binding||state.jiraPlanApproval?.binding!==plan.binding||
  state.jiraPlanApproval.actor!==actor)throw Error('A current approved Jira plan owned by this BA is required.');
 return plan;
}
// Privately inspect saved evidence when the authored requirements fail their
// ledger check. This proves the envelope, not its match to the repaired plan.
function validateEnvelope(state,intent){
 if(!intent||intent.schema!==1||intent.status!=='prepared-only'||intent.actor!==state.ownerId||
  !state.jiraPlan||state.jiraPlanApproval?.binding!==state.jiraPlan.binding||
  intent.binding!==state.jiraPlan.binding||!numeric(intent.projectId)||!/^[A-Z][A-Z0-9_]{1,20}$/.test(intent.projectKey)||
  typeof intent.checkedAt!=='string'||!Number.isFinite(Date.parse(intent.checkedAt))||
  !Array.isArray(intent.items)||intent.items.length!==state.jiraPlan.itemCount||!sha(intent.fingerprint)||
  intent.items.some(row=>!row||typeof row.path!=='string'||!row.path||!/^atgv-[a-f0-9]{24}$/.test(row.marker)||
   (row.parent!==null&&typeof row.parent!=='string')||typeof row.kind!=='string'||
   !numeric(row.issueTypeId)||typeof row.issueType!=='string'||!row.issueType||row.issueType.length>120||
   typeof row.subtask!=='boolean'||!sha(row.fieldSchemaHash)))
  throw Error('Invalid or stale independent publication preparation.');
 const {fingerprint,...data}=intent;
 if(hash(data)!==fingerprint)throw Error('Publication preparation fingerprint mismatch.');
 return intent;
}
function validate(state,intent){
 // Validation of saved evidence is not permission to prepare or publish new work.
 const plan=planOf(state,state.ownerId,{validateArchived:true});
 validateEnvelope(state,intent);
 if(intent.items.length!==plan.items.length)throw Error('Publication preparation does not match the ordered Jira plan.');
 for(let i=0;i<plan.items.length;i++){
  const item=plan.items[i],row=intent.items[i];
  if(row.path!==item.path||row.marker!==item.marker||row.parent!==item.parent||row.kind!==item.kind)
   throw Error('Publication preparation does not match the ordered Jira plan.');
 }
 return intent;
}
function prepare(state,report,actor,now=Date.now()){
 const plan=planOf(state,actor),checked=Date.parse(report?.checkedAt||'');
 if(!report||report.binding!==plan.binding||report.actor!==actor||report.checksPassed!==true||
  report.publicationEnabled!==false||!Array.isArray(report.errors)||report.errors.length||
  !Array.isArray(report.rows)||report.rows.length!==plan.items.length||
  !Number.isFinite(checked)||checked>now+5000||now-checked>300000)
  throw Error('A fresh, blocker-free read-only Jira preflight is required.');
 const items=report.rows.map((row,i)=>{
  const item=plan.items[i];
  if(row.path!==item.path||row.marker!==item.marker||row.parent!==item.parent||row.kind!==item.kind||
   !Array.isArray(row.existing)||row.existing.length||!Array.isArray(row.blocking)||row.blocking.length||
   !Array.isArray(row.fields)||row.schema==null)
   throw Error('Unverified Jira work item or existing marker candidate.');
  return {path:row.path,marker:row.marker,parent:row.parent,kind:row.kind,issueTypeId:row.issueTypeId,
   issueType:row.issueType,subtask:row.subtask,fieldSchemaHash:hash([row.schema,row.fields]),
   ...(row.fields.some(f=>fieldSection(f.name))?{fieldMapping:row.fields.filter(f=>fieldSection(f.name)).map(f=>({id:f.id,name:f.name,status:f.status}))}:{})};
 });
 const data={schema:1,status:'prepared-only',actor,binding:plan.binding,projectId:report.projectId,
  projectKey:report.projectKey,checkedAt:report.checkedAt,items};
 return validate(state,{...data,fingerprint:hash(data)});
}
function markdown(intent){
 return ['# Saved Jira publication preparation','','Status: Saved field mapping and preparation evidence.',
  'Project: '+intent.projectKey+' ('+intent.projectId+')','Checked: '+intent.checkedAt,
  'Plan: '+intent.binding,'Evidence fingerprint: '+intent.fingerprint,'',
  ...intent.items.flatMap(r=>['- '+r.kind+' · '+r.path+' · '+r.issueType+' ('+r.issueTypeId+')',...(r.fieldMapping||[]).map(f=>'  - '+f.name+' ('+f.id+'): '+f.status)]),
  '', 'Acceptance criteria and Definition of Done use the mapped fields when available; otherwise available content remains in the issue description. Publication is tracked separately in the durable journal.'].join('\n');
}
module.exports={prepare,validate,validateEnvelope,markdown};
