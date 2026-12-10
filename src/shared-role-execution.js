'use strict';
// A versioned project-wide mutex protects the shared application/output across
// Developer and UX runs. Assignment is deliberately independent of this lock.
// No automatic expiry: a crashed client must be reconciled by an administrator,
// rather than allowing a second client to write while the first may still run.
const crypto=require('node:crypto');
const ROLES=new Set(['software-developer','ux-designer']);
const SLOT='active';
function assertIdentity({accountId,roleId,brId}){
 if(typeof accountId!=='string'||!accountId.trim()||accountId.length>255||!ROLES.has(roleId)||!/^BR-\d{1,6}$/.test(brId))throw Error('Verified project execution identity required.');
}
async function acquire(store,input){
 assertIdentity(input);
 const state=await store.read(),old=state.documents[SLOT];
 if(old)throw Error('Shared project execution already active: '+String(old.accountName||old.accountId||'another user')+' · '+String(old.brId||'')+'. If interrupted, ask an administrator to verify the process has stopped before clearing the execution registry.');
 const record={runId:crypto.randomUUID(),accountId:input.accountId,accountName:String(input.accountName||input.accountId).slice(0,160),roleId:input.roleId,brId:input.brId,startedAt:new Date().toISOString()};
 await store.save(state,{...state.documents,[SLOT]:record});
 const assertHeld=async()=>{const current=(await store.read()).documents[SLOT];if(current?.runId!==record.runId||current.accountId!==record.accountId)throw Error('Shared project execution lock changed. Stop and reconcile before continuing.');};
 const release=async()=>{const current=await store.read();if(current.documents[SLOT]?.runId!==record.runId)return false;const next={...current.documents};delete next[SLOT];await store.save(current,next);return true;};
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
module.exports={acquire,store,terminal,assignCompleted};
