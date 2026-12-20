'use strict';
// Pure durable journal transitions for independent Jira publication.
// Persist each transition using CAS before issuing the corresponding write.
// An uncertain write never becomes retryable just because search is empty.
const SHA=/^[a-f0-9]{64}$/;
const MARKER=/^atgv-[a-f0-9]{24}$/;
const KEY=/^[A-Z][A-Z0-9_]{1,20}-[1-9][0-9]*$/;
function start(intent,assignments,{jiraAssigned=false}={}){
 if(intent?.status!=='prepared-only'||!SHA.test(intent.fingerprint)||!SHA.test(intent.binding)||
  !/^[1-9][0-9]*$/.test(intent.projectId)||!/^[A-Z][A-Z0-9_]{1,20}$/.test(intent.projectKey)||
  typeof intent.actor!=='string'||!intent.actor||!Array.isArray(intent.items)||!intent.items.length||
  !Array.isArray(assignments))throw Error('Verified preparation and BR reservations required.');
 const roots=intent.items.filter(i=>i.kind==='Epic');
 if(jiraAssigned&&assignments.length)throw Error('A Jira-assigned journal cannot contain shared BR reservations.');
 if(!jiraAssigned&&(roots.length!==assignments.length||new Set(assignments.map(a=>a.root)).size!==roots.length||
  new Set(assignments.map(a=>a.brId)).size!==roots.length||
  assignments.some(a=>!/^BR-[0-9]{3,}$/.test(a.brId)||!roots.some(r=>r.path===a.root))))throw Error('Missing or conflicting numeric BR reservations.');
 const known=new Set(),markers=new Set();
 const items=intent.items.map(i=>{
  if(typeof i.path!=='string'||!i.path||known.has(i.path)||!MARKER.test(i.marker)||markers.has(i.marker)||
   !/^[1-9][0-9]*$/.test(i.issueTypeId)||i.parent!==null&&!known.has(i.parent)||
   (i.kind==='Epic')!==(i.parent===null))throw Error('Invalid or unordered journal hierarchy.');
  known.add(i.path);markers.add(i.marker);
  return {path:i.path,marker:i.marker,parent:i.parent,issueTypeId:i.issueTypeId,status:'pending'};
 });
 return {schema:jiraAssigned?2:1,actor:intent.actor,projectId:intent.projectId,projectKey:intent.projectKey,
  binding:intent.binding,fingerprint:intent.fingerprint,assignments:structuredClone(assignments),items};
}
function transition(journal,{action,path,actor,attemptId,evidence,observedKey,observedStatus}){
 if(![1,2].includes(journal?.schema)||journal.actor!==actor||!Array.isArray(journal.items))throw Error('Journal actor or state is invalid.');
 const next=structuredClone(journal),row=next.items.find(i=>i.path===path);
 if(!row)throw Error('Unknown journal work item.');
 const parent=row.parent===null?null:next.items.find(i=>i.path===row.parent);
 if(action==='begin'){
  if(row.status!=='pending'||typeof attemptId!=='string'||!/^[a-zA-Z0-9-]{16,100}$/.test(attemptId)||
   next.items.some(i=>i.attemptId===attemptId)||row.parent!==null&&parent?.status!=='confirmed')
   throw Error('Write already attempted or parent is not confirmed.');
  row.status='in-flight';row.attemptId=attemptId;return next;
 }
 if(row.attemptId!==attemptId||!['in-flight','uncertain'].includes(row.status))throw Error('Unknown or already resolved write attempt.');
 if(action==='record-response'){
  if(row.status!=='in-flight'||!KEY.test(String(observedKey||''))||!observedKey.startsWith(next.projectKey+'-')||row.observedKey&&row.observedKey!==observedKey||next.items.some(i=>i.path!==path&&(i.key===observedKey||i.observedKey===observedKey)))throw Error('Invalid Jira response key.');
  row.observedKey=observedKey;return next;
 }
 if(action==='authorize-legacy-retry'){
  const assigned=next.assignments.find(a=>path===a.root||path.startsWith(a.root+'/'));
  if(row.observedKey||!assigned||!evidence||evidence.authorized!==true||evidence.actor!==actor||evidence.attemptId!==attemptId||evidence.marker!==row.marker||evidence.brId!==assigned.brId||row.parent!==null&&(parent?.status!=='confirmed'||!parent.key||evidence.parentKey!==parent.key))throw Error('Explicit verified legacy recovery authorization required.');
  row.status='pending';delete row.attemptId;return next;
 }
 if(action==='not-sent'){
  if(row.status!=='in-flight'||row.observedKey)throw Error('Only a known pre-send failure may release the write slot.');
  row.status='pending';delete row.attemptId;return next;
 }
 if(action==='rejected'){
  if(row.status!=='in-flight'||row.observedKey||![400,401,403,404,422,429].includes(observedStatus))throw Error('Only an explicit create rejection may reset an attempted write.');
  row.status='pending';delete row.attemptId;return next;
 }
 if(action==='uncertain'){row.status='uncertain';return next;}
 if(action!=='confirm')throw Error('Unknown write journal transition; uncertain writes cannot be reset.');
 if(!evidence||evidence.verified!==true||evidence.attemptId!==attemptId||evidence.projectId!==next.projectId||
  evidence.reporterId!==actor||evidence.issueTypeId!==row.issueTypeId||!KEY.test(evidence.key)||
  !evidence.key.startsWith(next.projectKey+'-')||row.observedKey&&row.observedKey!==evidence.key||!Array.isArray(evidence.markers)||
  evidence.markers.length!==1||evidence.markers[0]!==row.marker||
  evidence.parentKey!==(parent?.key||'')||next.items.some(i=>i.path!==path&&i.key===evidence.key))
  throw Error('Jira write identity has not been independently verified.');
 row.status='confirmed';row.key=evidence.key;delete row.observedKey;return next;
}
function validate(intent,journal){
 const expected=start(intent,journal?.assignments,{jiraAssigned:journal?.schema===2});
 for(const key of ['schema','actor','projectId','projectKey','binding','fingerprint']){
  if(journal[key]!==expected[key])throw Error('Journal binding or owner mismatch.');
 }
 if(!Array.isArray(journal.items)||journal.items.length!==expected.items.length)throw Error('Invalid publication journal item count.');
 const attempts=new Set(),keys=new Set(),seen=new Map();
 for(let i=0;i<expected.items.length;i++){
  const row=journal.items[i],item=expected.items[i];
  if(!row||['path','marker','parent','issueTypeId'].some(key=>row[key]!==item[key])||
   !['pending','in-flight','uncertain','confirmed'].includes(row.status))throw Error('Invalid journal work item.');
  if(row.status==='pending'){
   if(row.attemptId!==undefined||row.key!==undefined||row.observedKey!==undefined)throw Error('Pending journal item contains write evidence.');
  }else{
   if(typeof row.attemptId!=='string'||!/^[a-zA-Z0-9-]{16,100}$/.test(row.attemptId)||attempts.has(row.attemptId)||
    row.parent!==null&&seen.get(row.parent)?.status!=='confirmed')throw Error('Invalid journal attempt or parent.');
   attempts.add(row.attemptId);
   if(row.status==='confirmed'){
    if(!KEY.test(row.key)||!row.key.startsWith(journal.projectKey+'-')||keys.has(row.key))throw Error('Invalid confirmed Jira identity.');
    keys.add(row.key);
   }else if(row.key!==undefined)throw Error('Unconfirmed journal item contains a Jira key.');
   if(row.observedKey!==undefined&&(!['in-flight','uncertain'].includes(row.status)||!KEY.test(row.observedKey)||!row.observedKey.startsWith(journal.projectKey+'-')||journal.items.some(other=>other.path!==row.path&&(other.key===row.observedKey||other.observedKey===row.observedKey))))throw Error('Invalid saved Jira response key.');
  }
  seen.set(row.path,row);
 }
 return journal;
}
function rootIdentities(journal){
 return journal.schema===2?journal.items.filter(item=>item.parent===null&&item.status==='confirmed').map(item=>({root:item.path,brId:item.key})):journal.assignments;
}
module.exports={start,transition,validate,rootIdentities};
