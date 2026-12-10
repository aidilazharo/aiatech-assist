'use strict';
// Jira is authoritative for ticket status. Local development evidence is not
// delivery approval. Only use available workflow transitions and exact scope.
const cancelled=/^(cancelled|canceled|rejected|won't do|duplicate)$/i;
const started=/^(in progress|in development|developing)$/i;
const review=/^(in review|ready for review|code review|ready for testing|ready for qa)$/i;
const blocked=/^(blocked|needs attention|development error|error)$/i;
function terminal(issue){const f=issue.fields||{};return String(f.status?.statusCategory?.key||'').toLowerCase()==='done'||cancelled.test(f.status?.name||'')||cancelled.test(f.resolution?.name||'');}
function choose(transitions,phase,completionTransition){
 const options=transitions.filter(t=>!cancelled.test(t.to||''));
 if(phase==='complete')return options.find(t=>completionTransition(t))||null;
 const pattern=phase==='start'?started:phase==='review'?review:blocked;
 return options.find(t=>!completionTransition(t)&&pattern.test(t.to||''))||null;
}
async function sync({entry,projectKey,accountId,phase,read,transitions,move,validate,completionTransition,verifyDelivery,check=()=>{}}){
 if(!entry||entry.roleId!=='software-developer'||!accountId)throw Error('Verified Developer Jira mapping and owner required.');
 const verify=issue=>{
  check();if(issue?.key!==entry.key||issue.fields?.project?.key!==projectKey||issue.fields?.assignee?.accountId!==accountId||!validate(entry,issue))throw Error('Jira project, role mapping or ownership changed for '+entry.key);
  return issue;
 };
 const current=verify(await read(entry.key)),status=current.fields.status?.name||'';
 if(terminal(current))return {status,changed:false,reason:'Terminal Jira status preserved'};
 if(phase==='start'&&(started.test(status)||review.test(status))||phase==='review'&&review.test(status)||phase==='error'&&blocked.test(status))return {status,changed:false};
 if(phase==='complete')await verifyDelivery(entry.key);
 check();
 const selected=choose(await transitions(entry.key),phase,completionTransition);
 if(!selected)return {status,changed:false,reason:'No available '+phase+' transition'};
 const updated=current.fields.updated;
 if(!updated)throw Error('Jira issue revision unavailable.');
 check();await move(entry.key,selected.id,updated);
 const after=verify(await read(entry.key));
 if(String(after.fields.status?.name||'').toLowerCase()!==String(selected.to||'').toLowerCase())throw Error('Jira transition could not be verified for '+entry.key);
 return {status:after.fields.status.name,changed:true};
}
function completedKeys(criteria,approvedKeys){
 const approved=new Set(approvedKeys),groups=new Map();
 for(const row of criteria||[])if(approved.has(row.jiraKey)){if(!groups.has(row.jiraKey))groups.set(row.jiraKey,[]);groups.get(row.jiraKey).push(row);}
 return [...groups].filter(([,rows])=>rows.every(row=>['complete','already-implemented'].includes(row.status)&&row.regression==='passed')).map(([key])=>key);
}
module.exports={sync,choose,completedKeys};
