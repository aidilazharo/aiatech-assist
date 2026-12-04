'use strict';
const {roleFromType}=require('../media/ba-jira-epics');
function tracked(row){const type=String(row.type||row.fields?.issuetype?.name||'');return /^(br|business requirements?|epic|features?|(?:user )?stor(?:y|ies)|tasks?|sub[- ]?tasks?)$/i.test(type)||!!roleFromType(type);}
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
const ROOT_LINK='atgv-br-root-';
function rootLinks(row){return rawLabels(row).filter(l=>typeof l==='string'&&l.startsWith(ROOT_LINK)).map(l=>l.slice(ROOT_LINK.length));}
function nativeParents(row){return [...new Set([row.parentKey||row.fields?.parent?.key,row.sourceStoryKey].filter(Boolean))];}
function parentKeys(row){return [...new Set([...nativeParents(row),...rootLinks(row)])];}
// Recover only exact, marker-verified publication identities. A BR number alone
// is never evidence of ownership, and conflicting native links are not changed.
function rootRepairPlan(rows,evidence=[]){
 const index=scopeIndex(rows),claims=new Map(),candidates=[];
 for(const entry of evidence){
  const root=index.byKey.get(entry.rootKey),item=index.byKey.get(entry.key);
  if(!root||!item||!index.groups.has(root.key)||root.key===item.key||!entry.marker||!entry.rootMarker||!rawLabels(root).includes(entry.rootMarker)||!rawLabels(item).includes(entry.marker))continue;
  if(!claims.has(item.key))claims.set(item.key,new Set());
  claims.get(item.key).add(root.key);
 }
 for(const [key,roots] of claims){
  const item=index.byKey.get(key);
  if(roots.size!==1||!index.errors.has(key)||nativeParents(item).length||rootLinks(item).length||index.groups.has(key))continue;
  const rootKey=[...roots][0];
  const claim=evidence.find(e=>e.key===key&&e.rootKey===rootKey&&rawLabels(item).includes(e.marker)&&rawLabels(index.byKey.get(rootKey)).includes(e.rootMarker));
  candidates.push({...claim,label:ROOT_LINK+rootKey});
 }
 return candidates;
}
async function repairMissingRoots(config,token,rows,evidence,{shouldContinue=()=>true,report=()=>{},request,refresh}={}){
 const {requestJson,baseAtlassian}=require('./clients');
 request=request||requestJson;refresh=refresh||(()=>liveRows(config,token));
 const repairs=rootRepairPlan(rows,evidence),site=baseAtlassian(config),auth={token,basicEmail:config.get('jira.email')},projectKey=String(config.get('jira.projectKey')||'').toUpperCase();
 if(!repairs.length)return {rows,repaired:0};
 const permission=await request(site+'/rest/api/3/mypermissions?projectKey='+encodeURIComponent(projectKey)+'&permissions=EDIT_ISSUES',auth);
 if(permission?.permissions?.EDIT_ISSUES?.havePermission!==true){report('Automatic BR traceability repair requires Jira Edit Issues permission.');return {rows,repaired:0};}
 const read=key=>request(site+'/rest/api/3/issue/'+encodeURIComponent(key)+'?fields=project,issuetype,parent,labels,updated,description',auth);
 let repaired=0;
 for(const repair of repairs){
  if(!shouldContinue())throw Error('Project changed during BR traceability repair.');
  const prior=rows.find(r=>r.key===repair.key);
  try{
   const [item,root]=await Promise.all([read(repair.key),read(repair.rootKey)]);
   if(!shouldContinue())throw Error('Project changed during BR traceability repair.');
   if(item.key!==repair.key||root.key!==repair.rootKey||item.fields?.project?.key!==projectKey||root.fields?.project?.key!==projectKey||item.fields?.updated!==prior.updated||item.fields?.parent?.key||rootLinks(item).length||!rootCandidate(root)||!rawLabels(item).includes(repair.marker)||!rawLabels(root).includes(repair.rootMarker))throw Error('Live Jira identity or hierarchy changed');
   await request(site+'/rest/api/3/issue/'+encodeURIComponent(repair.key),{...auth,method:'PUT',data:{update:{labels:[{add:repair.label}]}}});
   const checked=await read(repair.key);
   if(checked.key!==repair.key||checked.fields?.project?.key!==projectKey||rootLinks(checked).join()!==repair.rootKey)throw Error('BR root label could not be verified');
   repaired++;report('Verified Jira BR traceability repair: '+repair.key+' -> '+repair.rootKey);
  }catch(error){report('BR traceability repair deferred for '+repair.key+': '+String(error.message||error).slice(0,200));}
 }
 return {rows:await refresh(),repaired};
}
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
  if(!root)errors.set(key,'No unambiguous Jira BR root for '+key+'; automatic traceability repair requires verified publication evidence.');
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
// Jira links and BA-approved dependency labels are authoritative, never BR number.
const DEP_PREFIX='atgv-br-depends-on-';
const TASK_DEP_PREFIX='atgv-task-depends-on-';
const ISSUE_KEY=/^[A-Z][A-Z0-9_]{0,29}-[1-9][0-9]*$/;
function dependencyLabels(row){return rawLabels(row).filter(l=>typeof l==='string'&&(l.startsWith(DEP_PREFIX)||l.startsWith(TASK_DEP_PREFIX)));}
function dependencyKey(label){return label.slice(label.startsWith(TASK_DEP_PREFIX)?TASK_DEP_PREFIX.length:DEP_PREFIX.length);}
function directDependencies(row){return [...new Set([...(Array.isArray(row.dependsOn)?row.dependsOn:[]),...dependencyLabels(row).map(dependencyKey)])];}
function dependencyGraph(index,states){
 const graph=new Map(index.all.map(r=>[r.key,new Set(directDependencies(r))])),errors=new Map();
 for(const row of index.all){
  const own=index.membership.get(row.key);
  for(const l of dependencyLabels(row)){
   const key=dependencyKey(l),task=l.startsWith(TASK_DEP_PREFIX);
   const valid=task?own&&index.membership.get(key)===own&&!index.groups.has(row.key)&&!index.groups.has(key):index.groups.has(row.key)&&index.groups.has(key);
   if(!ISSUE_KEY.test(key)||!valid||key===row.key)errors.set(row.key,'Invalid approved BR dependency '+l+'; BA must reconcile.');
  }
  const group=index.groups.get(own),state=states.get(own);
  if(!group||!state)continue;
  // Root-level cross-BR blockers are inherited by EVERY task; root-to-own-child
  // links are ordinary closure prerequisites and must not lock their own child.
  for(const key of directDependencies(group.root))if(index.membership.get(key)!==own||key===group.root.key)graph.get(row.key).add(key);
  for(const child of state.children.get(row.key)||[])graph.get(row.key).add(child.key);
 }
 // An adjacent predecessor chain expresses the entire sequential phase/item
 // order in linear space, without introducing any cross-BR chronological edges.
 for(const state of states.values()){
  const sorted=[...state.byLabel].sort(([a],[b])=>compare(a,b));
  const explicit=sorted.some(([,members])=>members.some(row=>dependencyLabels(row).some(l=>l.startsWith(TASK_DEP_PREFIX))));
  for(let n=1;n<sorted.length;n++)for(const row of sorted[n][1]){
   // An AI-reviewed task dependency replaces only this task's implicit predecessor.
   // Unreviewed tasks retain conservative sequencing; in a split BR they wait
   // for all earlier work so integration cannot silently skip a parallel branch.
   if(dependencyLabels(row).some(l=>l.startsWith(TASK_DEP_PREFIX)))continue;
   const earlier=explicit?sorted.slice(0,n):sorted.slice(n-1,n);
   for(const [,members] of earlier)for(const before of members)graph.get(row.key).add(before.key);
  }
 }
 const degree=new Map(),reverse=new Map();
 for(const [key,deps] of graph){
  let count=0;
  for(const dep of deps){
   if(!graph.has(dep)){errors.set(key,'Prerequisite '+(dep||'(missing key)')+' is not visible in the tracked Jira inventory.');continue;}
   count++;
   if(!reverse.has(dep))reverse.set(dep,[]);
   reverse.get(dep).push(key);
  }
  degree.set(key,count);
 }
 const queue=[...degree].filter(([,n])=>n===0).map(([k])=>k),visited=new Set(),satisfied=new Map();
 for(let n=0;n<queue.length;n++){
  const key=queue[n],row=index.byKey.get(key),own=index.membership.get(key),group=index.groups.get(own),state=states.get(own);
  visited.add(key);
  satisfied.set(key,!!group&&!group.error&&!state?.issues.size&&!errors.has(key)&&done(row)&&[...graph.get(key)].every(d=>satisfied.get(d)===true));
  for(const dependent of reverse.get(key)||[]){degree.set(dependent,degree.get(dependent)-1);if(degree.get(dependent)===0)queue.push(dependent);}
 }
 const unresolved=new Set([...graph.keys()].filter(k=>!visited.has(k)));
 return {graph,errors,unresolved,satisfied};
}
function inspectAll(index){return new Map(index.ordered.map(g=>[g.root.key,inspectGroup(g,index)]));}
// Analyze the order plan independently of the authorization checks for role work.
function inspectOrder(rows){
 const index=scopeIndex(rows),states=inspectAll(index);
 return {index,states,...dependencyGraph(index,states)};
}
let visibilityReader=null;
function setVisibilityReader(reader){visibilityReader=reader;}
async function applySharedVisibility(config,token,rows){
 if(!visibilityReader)return rows;
 const hidden=await visibilityReader(config,token),keys=new Set(hidden.map(item=>item.key));
 const index=scopeIndex(rows);
 return rows.map(row=>({...row,brHidden:keys.has(row.key)||keys.has(index.membership.get(row.key))}));
}
async function assertVisible(config,token,key){
 const row=(await liveRows(config,token)).find(item=>item.key===key);
 if(!row||row.brHidden)throw Error('Business Requirement is hidden by its owner or unavailable.');
 return row;
}
// Completion order and dependency links are planning metadata only. They do
// not prevent starting work or selecting any visible BR. Identity/visibility
// and complete-inventory checks remain authorization safeguards.
function project(rows,{complete=true}={}){
 const index=scopeIndex(rows);
 return rows.map(row=>{
  if(!tracked(row))return row;
  const group=index.groups.get(index.membership.get(row.key)),ls=labels(row),label=ls.length===1?ls[0]:'',blockers=[];
  if(row.brHidden||group?.root.brHidden)blockers.push('Business Requirement is hidden by its owner');
  if(!complete)blockers.push('Refresh complete Jira inventory');
  if(!group)blockers.push(index.errors.get(row.key)||'BA must link a Jira BR root.');
  return {...row,completionOrder:label,completionBr:group?.prefix||'',completionBrRoot:group?.root.key||'',completionDependencies:[],completionWaitingDependencies:[],completionBrDependencies:[],completionBlocked:blockers.length>0,completionBlockers:blockers};
 });
}
// AI may propose root-to-root or exact same-BR task dependencies. Existing
// approved labels and native Jira links are preserved; manual task links remain valid.
function validateDependencies(rows,proposal=[]){
 const index=scopeIndex(rows),out=[],seen=new Set();
 if(!Array.isArray(proposal)||proposal.length>12)throw Error('Review at most 12 new BR dependencies at once.');
 for(const p of proposal){
  const blocked=String(p?.blockedKey||''),prerequisite=String(p?.prerequisiteKey||''),reason=String(p?.reason||'').trim();
  const id=blocked+'>'+prerequisite;
  const roots=index.groups.has(blocked)&&index.groups.has(prerequisite),same=index.membership.get(blocked)&&index.membership.get(blocked)===index.membership.get(prerequisite)&&!index.groups.has(blocked)&&!index.groups.has(prerequisite);
  const label=(roots?DEP_PREFIX:TASK_DEP_PREFIX)+prerequisite;
  if(!ISSUE_KEY.test(blocked)||!ISSUE_KEY.test(prerequisite)||(!roots&&!same)||blocked===prerequisite||seen.has(id)||!reason||reason.length>240||dependencyLabels(index.byKey.get(blocked)||{}).includes(label)||(roots&&directDependencies(index.byKey.get(blocked)).includes(prerequisite)))throw Error('Invalid, existing or duplicate proposed BR dependency: '+id);
  seen.add(id);out.push({blockedKey:blocked,prerequisiteKey:prerequisite,reason,label});
 }
 return out;
}
function planContext(rows){
 const index=scopeIndex(rows);
 const blocked=new Set(index.ordered.filter(g=>g.error).map(g=>g.root.key));
 // Review only verified BR scopes; unresolved records remain blocked for execution.
 const eligible=index.all.filter(row=>index.membership.get(row.key)&&!blocked.has(index.membership.get(row.key)));
 if(!eligible.length&&index.all.length)throw Error('No verified Jira BR scope available: '+[...index.errors.keys(),...blocked].join(', '));
 return eligible.map(row=>{const group=index.groups.get(index.membership.get(row.key));return {key:row.key,type:row.type,summary:row.summary,brPrefix:group.prefix,brRoot:group.root.key,brCreated:group.root.created,parentKeys:parentKeys(row),dependsOn:directDependencies(row),labels:labels(row),legacyLabels:legacyLabels(row),needsLabel:needsLabel(row)};});
}
// Normalize only the BR prefix and legacy migration using verified scope.
 // A collision, phase gap, unknown key or dependency conflict still requires a new proposal.
function normalizeProposal(context,proposal){
 if(!Array.isArray(proposal))return proposal;
 const byKey=new Map(context.map(row=>[row.key,row]));
 return proposal.map(item=>{
  const row=byKey.get(item?.key);
  if(!row?.needsLabel)return item;
  if(row.labels.length===1)return {key:row.key,label:row.labels[0]};
  const raw=String(item.label||'').trim().toUpperCase(),parsed=parse(raw);
  const suffix=parsed?.suffix||(LEGACY.test(raw)?raw:'');
  return suffix?{key:row.key,label:row.brPrefix+'-'+suffix}:item;
 });
}
async function reviewWithRetry(rows,ask,{attempts=3,onRetry=()=>{}}={}){
 const context=planContext(rows);let last;
 for(let attempt=0;attempt<attempts;attempt++){
  try{
   const proposed=await ask({context,attempt,feedback:last?.message||''});
   const dependencies=validateDependencies(rows,proposed?.dependencies??[]);
   const planned=validatePlan(rows,normalizeProposal(context,proposed?.items),dependencies);
   return {planned,dependencies};
  }catch(error){
   last=error;
   if(attempt+1<attempts)await onRetry({attempt:attempt+1,message:String(error.message||error)});
  }
 }
 throw Error('Completion order could not be verified after '+attempts+' attempts: '+String(last?.message||last));
}
function validatePlan(rows,proposal,dependencies=[]){
 const context=planContext(rows),byKey=new Map(context.map(r=>[r.key,r])),missing=context.filter(r=>r.needsLabel),updates=new Map(),used=new Set();
 if(!Array.isArray(proposal)||proposal.length!==missing.length)throw Error('AI must label every missing or legacy Jira order exactly once.');
 for(const row of context){if(row.labels.length>1)throw Error('Resolve multiple existing BR labels for '+row.key);if(row.labels.length===1){if(used.has(row.labels[0]))throw Error('Duplicate existing BR order label '+row.labels[0]);used.add(row.labels[0]);}}
 for(const p of proposal){
  const row=p&&byKey.get(p.key),parsed=parse(p?.label);
  if(!row?.needsLabel||updates.has(p.key)||!parsed||parsed.prefix!==row.brPrefix||row.labels.length&&row.labels[0]!==p.label||!row.labels.length&&used.has(p.label))throw Error('Invalid, duplicate or wrong-BR AI completion label for '+String(p?.key||'item'));
  updates.set(p.key,p.label);used.add(p.label);
 }
 const proposedDependencies=validateDependencies(rows,dependencies),adds=new Map();
 for(const d of proposedDependencies){if(!adds.has(d.blockedKey))adds.set(d.blockedKey,[]);adds.get(d.blockedKey).push(d.label);}
 const final=rows.map(r=>{const ls=updates.has(r.key)?[...rawLabels(r).filter(l=>!LEGACY.test(l)&&!SCOPED.test(l)),updates.get(r.key)]:rawLabels(r);return {...r,labels:[...ls,...(adds.get(r.key)||[])]};});
 const {index,states,errors,unresolved}=inspectOrder(final);
 const eligibleKeys=new Set(context.map(r=>r.key));
 for(const group of index.ordered){
  if(!eligibleKeys.has(group.root.key))continue;
  if(group.error)throw Error(group.error);
  const state=states.get(group.root.key);if(state.issues.size)throw Error([...state.issues.values()][0]);
 }
 const relevantErrors=[...errors].filter(([key])=>eligibleKeys.has(key));
 if(relevantErrors.length)throw Error(relevantErrors[0][1]);
 const relevantCycles=[...unresolved].filter(key=>eligibleKeys.has(key));
 if(relevantCycles.length)throw Error('Circular Jira dependency or conflict with sequential task order: '+relevantCycles.slice(0,8).join(', '));
 return [...updates].map(([key,label])=>({key,label}));
}

// Recover only order labels whose position is established by the verified Jira scope.
// Preserve existing qualified labels, dependencies, statuses and assignment metadata.
// Existing unique labels may still encode an invalid hierarchy. Reuse the
// exact set of scoped slots and stably topologically order verified members.
// Never change BR prefixes, issue relationships, dependencies or assignments.
function aggregateOrderRepair(group,index){
 const state=inspectGroup(group,index);
 if(![...state.issues.values()].some(reason=>reason.startsWith('Aggregate parent ')))return null;
 const slots=group.rows.map(row=>labels(row));
 if(slots.some((ls,i)=>ls.length!==1||parse(ls[0])?.prefix!==group.prefix||legacyLabels(group.rows[i]).length))return null;
 const ordered=group.rows.slice().sort((a,b)=>compare(labels(a)[0],labels(b)[0]));
 const names=ordered.map(row=>labels(row)[0]);
 if(new Set(names).size!==names.length)return null;
 const members=new Set(ordered.map(row=>row.key)),position=new Map(ordered.map((row,i)=>[row.key,i]));
 const prerequisites=new Map(ordered.map(row=>[row.key,new Set(directDependencies(row).filter(key=>members.has(key)))]));
 for(const [parent,children] of state.children)for(const child of children)prerequisites.get(parent).add(child.key);
 const remaining=new Set(members),result=[];
 while(remaining.size){
  const next=[...remaining].filter(key=>[...prerequisites.get(key)].every(dep=>!remaining.has(dep))).sort((a,b)=>position.get(a)-position.get(b))[0];
  if(!next)return null;
  remaining.delete(next);result.push(next);
 }
 return new Map(result.map((key,i)=>[key,names[i]]).filter(([key,label])=>labels(index.byKey.get(key))[0]!==label));
}
function orderProblems(rows){
 const {index,states,errors,unresolved}=inspectOrder(rows),out={};
 const add=(key,reason)=>{if(reason)(out[key]||(out[key]=[])).push(reason);};
 for(const row of index.all){
  const group=index.groups.get(index.membership.get(row.key));
  add(row.key,index.errors.get(row.key));add(row.key,group?.error);
  add(row.key,states.get(group?.root.key)?.issues.get(row.key));add(row.key,errors.get(row.key));
  if(unresolved.has(row.key))add(row.key,'Circular or conflicting Jira completion order');
 }
 return out;
}
function repairOrderPlan(rows){
 const index=scopeIndex(rows),repairs=[];
 for(const group of index.ordered){
  if(group.error||group.rows.length>500)continue;
  const proposed=new Map(),used=new Set(),missing=[];let unsafe=false;
  for(const row of group.rows){
   const scoped=labels(row),legacy=legacyLabels(row);
   if(scoped.length>1||legacy.length>1){unsafe=true;break;}
   const p=scoped.length?parse(scoped[0]):null;
   if(scoped.length&&(!p||p.prefix!==group.prefix||legacy.length&&legacy[0]!==p.suffix)){unsafe=true;break;}
   const label=p?scoped[0]:legacy.length?group.prefix+'-'+legacy[0]:'';
   if(!label){missing.push(row);continue;}
   if(used.has(label)){unsafe=true;break;}
   used.add(label);
   if(!p||legacy.length)proposed.set(row.key,label);
  }
  if(unsafe)continue;
  if(!missing.length&&!proposed.size){const hierarchy=aggregateOrderRepair(group,index);if(hierarchy)for(const [key,label] of hierarchy)proposed.set(key,label);}
  // A sole missing slot in a contiguous phase is forced by the retained labels.
  // An unlabeled aggregate root must close after its entire hierarchy.
  if(missing.length===1){
   const row=missing[0],positions=[...used].map(parse).sort((a,b)=>a.phase.localeCompare(b.phase)||a.number-b.number);
   const gaps=[];let excessive=false;
   if(positions.length){
    const last=positions[positions.length-1];
    for(let code=65;code<=last.phase.charCodeAt(0);code++){
     const phase=String.fromCharCode(code),members=positions.filter(p=>p.phase===phase);
     const max=members.length?members[members.length-1].number:1;
     if(max>group.rows.length){excessive=true;break;}
     for(let n=1;n<=max;n++)if(!used.has(group.prefix+'-'+phase+n))gaps.push(group.prefix+'-'+phase+n);
    }
    if(!excessive&&gaps.length===1)proposed.set(row.key,gaps[0]);
    else if(!excessive&&!gaps.length&&row.key===group.root.key&&last.number<9999)proposed.set(row.key,group.prefix+'-'+last.phase+(last.number+1));
   }else if(row.key===group.root.key&&group.rows.length===1)proposed.set(row.key,group.prefix+'-A1');
   if(!proposed.has(row.key))continue;
  }else if(missing.length)continue;
  if(!proposed.size)continue;
  const preview=rows.map(row=>proposed.has(row.key)?{...row,labels:[...rawLabels(row).filter(l=>!LEGACY.test(l)&&!SCOPED.test(l)),proposed.get(row.key)]}:row);
  const next=scopeIndex(preview),updated=next.groups.get(group.root.key),states=inspectAll(next);
  if(!updated||updated.error||states.get(group.root.key).issues.size)continue;
  const graph=dependencyGraph(next,states);
  if(updated.rows.some(row=>graph.errors.has(row.key)||graph.unresolved.has(row.key)))continue;
  for(const [key,label] of proposed)repairs.push({key,label,rootKey:group.root.key});
 }
 return repairs;
}
// Plan AI repairs independently for each verified Jira BR root. Unique qualified
// labels are locked; duplicate/multiple same-prefix labels are repairable only
// after a full-project graph validation. Never infer root identity from a number.
function scopedRepairContexts(rows){
 const index=scopeIndex(rows),out=[];
 for(const group of index.ordered){
  if(group.error||group.rows.length>500)continue;
  const state=inspectGroup(group,index);if(!state.issues.size)continue;
  const counts=new Map();
  for(const row of group.rows)for(const label of labels(row))counts.set(label,(counts.get(label)||0)+1);
  const hierarchyConflict=[...state.issues.values()].some(reason=>reason.startsWith('Aggregate parent '));
  const context=group.rows.map(row=>{
   const ls=labels(row),legacy=legacyLabels(row),locked=!hierarchyConflict&&ls.length===1&&counts.get(ls[0])===1&&parse(ls[0])?.prefix===group.prefix?ls[0]:'';
   return {key:row.key,type:row.type,summary:row.summary,brRoot:group.root.key,brPrefix:group.prefix,parentKeys:parentKeys(row),dependsOn:directDependencies(row),labels:ls,legacyLabels:legacy,lockedLabel:locked,needsLabel:!locked||legacy.length>0};
  });
  if(context.some(row=>row.needsLabel))out.push({rootKey:group.root.key,context});
 }
 return out;
}
function validateScopedRepair(rows,scope,proposal){
 const fresh=scopedRepairContexts(rows).find(x=>x.rootKey===scope.rootKey);
 if(!fresh||JSON.stringify(fresh.context)!==JSON.stringify(scope.context))throw Error('BR repair scope changed.');
 const missing=fresh.context.filter(r=>r.needsLabel),byKey=new Map(missing.map(r=>[r.key,r])),updates=new Map();
 if(!Array.isArray(proposal)||proposal.length!==missing.length)throw Error('Return exactly one label for every repairable item in this BR.');
 for(const item of proposal){
  const row=byKey.get(item?.key),raw=String(item?.label||'').trim().toUpperCase(),parsed=parse(raw),suffix=parsed?.suffix||(LEGACY.test(raw)?raw:'');
  const label=parsed?raw:suffix&&row?row.brPrefix+'-'+suffix:'';
  if(!row||updates.has(row.key)||!parse(label)||parse(label).prefix!==row.brPrefix||row.lockedLabel&&row.lockedLabel!==label)
   throw Error('Invalid or changed locked completion-order label for '+String(item?.key||'item'));
  updates.set(row.key,label);
 }
 const preview=rows.map(row=>updates.has(row.key)?{...row,labels:[...rawLabels(row).filter(l=>!SCOPED.test(l)&&!LEGACY.test(l)),updates.get(row.key)]}:row);
 const index=scopeIndex(preview),group=index.groups.get(scope.rootKey),states=inspectAll(index);
 if(!group||group.error||states.get(scope.rootKey).issues.size)throw Error(group?.error||[...(states.get(scope.rootKey)?.issues.values()||[])][0]||'Invalid BR repair scope.');
 const graph=dependencyGraph(index,states);
 for(const row of group.rows)if(graph.errors.has(row.key)||graph.unresolved.has(row.key))throw Error(graph.errors.get(row.key)||'Circular Jira dependencies in '+row.key);
 // Repairs may not introduce graph errors or cycles anywhere else in the project.
 const before=scopeIndex(rows),prior=dependencyGraph(before,inspectAll(before));
 for(const [key,error] of graph.errors)if(!prior.errors.has(key))throw Error(error);
 for(const key of graph.unresolved)if(!prior.unresolved.has(key))throw Error('Repair would introduce a dependency cycle: '+key);
 return [...updates].map(([key,label])=>({key,label,rootKey:scope.rootKey}));
}
// Serialize repairs per Jira project, recheck the complete live inventory before
// writing, and verify each label with Jira. Never reset a role or task assignee.
const repairFlights=new Map(),aiRepairAttempts=new Map();
async function repairMissingOrder(config,token,rows,{shouldContinue=()=>true,report=()=>{},request,refresh,ask,maxRepairs=100,maxAiScopes=8}={}){
 const {requestJson,baseAtlassian}=require('./clients');
 request=request||requestJson;refresh=refresh||(()=>liveRows(config,token));
 const site=baseAtlassian(config),projectKey=String(config.get('jira.projectKey')||'').toUpperCase(),auth={token,basicEmail:config.get('jira.email')};
 const flightKey=site+'|'+projectKey+'|'+String(config.get('jira.email')||'');
 const canAsk=items=>typeof ask==='function'&&scopedRepairContexts(items).length>0;
 if((!repairOrderPlan(rows).length&&!canAsk(rows))||!shouldContinue())return {rows,repaired:0};
 if(repairFlights.has(flightKey)){await repairFlights.get(flightKey);return {rows:shouldContinue()?await refresh():rows,repaired:0};}
 const run=async()=>{
  let repaired=0,current=rows,attempted=0;
  const same=(a,b)=>JSON.stringify([...a].sort())===JSON.stringify([...b].sort());
  // Keep each batch bounded, while independent BRs never share an AI proposal.
  const publishGroup=async plans=>{
   if(!plans.length||plans.length>maxRepairs-repaired||!shouldContinue())return;
   const byKey=new Map(current.map(row=>[row.key,row]));
   const scope=scopeIndex(current).groups.get(plans[0].rootKey);
   if(!scope||plans.some(p=>p.rootKey!==scope.root.key))throw Error('Unverified repair group.');
   const read=key=>request(site+'/rest/api/3/issue/'+encodeURIComponent(key)+'?fields=project,labels,updated',auth);
   // Verify all members before the first label mutation.
   for(const row of scope.rows){
    const live=await read(row.key);
    if(!shouldContinue()||live.key!==row.key||live.fields?.project?.key!==projectKey||!row.updated||live.fields?.updated!==row.updated||!same(rawLabels(live),rawLabels(row)))throw Error('Jira changed during automatic order repair: '+row.key);
   }
   for(const plan of plans){
    if(!shouldContinue())break;
    const prior=byKey.get(plan.key),url=site+'/rest/api/3/issue/'+encodeURIComponent(plan.key),live=await read(plan.key);
    if(!shouldContinue()||live.key!==plan.key||live.fields?.project?.key!==projectKey||!prior.updated||live.fields?.updated!==prior.updated||!same(rawLabels(live),rawLabels(prior)))throw Error('Jira changed during automatic order repair: '+plan.key);
    const operations=[...legacyLabels(live),...labels(live).filter(l=>l!==plan.label)].map(remove=>({remove}));
    if(!labels(live).includes(plan.label))operations.push({add:plan.label});
    if(operations.length)await request(url,{...auth,method:'PUT',data:{update:{labels:operations}}});
    const verified=await read(plan.key);
    if(verified.key!==plan.key||verified.fields?.project?.key!==projectKey||labels(verified).join()!==plan.label||legacyLabels(verified).length)throw Error('Could not verify automatic order repair: '+plan.key);
    repaired++;report('Verified automatic completion-order repair: '+plan.key+' = '+plan.label);
   }
  };
  const repairScope=async plans=>{
   try{await publishGroup(plans);}
   catch(error){report('Automatic completion-order repair deferred for '+plans[0]?.rootKey+': '+String(error.message||error).slice(0,240));}
   // Always refresh after a write attempt, including partial failure.
   if(shouldContinue())current=await refresh();
  };
  try{
   const permission=await request(site+'/rest/api/3/mypermissions?projectKey='+encodeURIComponent(projectKey)+'&permissions=EDIT_ISSUES',auth);
   if(permission?.permissions?.EDIT_ISSUES?.havePermission!==true){report('Automatic order repair requires Jira Edit Issues permission.');return {rows,repaired};}
   current=await refresh();
   const deterministicRoots=[...new Set(repairOrderPlan(current).map(p=>p.rootKey))];
   for(const rootKey of deterministicRoots){
    if(!shouldContinue()||repaired>=maxRepairs)break;
    const plans=repairOrderPlan(current).filter(p=>p.rootKey===rootKey);
    if(plans.length&&plans.length<=maxRepairs-repaired)await repairScope(plans);
   }
   if(typeof ask==='function')for(const rootKey of scopedRepairContexts(current).map(x=>x.rootKey)){
    if(!shouldContinue()||repaired>=maxRepairs||attempted>=maxAiScopes)break;
    const scope=scopedRepairContexts(current).find(x=>x.rootKey===rootKey);if(!scope)continue;
    const count=scope.context.filter(r=>r.needsLabel).length;if(count>maxRepairs-repaired)continue;
    const key=flightKey+'|'+rootKey,signature=JSON.stringify(scope.context),previous=aiRepairAttempts.get(key);
    if(previous?.signature===signature&&Date.now()-previous.at<300000)continue;
    if(aiRepairAttempts.size>=1000)aiRepairAttempts.delete(aiRepairAttempts.keys().next().value);
    aiRepairAttempts.set(key,{signature,at:Date.now()});attempted++;
    let plans,last;
    for(let attempt=0;attempt<3&&shouldContinue();attempt++){
     try{
      const response=await ask({context:scope.context,attempt,feedback:last?.message||''});
      if(!shouldContinue())break;
      plans=validateScopedRepair(current,scope,response?.items);break;
     }catch(error){last=error;report('Automatic order repair '+rootKey+' attempt '+(attempt+1)+': '+String(error.message||error).slice(0,200));}
    }
    if(plans?.length&&shouldContinue())await repairScope(plans);
   }
   return {rows:current,repaired};
  }catch(error){
   report('Automatic completion-order repair deferred: '+String(error.message||error).slice(0,240));
   return {rows:shouldContinue()?await refresh().catch(()=>current):current,repaired};
  }
 };
 const pending=run();repairFlights.set(flightKey,pending);
 try{return await pending;}finally{if(repairFlights.get(flightKey)===pending)repairFlights.delete(flightKey);}
}

async function liveRows(config,token){const rows=[];const {scanProject}=require('./jira-project-inventory');const result=await scanProject({config,token,projectKey:config.get('jira.projectKey'),repairRoleLabels:false,onPage:p=>rows.push(...p.issues)});if(result.cancelled||result.truncated)throw Error('Complete Jira inventory required before changing work.');return applySharedVisibility(config,token,rows);}
// Reopening/backlog transitions remain available so blockers can be repaired.
function executionTransition(transition){return /^(done|indeterminate)$/i.test(transition?.statusCategory||'')||/^(done|completed|closed|resolved|in progress|in development|testing|in review)$/i.test(transition?.to||'');}
function completionTransition(transition){return /^done$/i.test(transition?.statusCategory||'')||/^(done|completed|closed|resolved)$/i.test(transition?.to||'');}
async function assertTransitionReady(config,token,issue,transition,ready=assertReady){
 if(tracked(issue)&&visibilityReader)await assertVisible(config,token,issue.key);
 if(tracked(issue)&&executionTransition(transition))return ready(config,token,issue.key);
}
// A BR Epic is a closure aggregate, not an executable role task. Validate the
// actual role scope, permitting only internal waits for a single role contribution.
function assertRoleContributionReady(rows,rootKey,taskKeys){
 const byKey=new Map(rows.map(row=>[row.key,row])),root=byKey.get(rootKey),keys=new Set(taskKeys||[]);
 if(!root||root.completionBrRoot!==rootKey||!keys.size||keys.has(rootKey))throw Error('No verified BR role scope.');
 const reasons=row=>(row.completionBlockers||[]).filter(reason=>!String(reason).startsWith('Prerequisites must be completed: '));
 const hard=reasons(root);if(hard.length)throw Error(rootKey+' is blocked: '+hard.join('; '));
 for(const key of keys){
  const row=byKey.get(key);
  if(!row||row.completionBrRoot!==rootKey)throw Error(key+' has no verified BR order mapping.');
  if(String(row.statusCategory||row.fields?.status?.statusCategory?.key||'').toLowerCase()==='done'&&!done(row))throw Error(key+' is cancelled or otherwise not deliverable.');
  const waiting=row.completionWaitingDependencies||[],blocked=reasons(row);
  if(blocked.length||row.completionBlocked!==false&&!waiting.length)throw Error(key+' is blocked: '+(blocked.join('; ')||'Refresh complete Jira inventory.'));
  const external=waiting.filter(dep=>!keys.has(dep));
  if(external.length)throw Error(key+' is blocked: Prerequisites must be completed: '+external.map(dep=>(byKey.get(dep)?.completionOrder||dep)+' ('+dep+')').join(', '));
 }
 return true;
}
async function assertRoleContribution(config,token,rootKey,taskKeys){
 const rows=await liveRows(config,token);
 return assertRoleContributionReady(project(rows),rootKey,taskKeys);
}
async function assertReady(config,token,key){const rows=await liveRows(config,token);const row=project(rows).find(r=>r.key===key);if(!row)throw Error('Jira issue is not visible in the selected project.');if(row.completionBlocked)throw Error(key+' is blocked: '+row.completionBlockers.join('; '));return row;}
// Publish approved changes using atomic add/remove operations; leave unrelated labels unchanged.
async function publish(config,token,rows,proposal,shouldContinue=()=>true,dependencies=[]){
 const updates=validatePlan(rows,proposal,dependencies),approved=validateDependencies(rows,dependencies),{requestJson,baseAtlassian}=require('./clients'),auth={token,basicEmail:config.get('jira.email')},site=baseAtlassian(config);
 const projectKey=String(config.get('jira.projectKey')||'').toUpperCase();
 const permissions=await requestJson(site+'/rest/api/3/mypermissions?projectKey='+encodeURIComponent(projectKey)+'&permissions=EDIT_ISSUES',auth);
 if(permissions?.permissions?.EDIT_ISSUES?.havePermission!==true)throw Error('Jira Edit Issues permission required.');
 const fingerprint=items=>JSON.stringify(items.filter(tracked).map(r=>[r.key,r.updated,r.created,parentKeys(r),labels(r).sort(),legacyLabels(r).sort(),directDependencies(r).sort(),dependencyLabels(r).sort()]).sort((a,b)=>a[0].localeCompare(b[0])));
 const before=await liveRows(config,token);if(fingerprint(before)!==fingerprint(rows))throw Error('Jira changed during AI review. Refresh and retry.');
 const byKey=new Map(rows.map(r=>[r.key,r])),writes=new Map();
 for(const d of approved){const w=writes.get(d.blockedKey)||{key:d.blockedKey,dependencies:[]};w.dependencies.push(d.label);writes.set(w.key,w);}
 // Publish dependency roots first; each update changes only exact approved labels.
 const roots=new Set(scopeIndex(rows).ordered.map(g=>g.root.key));
 updates.sort((a,b)=>Number(roots.has(b.key))-Number(roots.has(a.key))||compare(a.label,b.label));
 for(const u of updates){const w=writes.get(u.key)||{key:u.key,dependencies:[]};w.label=u.label;writes.set(u.key,w);}
 const liveDependencies=issue=>[...new Set((issue.fields?.issuelinks||[]).filter(l=>/is blocked by/i.test(String(l.type?.inward||''))&&l.inwardIssue).map(l=>String(l.inwardIssue.key||'')))].sort();
 for(const update of writes.values()){
  if(!shouldContinue())throw Error('Project changed; publication stopped. Refresh before resuming.');
  const url=site+'/rest/api/3/issue/'+encodeURIComponent(update.key),latest=await requestJson(url+'?fields=project,labels,updated,issuelinks',auth),prior=byKey.get(update.key);
  if(latest.fields?.project?.key!==projectKey||latest.fields?.updated!==prior.updated||JSON.stringify(labels(latest).sort())!==JSON.stringify(labels(prior).sort())||JSON.stringify(legacyLabels(latest).sort())!==JSON.stringify(legacyLabels(prior).sort())||JSON.stringify(dependencyLabels(latest).sort())!==JSON.stringify(dependencyLabels(prior).sort())||JSON.stringify(liveDependencies(latest))!==JSON.stringify([...new Set(prior.dependsOn||[])].sort()))throw Error('Jira changed during publication: '+update.key);
  const operations=update.dependencies.filter(l=>!rawLabels(latest).includes(l)).map(add=>({add}));
  if(update.label){operations.push(...legacyLabels(latest).map(remove=>({remove})));if(!labels(latest).includes(update.label))operations.push({add:update.label});}
  if(operations.length)await requestJson(url,{...auth,method:'PUT',data:{update:{labels:operations}}});
  const verified=await requestJson(url+'?fields=labels',auth);
  if(update.label&&(labels(verified).length!==1||labels(verified)[0]!==update.label||legacyLabels(verified).length)||update.dependencies.some(l=>!rawLabels(verified).includes(l)))throw Error('Published completion order or dependency could not be verified: '+update.key);
 }
 const after=await liveRows(config,token),observed=new Map(after.map(r=>[r.key,r]));
 if(updates.some(u=>labels(observed.get(u.key)||{}).join()!==u.label)||approved.some(d=>!rawLabels(observed.get(d.blockedKey)||{}).includes(d.label)))throw Error('Jira publication needs reconciliation. Refresh Jira.');
 validatePlan(after,[]);return updates.length;
}
module.exports={orderProblems,setVisibilityReader,applySharedVisibility,assertVisible,scopedRepairContexts,validateScopedRepair,repairOrderPlan,repairMissingOrder,normalizeProposal,reviewWithRetry,rootRepairPlan,repairMissingRoots,tracked,labels,legacyLabels,needsLabel,done,parse,compare,scopeIndex,planContext,lifecycleRank,lifecycleConflicts,directDependencies,validateDependencies,inspectOrder,project,validatePlan,liveRows,assertReady,assertRoleContributionReady,assertRoleContribution,executionTransition,completionTransition,assertTransitionReady,publish};
