'use strict';
function tracked(row){return /^(br|business requirements?|epic|features?|(?:user )?stor(?:y|ies)|tasks?|sub[- ]?tasks?)$/i.test(String(row.type||row.fields?.issuetype?.name||''));}
function labels(row){return (row.labels||row.fields?.labels||[]).filter(x=>typeof x==='string'&&/^[A-Z][1-9][0-9]{0,3}$/.test(x));}
function done(row){return String(row.statusCategory||row.fields?.status?.statusCategory?.key||'').toLowerCase()==='done'&&!/^(cancelled|canceled|rejected|won't do|duplicate)$/i.test(String(row.status||row.fields?.status?.name||''))&&!/^(cancelled|canceled|rejected|won't do|duplicate)$/i.test(String(row.resolution||row.fields?.resolution?.name||''));}
// Letters are ordered SDLC phases; numbers are ordered work within a phase.
function compare(a,b){return a.charCodeAt(0)-b.charCodeAt(0)||Number(a.slice(1))-Number(b.slice(1));}
// Classify only clearly named execution work, not planning, test design or developer TDD.
function lifecycleRank(row){
 const title=String(row.summary||row.fields?.summary||'').replace(/^(?:[A-Z]+-\d+\s*[:·–—-]\s*)/,'').trim();
 if(/\b(?:plan|planning|strategy|design|prepare|preparation|draft|document|estimate|assessment)\b/i.test(title))return null;
 if(/^(?:deploy(?:ment)?\b|production rollout\b|release to production\b|go live\b|go-live\b|publish production\b)/i.test(title))return 3;
 if(/^(?:execute\s+(?:uat|qa|regression|system|integration|acceptance|end.to.end)\b|(?:uat|qa|regression|system|acceptance|end.to.end)\s+(?:tests?|testing|execution|sign.off)\b|user acceptance testing\b|run\s+(?:uat|qa|regression|system|acceptance|end.to.end)\b|test execution\b)/i.test(title))return 2;
 if(/^(?:implement(?:ation)?|develop(?:ment)?|build|code)\b/i.test(title))return 1;
 return null;
}
function lifecycleConflicts(rows){
 const ranked=rows.filter(tracked).map(row=>({row,rank:lifecycleRank(row),label:labels(row).length===1?labels(row)[0]:''})).filter(x=>x.rank!==null&&x.label);
 const highestEarlier=new Map();
 for(const r of ranked){const prev=highestEarlier.get(r.rank);if(!prev||compare(r.label,prev.label)>0)highestEarlier.set(r.rank,r);}
 const result=new Map();
 for(const r of ranked){
  for(let rank=1;rank<r.rank;rank++){
   const before=highestEarlier.get(rank);
   if(before&&before.label[0]>=r.label[0]){
    result.set(r.row.key,'BA must review phase order: '+r.label+' ('+r.row.key+') must follow phase '+before.label[0]+' ('+before.row.key+').');
    break;
   }
  }
 }
 return result;
}
function project(rows,{complete=true}={}){
 const byLabel=new Map(),byKey=new Map(rows.map(r=>[r.key,r]));
 for(const r of rows.filter(tracked))for(const l of labels(r)){if(!byLabel.has(l))byLabel.set(l,[]);byLabel.get(l).push(r);}
 const groups=new Map();
 for(const [label,found] of byLabel){
  const letter=label[0],number=Number(label.slice(1));
  if(!groups.has(letter))groups.set(letter,{max:0,unfinished:[],labels:[]});
  const group=groups.get(letter);
  group.max=Math.max(group.max,number);group.labels.push(number);
  if(found.length!==1||labels(found[0]).length!==1||!done(found[0]))group.unfinished.push(number);
 }
 for(const g of groups.values()){
  g.labels.sort((a,b)=>a-b);g.unfinished.sort((a,b)=>a-b);
  g.missing=[];for(let i=1,j=0;i<=g.max;i++){if(g.labels[j]===i)j++;else g.missing.push(i);}
 }
 const conflicts=lifecycleConflicts(rows);
 const describe=(letter,numbers)=>numbers.slice(0,6).map(n=>letter+n).join(', ')+(numbers.length>6?' and '+(numbers.length-6)+' more':'');
 return rows.map(r=>{
  if(!tracked(r))return r;
  const ls=labels(r),label=ls.length===1?ls[0]:'',blockers=[];
  if(!complete)blockers.push('Refresh complete Jira inventory');
  if(ls.length!==1)blockers.push(ls.length?'Multiple completion-order labels':'BA must create completion-order label');
  if(label&&byLabel.get(label)?.length!==1)blockers.push('Duplicate label '+label);
  if(label){
   const letter=label[0],num=Number(label.slice(1));
   // A later phase cannot begin until EVERY item of EVERY preceding phase is complete.
   for(let code=65;code<letter.charCodeAt(0);code++){
    const prior=String.fromCharCode(code),g=groups.get(prior);
    if(!g){blockers.push('Missing phase '+prior+'; BA must review completion order');continue;}
    if(g.missing.length)blockers.push('Missing order labels: '+describe(prior,g.missing));
    if(g.unfinished.length)blockers.push('Phase '+prior+' must be completed: '+describe(prior,g.unfinished));
   }
   const g=groups.get(letter);
   if(g){
    const missing=g.missing.filter(n=>n<num),unfinished=g.unfinished.filter(n=>n<num);
    if(missing.length)blockers.push('Missing order labels: '+describe(letter,missing));
    if(unfinished.length)blockers.push(describe(letter,unfinished)+' must be completed');
   }
  }
  if(conflicts.has(r.key))blockers.push(conflicts.get(r.key));
  for(const k of r.dependsOn||[]){const p=byKey.get(k);if(!p||!done(p))blockers.push(k+' must be completed');}
  return {...r,completionOrder:label,completionBlocked:blockers.length>0,completionBlockers:blockers};
 });
}
function validatePlan(rows,proposal){
 const missing=rows.filter(r=>tracked(r)&&labels(r).length===0);
 if(!Array.isArray(proposal)||proposal.length!==missing.length)throw Error('AI must label every unlabelled Jira item exactly once.');
 const keys=new Set(missing.map(r=>r.key)),used=new Set(rows.filter(tracked).flatMap(labels)),updates=new Map();
 for(const p of proposal){
  if(!p||!keys.has(p.key)||updates.has(p.key)||typeof p.label!=='string'||!/^[A-Z][1-9][0-9]{0,3}$/.test(p.label)||used.has(p.label))throw Error('Invalid or duplicate AI completion-order label.');
  updates.set(p.key,p.label);used.add(p.label);
 }
 const final=rows.map(r=>updates.has(r.key)?{...r,labels:[...(r.labels||[]),updates.get(r.key)]}:r),byKey=new Map(final.map(r=>[r.key,r])),counts=new Map(),letters=new Set();
 for(const r of final.filter(tracked))for(const l of labels(r)){counts.set(l,(counts.get(l)||0)+1);letters.add(l[0]);}
 for(const r of final.filter(tracked)){
  const ls=labels(r);if(ls.length!==1||counts.get(ls[0])!==1)throw Error('Resolve conflicting existing order labels before publishing.');
  const l=ls[0];for(let code=65;code<l.charCodeAt(0);code++)if(!letters.has(String.fromCharCode(code)))throw Error('Missing earlier delivery phase '+String.fromCharCode(code));
  for(let i=1;i<Number(l.slice(1));i++)if(!used.has(l[0]+i))throw Error('Missing predecessor '+l[0]+i);
  for(const k of r.dependsOn||[]){const dep=byKey.get(k),dl=dep&&labels(dep)[0];if(dep&&tracked(dep)&&(!dl||compare(dl,l)>=0))throw Error('AI label order conflicts with Jira dependency '+k+' → '+r.key);}
 }
 const conflicts=lifecycleConflicts(final);if(conflicts.size)throw Error([...conflicts.values()][0]);
 return [...updates].map(([key,label])=>({key,label}));
}
async function liveRows(config,token){const rows=[];const {scanProject}=require('./jira-project-inventory');const result=await scanProject({config,token,projectKey:config.get('jira.projectKey'),repairRoleLabels:false,onPage:p=>rows.push(...p.issues)});if(result.cancelled||result.truncated)throw Error('Complete Jira inventory required before changing work.');return rows;}
async function assertReady(config,token,key){const rows=await liveRows(config,token);const row=project(rows).find(r=>r.key===key);if(!row)throw Error('Jira issue is not visible in the selected project.');if(row.completionBlocked)throw Error(key+' is blocked: '+row.completionBlockers.join('; '));return row;}
async function publish(config,token,rows,proposal,shouldContinue=()=>true){const updates=validatePlan(rows,proposal),{requestJson,baseAtlassian}=require('./clients'),auth={token,basicEmail:config.get('jira.email')},site=baseAtlassian(config);const projectKey=String(config.get('jira.projectKey')||'').toUpperCase();const permissions=await requestJson(site+'/rest/api/3/mypermissions?projectKey='+encodeURIComponent(projectKey)+'&permissions=EDIT_ISSUES',auth);if(permissions?.permissions?.EDIT_ISSUES?.havePermission!==true)throw Error('Jira Edit Issues permission required.');const before=await liveRows(config,token);const fingerprint=items=>JSON.stringify(items.filter(tracked).map(r=>[r.key,r.updated,labels(r)]).sort((a,b)=>a[0].localeCompare(b[0])));if(fingerprint(before)!==fingerprint(rows))throw Error('Jira changed during AI labeling. Refresh and retry.');for(const update of updates){if(!shouldContinue())throw Error('Project changed; labeling stopped. Refresh before resuming.');const url=site+'/rest/api/3/issue/'+encodeURIComponent(update.key),latest=await requestJson(url+'?fields=project,labels,updated',auth);if(latest.fields?.project?.key!==projectKey||labels(latest).length||latest.fields?.updated!==rows.find(r=>r.key===update.key)?.updated)throw Error('Jira changed during labeling: '+update.key);await requestJson(url,{...auth,method:'PUT',data:{update:{labels:[{add:update.label}]}}});const verified=await requestJson(url+'?fields=labels',auth);if(labels(verified).length!==1||labels(verified)[0]!==update.label)throw Error('Completion-order label could not be verified: '+update.key);}const after=await liveRows(config,token);if(updates.some(u=>labels(after.find(r=>r.key===u.key)||{}).join()!==u.label)||after.filter(tracked).some(r=>labels(r).length!==1)||new Set(after.filter(tracked).flatMap(labels)).size!==after.filter(tracked).length)throw Error('Label publication needs reconciliation. Refresh Jira.');return updates.length;}
module.exports={tracked,labels,done,compare,lifecycleRank,lifecycleConflicts,project,validatePlan,liveRows,assertReady,publish};
