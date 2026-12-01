'use strict';
function tracked(row){return /^(br|business requirements?|epic|features?|(?:user )?stor(?:y|ies)|tasks?|sub[- ]?tasks?)$/i.test(String(row.type||row.fields?.issuetype?.name||''));}
const SCOPED=/^BR-([0-9]{3,8})-([A-Z])([1-9][0-9]{0,3})$/;
const LEGACY=/^[A-Z][1-9][0-9]{0,3}$/;
function rawLabels(row){return row.labels||row.fields?.labels||[];}
function labels(row){return rawLabels(row).filter(x=>typeof x==='string'&&SCOPED.test(x));}
function legacyLabels(row){return rawLabels(row).filter(x=>typeof x==='string'&&LEGACY.test(x));}
function needsLabel(row){return tracked(row)&&(labels(row).length===0||legacyLabels(row).length>0);}
function done(row){return String(row.statusCategory||row.fields?.status?.statusCategory?.key||'').toLowerCase()==='done'&&!/^(cancelled|canceled|rejected|won't do|duplicate)$/i.test(String(row.status||row.fields?.status?.name||''))&&!/^(cancelled|canceled|rejected|won't do|duplicate)$/i.test(String(row.resolution||row.fields?.resolution?.name||''));}
// Order labels are project-wide BR sequence + phase + item, never bare A1.
function parse(label){const m=SCOPED.exec(String(label||''));if(!m||Number(m[1])<1||m[1]!==String(Number(m[1])).padStart(3,'0'))return null;return {br:Number(m[1]),prefix:'BR-'+m[1],phase:m[2],number:Number(m[3]),suffix:m[2]+m[3]};}
function formatPrefix(n){return 'BR-'+String(n).padStart(3,'0');}
function compare(a,b){const x=parse(a),y=parse(b);if(!x||!y)throw Error('Invalid BR completion label.');return x.br-y.br||x.phase.charCodeAt(0)-y.phase.charCodeAt(0)||x.number-y.number;}
function parentKeys(row){return [...new Set([row.parentKey||row.fields?.parent?.key,row.sourceStoryKey].filter(Boolean))];}
function rootCandidate(row){return /^(br|business requirements?)$/i.test(String(row.type||row.fields?.issuetype?.name||''))||/^epic$/i.test(String(row.type||row.fields?.issuetype?.name||''))&&(/^\s*BR-\d+(?:\s|[:·.\-–—]|$)/i.test(row.summary||row.fields?.summary||'')||!parentKeys(row).length);}
// Root identity is the actual Jira key, not a document-local BR identifier.
function scopeIndex(rows){
 const all=rows.filter(tracked),byKey=new Map(all.map(r=>[r.key,r])),roots=all.filter(rootCandidate),rootKeys=new Set(roots.map(r=>r.key)),membership=new Map(),errors=new Map(),visiting=new Set();
 function resolve(key){
  if(membership.has(key))return membership.get(key);
  if(visiting.has(key)){errors.set(key,'Cyclic Jira hierarchy; BA must reconcile parent links.');return null;}
  const row=byKey.get(key);if(!row)return null;
  if(rootKeys.has(key)){membership.set(key,key);return key;}
  visiting.add(key);
  const parents=parentKeys(row),resolved=parents.map(resolve),distinct=new Set(resolved.filter(Boolean));visiting.delete(key);
  const root=parents.length&&resolved.every(Boolean)&&distinct.size===1?[...distinct][0]:null;
  if(!root)errors.set(key,'No unambiguous Jira BR root; BA must link this item to its Business Requirement.');
  membership.set(key,root);return root;
 }
 for(const row of all)resolve(row.key);
 const groups=new Map(roots.map(r=>[r.key,{root:r,rows:[],prefix:'',error:''}]));
 for(const row of all){const root=membership.get(row.key);if(root)groups.get(root).rows.push(row);}
 const ordered=[...groups.values()].sort((a,b)=>{
  const at=Date.parse(a.root.created||a.root.fields?.created||''),bt=Date.parse(b.root.created||b.root.fields?.created||'');
  if(Number.isFinite(at)&&Number.isFinite(bt)&&at!==bt)return at-bt;
  return String(a.root.key).localeCompare(String(b.root.key),undefined,{numeric:true});
 });
 // Existing qualified labels anchor a BR's sequence across refreshes/deletions.
 // Never silently move an existing BR to another number.
 let next=1;
 for(const group of ordered){
  const timestamp=Date.parse(group.root.created||group.root.fields?.created||'');
  const anchors=new Set(group.rows.flatMap(labels).map(l=>parse(l)?.br).filter(Boolean));
  if(!Number.isFinite(timestamp))group.error='Jira BR creation time is missing; refresh before assigning order.';
  if(anchors.size>1)group.error='Conflicting BR sequence prefixes within '+group.root.key+'. BA must reconcile.';
  const anchor=anchors.size===1?[...anchors][0]:null;
  if(anchor!==null&&anchor<next)group.error='Existing BR prefixes conflict with Jira creation order; BA must reconcile.';
  const seq=anchor===null?next:anchor;
  group.prefix=formatPrefix(seq);next=Math.max(next,seq+1);
 }
 const seen=new Set();for(const group of ordered){if(seen.has(group.prefix))group.error='Duplicate BR sequence prefix '+group.prefix;seen.add(group.prefix);}
 return {all,byKey,ordered,groups,membership,errors};
}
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
 const ranked=rows.filter(tracked).map(row=>({row,rank:lifecycleRank(row),label:labels(row).length===1?parse(labels(row)[0]):null})).filter(x=>x.rank!==null&&x.label);
 const highestEarlier=new Map(),result=new Map();
 for(const r of ranked){const prev=highestEarlier.get(r.rank);if(!prev||r.label.phase>prev.label.phase)highestEarlier.set(r.rank,r);}
 for(const r of ranked)for(let rank=1;rank<r.rank;rank++){const before=highestEarlier.get(rank);if(before&&before.label.phase>=r.label.phase){result.set(r.row.key,'BA must review phase order: '+r.row.key+' must follow phase '+before.label.phase+' ('+before.row.key+').');break;}}
 return result;
}
function inspectGroup(group,index){
 const byLabel=new Map(),phases=new Map(),issues=new Map(),children=new Map();
 for(const row of group.rows){
  const ls=labels(row),p=ls.length===1&&parse(ls[0]);
  if(!p||p.prefix!==group.prefix||legacyLabels(row).length)issues.set(row.key,'BA must create or migrate a unique '+group.prefix+' completion-order label.');
  else{
   const found=byLabel.get(ls[0])||[];found.push(row);byLabel.set(ls[0],found);
   if(!phases.has(p.phase))phases.set(p.phase,{max:0,items:new Map()});const phase=phases.get(p.phase);phase.max=Math.max(phase.max,p.number);phase.items.set(p.number,found);
  }
  for(const parent of parentKeys(row))if(index.membership.get(parent)===group.root.key){const list=children.get(parent)||[];list.push(row);children.set(parent,list);}
 }
 for(const [l,found] of byLabel)if(found.length!==1)for(const row of found)issues.set(row.key,'Duplicate completion label '+l);
 for(const [phase,data] of phases){
  for(let code=65;code<phase.charCodeAt(0);code++)if(!phases.has(String.fromCharCode(code)))for(const found of data.items.values())for(const row of found)issues.set(row.key,'Missing earlier phase '+String.fromCharCode(code)+' in '+group.prefix);
  for(let n=1;n<=data.max;n++)if(!data.items.has(n)){for(const [num,found] of data.items)if(num>n)for(const row of found)issues.set(row.key,'Missing predecessor '+group.prefix+'-'+phase+n);break;}
 }
 for(const [parent,items] of children){const p=index.byKey.get(parent),pl=labels(p)[0];for(const child of items){const cl=labels(child)[0];if(parse(pl)&&parse(cl)&&compare(cl,pl)>=0)issues.set(parent,'Aggregate parent '+parent+' must be ordered after its child '+child.key+'. BA must review labels.');}}
 for(const [key,reason] of lifecycleConflicts(group.rows))issues.set(key,reason);
 return {byLabel,phases,issues,children};
}
function project(rows,{complete=true}={}){
 const index=scopeIndex(rows),states=new Map(),prior=new Map();let earlier=[];
 for(const group of index.ordered){
  const state=inspectGroup(group,index);states.set(group.root.key,state);prior.set(group.root.key,[...earlier]);
  if(group.error||state.issues.size||group.rows.some(r=>!done(r)))earlier.push(group.prefix+' ('+group.root.key+')');
 }
 return rows.map(row=>{
  if(!tracked(row))return row;
  const group=index.groups.get(index.membership.get(row.key)),state=group&&states.get(group.root.key),ls=labels(row),label=ls.length===1?ls[0]:'',p=parse(label),blockers=[];
  if(!complete)blockers.push('Refresh complete Jira inventory');
  if(!group)blockers.push(index.errors.get(row.key)||'BA must link a Jira BR root.');
  else{
   if(group.error)blockers.push(group.error);
   const previous=prior.get(group.root.key)||[];
   if(previous.length)blockers.push('Complete all earlier BRs first: '+previous.slice(0,6).join(', ')+(previous.length>6?' and '+(previous.length-6)+' more':''));
   if(state.issues.size){const reason=state.issues.get(row.key);blockers.push(reason||'Resolve incomplete or conflicting completion order within '+group.prefix);}
   if(p&&p.prefix===group.prefix){
    const required=[];
    for(const [l,items] of state.byLabel)if(compare(l,label)<0&&(items.length!==1||!done(items[0])))required.push(l);
    if(required.length)blockers.push(required.sort(compare).slice(0,8).join(', ')+(required.length>8?' and '+(required.length-8)+' more':'')+' must be completed');
   }
   // Closing aggregate parents cannot leave unfinished child work.
   for(const child of state.children.get(row.key)||[])if(!done(child))blockers.push(child.key+' must be completed');
  }
  for(const key of row.dependsOn||[]){const dep=index.byKey.get(key);if(!dep||!done(dep))blockers.push(key+' must be completed');}
  return {...row,completionOrder:label,completionBr:group?.prefix||'',completionBrRoot:group?.root.key||'',completionBlocked:blockers.length>0,completionBlockers:blockers};
 });
}
function planContext(rows){
 const index=scopeIndex(rows);
 if(index.errors.size)throw Error([...index.errors.values()][0]);
 const bad=index.ordered.find(g=>g.error);if(bad)throw Error(bad.error);
 return index.all.map(row=>{const group=index.groups.get(index.membership.get(row.key));return {key:row.key,type:row.type,summary:row.summary,brPrefix:group.prefix,brRoot:group.root.key,brCreated:group.root.created,parentKeys:parentKeys(row),dependsOn:row.dependsOn||[],labels:labels(row),legacyLabels:legacyLabels(row),needsLabel:needsLabel(row)};});
}
function validatePlan(rows,proposal){
 const context=planContext(rows),byKey=new Map(context.map(r=>[r.key,r])),missing=context.filter(r=>r.needsLabel),updates=new Map(),used=new Set();
 if(!Array.isArray(proposal)||proposal.length!==missing.length)throw Error('AI must label every missing or legacy Jira order exactly once.');
 for(const row of context){if(row.labels.length>1)throw Error('Resolve multiple existing BR labels for '+row.key);if(row.labels.length===1){if(used.has(row.labels[0]))throw Error('Duplicate existing BR order label '+row.labels[0]);used.add(row.labels[0]);}}
 for(const p of proposal){
  const row=p&&byKey.get(p.key),parsed=parse(p?.label);
  if(!row?.needsLabel||updates.has(p.key)||!parsed||parsed.prefix!==row.brPrefix||row.labels.length&&row.labels[0]!==p.label||!row.labels.length&&used.has(p.label))throw Error('Invalid, duplicate or wrong-BR AI completion label for '+String(p?.key||'item'));
  updates.set(p.key,p.label);used.add(p.label);
 }
 const final=rows.map(r=>updates.has(r.key)?{...r,labels:[...rawLabels(r).filter(l=>!LEGACY.test(l)&&!SCOPED.test(l)),updates.get(r.key)]}:r);
 const index=scopeIndex(final);
 for(const group of index.ordered){
  if(group.error)throw Error(group.error);
  const state=inspectGroup(group,index);if(state.issues.size)throw Error([...state.issues.values()][0]);
 }
 for(const row of index.all)for(const key of row.dependsOn||[]){const dep=index.byKey.get(key);if(!dep||compare(labels(dep)[0],labels(row)[0])>=0)throw Error('Completion order conflicts with Jira dependency '+key+' → '+row.key);}
 return [...updates].map(([key,label])=>({key,label}));
}
async function liveRows(config,token){const rows=[];const {scanProject}=require('./jira-project-inventory');const result=await scanProject({config,token,projectKey:config.get('jira.projectKey'),repairRoleLabels:false,onPage:p=>rows.push(...p.issues)});if(result.cancelled||result.truncated)throw Error('Complete Jira inventory required before changing work.');return rows;}
async function assertReady(config,token,key){const rows=await liveRows(config,token);const row=project(rows).find(r=>r.key===key);if(!row)throw Error('Jira issue is not visible in the selected project.');if(row.completionBlocked)throw Error(key+' is blocked: '+row.completionBlockers.join('; '));return row;}
// Publish approved changes using atomic add/remove operations; leave unrelated labels unchanged.
async function publish(config,token,rows,proposal,shouldContinue=()=>true){
 const updates=validatePlan(rows,proposal),{requestJson,baseAtlassian}=require('./clients'),auth={token,basicEmail:config.get('jira.email')},site=baseAtlassian(config);
 const projectKey=String(config.get('jira.projectKey')||'').toUpperCase();
 const permissions=await requestJson(site+'/rest/api/3/mypermissions?projectKey='+encodeURIComponent(projectKey)+'&permissions=EDIT_ISSUES',auth);
 if(permissions?.permissions?.EDIT_ISSUES?.havePermission!==true)throw Error('Jira Edit Issues permission required.');
 const fingerprint=items=>JSON.stringify(items.filter(tracked).map(r=>[r.key,r.updated,r.created,parentKeys(r),labels(r),legacyLabels(r)]).sort((a,b)=>a[0].localeCompare(b[0])));
 const before=await liveRows(config,token);if(fingerprint(before)!==fingerprint(rows))throw Error('Jira changed during AI labeling. Refresh and retry.');
 // Publish roots first so a partial retry retains the same chronological anchors.
 const index=scopeIndex(rows),rootKeys=new Set(index.ordered.map(g=>g.root.key)),byKey=new Map(rows.map(r=>[r.key,r]));
 updates.sort((a,b)=>Number(rootKeys.has(b.key))-Number(rootKeys.has(a.key))||compare(a.label,b.label));
 for(const update of updates){
  if(!shouldContinue())throw Error('Project changed; labeling stopped. Refresh before resuming.');
  const url=site+'/rest/api/3/issue/'+encodeURIComponent(update.key),latest=await requestJson(url+'?fields=project,labels,updated',auth),prior=byKey.get(update.key);
  if(latest.fields?.project?.key!==projectKey||latest.fields?.updated!==prior.updated||JSON.stringify(labels(latest))!==JSON.stringify(labels(prior))||JSON.stringify(legacyLabels(latest))!==JSON.stringify(legacyLabels(prior)))throw Error('Jira changed during labeling: '+update.key);
  const operations=legacyLabels(latest).map(remove=>({remove}));if(!labels(latest).includes(update.label))operations.push({add:update.label});
  if(operations.length)await requestJson(url,{...auth,method:'PUT',data:{update:{labels:operations}}});
  const verified=await requestJson(url+'?fields=labels',auth);if(labels(verified).length!==1||labels(verified)[0]!==update.label||legacyLabels(verified).length)throw Error('Completion label could not be verified: '+update.key);
 }
 const after=await liveRows(config,token);
 if(updates.some(u=>labels(after.find(r=>r.key===u.key)||{}).join()!==u.label))throw Error('Label publication needs reconciliation. Refresh Jira.');
 validatePlan(after,[]);return updates.length;
}
module.exports={tracked,labels,legacyLabels,needsLabel,done,parse,compare,scopeIndex,planContext,lifecycleRank,lifecycleConflicts,project,validatePlan,liveRows,assertReady,publish};
