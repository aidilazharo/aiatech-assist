'use strict';
// A versioned project-wide mutex protects the shared application/output across
// Developer and UX runs. Assignment is deliberately independent of this lock.
// No automatic expiry: a crashed client must be reconciled by an administrator,
// rather than allowing a second client to write while the first may still run.
const crypto=require('node:crypto');
const ROLES=new Set(['software-developer','ux-designer']);
const SLOT='active';
const BUSY='ATGV_SHARED_EXECUTION_BUSY';
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function blockerLabel(record){return String(record.brId||'another BR')+' · '+String(record.accountName||record.accountId||'another user');}
function busy(store,record){
 const error=Object.assign(Error('Shared project execution already active: '+String(record.accountName||record.accountId||'another user')+' · '+String(record.brId||'')+'. Stop the active run if needed; an interrupted lock must be verified before reconciliation.'),{code:BUSY,blocker:blockerLabel(record)});
 error.wait=async({check=()=>{},onWaiting=async()=>{},sleep=delay,pollMs=15000}={})=>{
  for(;;){
   check();const state=await store.read();check();const active=state.documents[SLOT];
   if(!active)return;
   await onWaiting(blockerLabel(active));
   // Keep cancellation responsive between remote reads, without clearing a live or stale lock.
   for(let remaining=pollMs;remaining>0;remaining-=1000){check();await sleep(Math.min(remaining,1000));}
  }
 };
 return error;
}
function assertIdentity({accountId,roleId,brId}){
 if(typeof accountId!=='string'||!accountId.trim()||accountId.length>255||!ROLES.has(roleId)||!/^BR-\d{1,6}$/.test(brId))throw Error('Verified project execution identity required.');
}
async function acquire(store,input){
 assertIdentity(input);
 const state=await store.read(),old=state.documents[SLOT];
 if(old)throw busy(store,old);
 const record={runId:crypto.randomUUID(),accountId:input.accountId,accountName:String(input.accountName||input.accountId).slice(0,160),roleId:input.roleId,brId:input.brId,startedAt:new Date().toISOString()};
 try{await store.save(state,{...state.documents,[SLOT]:record});}catch(error){
  // A competing acquisition can win the versioned write. Treat it as busy,
  // not a BR failure; an ambiguous successful write still requires proof.
  const latest=await store.read(),winner=latest.documents[SLOT];
  if(winner&&winner.runId!==record.runId)throw busy(store,winner);
  if(winner?.runId!==record.runId)throw error;
 }
 const assertHeld=async()=>{const current=(await store.read()).documents[SLOT];if(current?.runId!==record.runId||current.accountId!==record.accountId)throw Error('Shared project execution lock changed. Stop and reconcile before continuing.');};
 const release=async()=>{let failure;for(let attempt=0;attempt<3;attempt++){
  try{const current=await store.read();if(current.documents[SLOT]?.runId!==record.runId)return false;const next={...current.documents};delete next[SLOT];await store.save(current,next);return true;}
  catch(error){failure=error;if(attempt<2)await delay(500*(attempt+1));}
 }throw failure;};
 // An uncertain write must fail closed, not run without the shared lock.
 await assertHeld();
 return {...record,assertHeld,release};
}
function store(config,token,projectKey){
 const {JiraConfluenceCoordination,pageTitle,encodeState}=require('./atlassian-coordination'),{writeConfluence}=require('./clients');
 const remote=new JiraConfluenceCoordination({config,token,project:'role-execution-'+projectKey});
 return {read:()=>remote.snapshot(),save:async(state,documents)=>{
  const result=await writeConfluence(config,token,{pageId:state.page?.id,spaceId:state.space.id,title:pageTitle(remote.project),version:state.page?.version,bodyHtml:encodeState(documents)});
  if(!result?.id)throw Error('Shared execution registry write was not confirmed.');
 }};
}
function terminal(issue){const f=issue?.fields||{};return String(f.status?.statusCategory?.key||'').toLowerCase()==='done'||/^(cancelled|canceled|rejected|duplicate|won't do)$/i.test(f.status?.name||'')||/^(cancelled|canceled|rejected|duplicate|won't do)$/i.test(f.resolution?.name||'');}
async function assignCompleted({entry,projectKey,accountId,readIssue,setAssignee,validate,assertHeld,check=()=>{}}){
 if(!accountId||!ROLES.has(entry?.roleId)||typeof assertHeld!=='function')throw Error('Verified execution and mapped task required.');
 const read=async()=>{check();const issue=await readIssue(entry.key);if(issue?.key!==entry.key||issue.fields?.project?.key!==projectKey||!validate(entry,issue))throw Error('Jira role or project mapping changed for '+entry.key);return issue;};
 await assertHeld();const before=await read();
 if(terminal(before))return {changed:false,preserved:true};
 if(before.fields.assignee?.accountId===accountId)return {changed:false,preserved:false};
 const updated=String(before.fields.updated||'');if(!updated)throw Error('Jira task revision missing for '+entry.key);
 const fresh=await read();if(terminal(fresh))return {changed:false,preserved:true};
 if(String(fresh.fields.updated||'')!==updated||String(fresh.fields.assignee?.accountId||'')!==String(before.fields.assignee?.accountId||''))throw Error('Jira task changed during completion assignment: '+entry.key);
 check();await setAssignee(entry.key,accountId);
 const after=await read();if(after.fields.assignee?.accountId!==accountId)throw Error('Completion assignment not verified for '+entry.key);
 return {changed:true,preserved:false};
}
module.exports={acquire,store,terminal,assignCompleted,BUSY};
