'use strict';
const history=require('../media/completed-br-history');
const {priorityRank}=require('./developer-copilot');
function members(register,roots,name){
 name=String(name||'').trim();
 if(!name||name===history.unknownDocument||name.length>1000)throw Error('Select a verified source document.');
 const byId=new Map((roots||[]).map(r=>[r.id||r.brId,r]));
 const selected=(register?.brs||[]).filter(br=>history.documentName(br,byId.get(br.id))===name&&br.approvedContent&&br.approvedRevision&&!['cancelled','canceled','retired','rejected'].includes(String(br.status||'').toLowerCase()));
 if(!selected.length)throw Error('No approved BRs for this document.');
 const ids=new Set(selected.map(br=>br.id)),digests=new Set();
 for(const root of roots||[])if(root.sourceDocument?.name===name&&!ids.has(root.id||root.brId))throw Error('Document contains a BR without a verified published snapshot; refresh Jira first.');
 for(const br of selected){
  const d=byId.get(br.id)?.sourceDocument?.digests;
  const values=Array.isArray(d)&&d.length?d:[br.source?.digest||br.source?.checksum||br.approval?.sourceDigest].filter(Boolean);
  if(values.length)digests.add(JSON.stringify([...new Set(values)].sort()));
 }
 if(digests.size>1)throw Error('Multiple source documents share this filename; select individual BRs until the sources are reconciled.');
 return selected;
}
function sort(members,register,rows,order){
 const byKey=new Map(rows.map(r=>[r.key,r])),projected=new Map(order.project(rows).map(r=>[r.key,r]));
 const entries=members.map(br=>{
  const key=register.synced?.[br.id]?.key,root=byKey.get(key);
  if(!root)throw Error('Missing verified Jira root for '+br.id);
  return {brId:br.id,revision:br.approvedRevision,title:String(br.approvedContent.title||br.title||br.id),key,priority:String(root.priority||root.fields?.priority?.name||'Not set'),dependencies:order.directDependencies(root).map(k=>projected.get(k)?.completionBrRoot||k).filter(k=>k!==key)};
 });
 return sortEntries(entries);
}
function sortEntries(entries){
 const remaining=new Map(entries.map(r=>[r.key,r])),result=[];
 if(remaining.size!==entries.length)throw Error('Duplicate Jira BR root.');
 while(remaining.size){
  const ready=[...remaining.values()].filter(r=>r.dependencies.every(k=>!remaining.has(k))).sort((a,b)=>priorityRank(a.priority)-priorityRank(b.priority)||a.brId.localeCompare(b.brId,undefined,{numeric:true}));
  if(!ready.length)throw Error('Circular document BR dependencies.');
  const next=ready[0];result.push(next);remaining.delete(next.key);
 }
 return result;
}
function recordStatus(record,revision,approvalSha,completion){
 if(!record||record.revision!==revision||record.approvalSha!==approvalSha)return 'Ready';
 if(record.status==='complete'&&record.checkpoint&&completion?.revision===revision&&completion.stackSha===approvalSha&&completion.status==='verified-local')return 'Completed';
 if(['failed','needs-attention'].includes(record.status))return 'Error';
 return 'Ready';
}
// A queue may stop while waiting for preflight, before a BR process exists.
function settleInactiveRows(queue){
 for(const row of queue.rows||[]){
  if(row.status==='In Progress'){row.status=row.previousStatus==='Error'?'Error':'Ready';row.error=row.status==='Error'?row.previousError||'Development requires attention.':'Interrupted; resume from checkpoint.';}
  delete row.previousStatus;delete row.previousError;delete row.waiting;delete row.executingUser;
 }
 queue.current='';
}
async function execute(queue,{run,check=()=>{},update=async()=>{}}){
 for(const row of queue.rows){
  if(queue.stop)break;check();
  if(row.status==='Completed')continue;
  const workingPhase=queue.phase;queue.current=row.brId;row.previousStatus=row.status;row.previousError=row.error;
  for(;;){
  if(queue.stop)break;check();row.status='In Progress';row.error='';delete row.waiting;await update();
  try{
   const outcome=await run(row);
   if(outcome?.status==='complete'){row.status='Completed';if(outcome.completedBy)row.completedBy=outcome.completedBy;if(outcome.assignmentWarning)row.assignmentWarning=outcome.assignmentWarning;}
   else if(outcome?.status==='pending-jira'){row.status='Ready';row.localVerified=true;row.error=String(outcome.error||'Jira completion pending.').slice(0,700);}
   else if(queue.stop||outcome?.status==='stopped'){row.status=row.previousStatus==='Error'?'Error':'Ready';row.error=row.status==='Error'?row.previousError||'Development requires attention.':'Stopped; checkpoint retained.';queue.stop=true;}
   else{row.status='Error';row.error=String(outcome?.error||'Full Development did not verify completion.').slice(0,700);}
  }catch(error){
   if(error?.code===require('./local-role-execution').BLOCKED){
    // A single workspace-wide lock blocks the entire queue, not each BR.
    row.status=row.previousStatus==='Error'?'Error':'Ready';row.error=row.status==='Error'?row.previousError||'Prior work requires attention.':'';
    delete row.executingUser;delete row.waiting;
    queue.error=String(error.message||error).slice(0,700);queue.phase='Paused';
    await update();throw error;
   }
   if(error?.code===require('./shared-role-execution').BUSY&&typeof error.wait==='function'&&!queue.stop){
    row.status='Ready';row.error='';delete row.executingUser;
    const waiting=async blocker=>{row.waiting='Waiting for '+blocker;queue.phase=row.waiting;await update();};
    await waiting(error.blocker||'active project execution');
    try{await error.wait({check:()=>{if(queue.stop)throw Object.assign(Error('Document queue stopped'),{name:'AbortError'});check();},onWaiting:waiting});}
    catch(waitError){row.status=row.previousStatus==='Error'?'Error':'Ready';row.error=row.status==='Error'?row.previousError||'Development requires attention.':'';delete row.waiting;queue.phase=workingPhase;if(!queue.stop)throw waitError;await update();break;}
    delete row.waiting;queue.phase=workingPhase;await update();continue;
   }
   row.status=queue.stop?(row.previousStatus==='Error'?'Error':'Ready'):'Error';row.error=queue.stop&&row.status==='Error'?row.previousError||'Development requires attention.':String(error?.message||error).slice(0,700);
  }
  delete row.executingUser;delete row.previousStatus;delete row.previousError;await update();break;
  }
  if(queue.stop)break;check();
 }
 settleInactiveRows(queue);return queue.rows.every(r=>r.status==='Completed')?'Completed':queue.stop?'Stopped':queue.rows.some(r=>r.status==='Error')?'Completed with errors':queue.rows.some(r=>r.localVerified)?'Awaiting Jira completion':'Ready';
}
module.exports={members,sort,sortEntries,recordStatus,execute,settleInactiveRows};