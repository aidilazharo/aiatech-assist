'use strict';
// Pure durable journal transitions for a future independent Jira publisher.
// Persist each transition using CAS before issuing the corresponding write.
// An uncertain write never becomes retryable just because search is empty.
const SHA=/^[a-f0-9]{64}$/;
const MARKER=/^atgv-[a-f0-9]{24}$/;
const KEY=/^[A-Z][A-Z0-9_]{1,20}-[1-9][0-9]*$/;
function start(intent,assignments){
 if(intent?.status!=='prepared-only'||!SHA.test(intent.fingerprint)||!SHA.test(intent.binding)||
  !/^[1-9][0-9]*$/.test(intent.projectId)||!/^[A-Z][A-Z0-9_]{1,20}$/.test(intent.projectKey)||
  typeof intent.actor!=='string'||!intent.actor||!Array.isArray(intent.items)||!intent.items.length||
  !Array.isArray(assignments))throw Error('Verified preparation and BR reservations required.');
 const roots=intent.items.filter(i=>i.kind==='Epic');
 if(roots.length!==assignments.length||new Set(assignments.map(a=>a.root)).size!==roots.length||
  new Set(assignments.map(a=>a.brId)).size!==roots.length||
  assignments.some(a=>!/^BR-[0-9]{3,}$/.test(a.brId)||!roots.some(r=>r.path===a.root)))throw Error('Missing or conflicting numeric BR reservations.');
 const known=new Set(),markers=new Set();
 const items=intent.items.map(i=>{
  if(typeof i.path!=='string'||!i.path||known.has(i.path)||!MARKER.test(i.marker)||markers.has(i.marker)||
   !/^[1-9][0-9]*$/.test(i.issueTypeId)||i.parent!==null&&!known.has(i.parent)||
   (i.kind==='Epic')!==(i.parent===null))throw Error('Invalid or unordered journal hierarchy.');
  known.add(i.path);markers.add(i.marker);
  return {path:i.path,marker:i.marker,parent:i.parent,issueTypeId:i.issueTypeId,status:'pending'};
 });
 return {schema:1,actor:intent.actor,projectId:intent.projectId,projectKey:intent.projectKey,
  binding:intent.binding,fingerprint:intent.fingerprint,assignments:structuredClone(assignments),items};
}
function transition(journal,{action,path,actor,attemptId,evidence}){
 if(journal?.schema!==1||journal.actor!==actor||!Array.isArray(journal.items))throw Error('Journal actor or state is invalid.');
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
 if(action==='uncertain'){row.status='uncertain';return next;}
 if(action!=='confirm')throw Error('Unknown write journal transition; uncertain writes cannot be reset.');
 if(!evidence||evidence.verified!==true||evidence.attemptId!==attemptId||evidence.projectId!==next.projectId||
  evidence.reporterId!==actor||evidence.issueTypeId!==row.issueTypeId||!KEY.test(evidence.key)||
  !evidence.key.startsWith(next.projectKey+'-')||!Array.isArray(evidence.markers)||
  evidence.markers.length!==1||evidence.markers[0]!==row.marker||
  evidence.parentKey!==(parent?.key||'')||next.items.some(i=>i.path!==path&&i.key===evidence.key))
  throw Error('Jira write identity has not been independently verified.');
 row.status='confirmed';row.key=evidence.key;return next;
}
module.exports={start,transition};
