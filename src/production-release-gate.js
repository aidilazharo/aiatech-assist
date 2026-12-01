'use strict';
// A project-wide cumulative release is indivisible. Never promote a subset of
// Jira tasks while the integration branch contains other contributions.
const order=require('./jira-completion-order');
const SHA=/^[a-f0-9]{40}$/;
const QUALITY=['qa-engineer','uat-tester'];
function role(row){const values=(row.labels||[]).filter(l=>typeof l==='string'&&l.startsWith('atgv-role-'));return values.length===1?values[0].slice(10):'';}
function codeTask(row){return ['ux-designer','software-developer'].includes(role(row))||(row.labels||[]).includes('atgv-code-change');}
function deploymentTask(row){return role(row)==='release-manager'&&(order.lifecycleRank(row)===3||(row.labels||[]).includes('atgv-production-deployment'));}
function plan(rows,sha){
 if(!SHA.test(sha||'')||!Array.isArray(rows))throw Error('A complete live Jira inventory and exact release commit are required.');
 const items=order.project(rows).filter(order.tracked),byKey=new Map(items.map(r=>[r.key,r])),parents=r=>[...new Set([r.parentKey,r.sourceStoryKey].filter(Boolean))],hasChildren=new Set(items.flatMap(parents));
 const deployment=items.filter(r=>!hasChildren.has(r.key)&&deploymentTask(r));
 // Aggregate closure may legitimately wait for deployment. No substantive task
 // may be excluded merely because it has a release-manager label.
 const deferred=new Set(deployment.map(r=>r.key)),queue=deployment.map(r=>r.key);
 for(let i=0;i<queue.length;i++)for(const key of parents(byKey.get(queue[i])||{})){
  const row=byKey.get(key);if(!row||deferred.has(key)||role(row)||!/^(br|business requirements?|epic|features?|(?:user )?stor(?:y|ies))$/i.test(row.type||''))continue;
  deferred.add(key);queue.push(key);
 }
 const required=items.filter(r=>!deferred.has(r.key)),blockers=[];
 if(!items.length)blockers.push('No verified Jira work items.');
 if(!deployment.length)blockers.push('Add an explicit production deployment task assigned to the Release Manager role.');
 for(const row of required)if(!order.done(row)||row.completionBlocked)blockers.push(row.key+' — '+(!order.done(row)?'not completed':(row.completionBlockers||[]).join('; ')));
 for(const id of QUALITY)if(!required.some(r=>role(r)===id&&order.done(r)&&r.assigneeId))blockers.push('A completed, assigned '+id+' Jira task is required.');
 return {sha,blockers,required,code:required.filter(codeTask),quality:required.filter(r=>QUALITY.includes(role(r))),deployment:deployment.map(r=>r.key)};
}
function marker(roleId,sha,key){
 if(!QUALITY.includes(roleId)||!SHA.test(sha||'')||!/^[A-Z][A-Z0-9_]{0,29}-[1-9][0-9]*$/.test(key||''))throw Error('Invalid release sign-off identity.');
 return '[ATGV-RELEASE-SIGNOFF-V1 '+roleId+' '+sha+' '+key+']';
}
function matchesSignoff(row,sha,comments,eligible,text){
 if(!QUALITY.includes(role(row))||!row.assigneeId||!eligible.has(row.assigneeId)||!order.done(row))return false;
 const prefix=marker(role(row),sha,row.key);
 return comments.some(c=>c?.author?.accountId===row.assigneeId&&String(text(c.body)||'').trim().startsWith(prefix+'\nEvidence: ')&&String(text(c.body)||'').trim().slice(prefix.length+11).trim().length>0);
}
async function verify(planResult,{verifyContribution,readComments,eligible,text}){
 if(planResult.blockers.length)throw Error('Production readiness blocked: '+planResult.blockers.slice(0,12).join(' | '));
 for(const row of planResult.code){const evidence=await verifyContribution(row.key);if(!evidence?.head||evidence.releaseSha!==planResult.sha)throw Error('Missing exact integrated contribution for '+row.key);}
 for(const roleId of QUALITY){
  let signed=false;
  for(const row of planResult.quality.filter(r=>role(r)===roleId)){
   if(matchesSignoff(row,planResult.sha,await readComments(row.key),eligible[roleId]||new Set(),text)){signed=true;break;}
  }
  if(!signed)throw Error('No current '+roleId+' sign-off for release '+planResult.sha.slice(0,12)+'. Complete the role task and record its actual evidence.');
 }
 return {sha:planResult.sha,ready:true,required:planResult.required.length,deployment:planResult.deployment};
}
module.exports={role,codeTask,deploymentTask,plan,marker,matchesSignoff,verify};
