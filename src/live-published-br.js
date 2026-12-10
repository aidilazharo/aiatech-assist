'use strict';
// Read-only role projection. The BA draft, approvals, publication plan and
// Confluence source artifacts remain intact. Jira is the publication authority.
const crypto=require('node:crypto');
const {publishedRoots,isBrRootType}=require('./role-jira-inventory');
const ownership=require('./br-ownership');
const routing=require('./jira-role-routing');
const {roleFromType}=require('../media/ba-jira-epics');
const {fieldSection}=require('./jira-preview-details');
const {textFromAdf}=require('./utils');
const {normalizedContent}=require('./br-workflow');
const ID=/^\d{1,30}$/;
const inactive=new Set(['retired','retire-proposed','cancelled','canceled','rejected']);
const hash=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const plain=value=>typeof value==='string'?value: value&&typeof value==='object'?textFromAdf(value):'';
const clean=value=>String(value||'').trim();
function checks(issue){
 const f=issue.fields||{},text=plain(f.description),result={acceptanceCriteria:'',definitionOfDone:''};
 // Explicit sections only; don't invent acceptance criteria from a title.
 const matches=[...text.matchAll(/^(?:\s*#+\s*)?(Acceptance criteria|Definition of done)\s*:\s*/gim)];
 for(let i=0;i<matches.length;i++){
  const m=matches[i],field=fieldSection(m[1]);
  result[field]=text.slice(m.index+m[0].length,matches[i+1]?.index??text.length).trim();
 }
 for(const [id,name] of Object.entries(issue.names||{})){
  if(!/^customfield_\d+$/.test(id))continue;
  const field=fieldSection(name);if(!field)continue;
  const value=plain(f[id]).trim();
  if(value&&result[field]&&!result[field].includes(value))result[field]+='\n'+value;
  else if(value)result[field]=value;
 }
 return result;
}
function roleFor(item,old){
 const labels=(item.labels||[]).filter(x=>typeof x==='string'&&x.toLowerCase().startsWith('atgv-role-'));
 const labelRoles=labels.map(x=>routing.normalizeRole(x.slice(10)));
 if(labels.length&&(labelRoles.some(x=>!x)||new Set(labelRoles).size!==1))return '';
 const hints=[old?.row?.roleId,old?.row?.roleLabel?.replace(/^atgv-role-/i,''),old?.path?.match(/\/ROLE-([^/]+)$/i)?.[1]].filter(Boolean).map(routing.normalizeRole);
 if(hints.length&&(hints.some(x=>!x)||new Set(hints).size!==1||labelRoles.length&&labelRoles[0]!==hints[0]))return '';
 const typed=roleFromType(item.type);
 if(typed&&(labelRoles[0]&&labelRoles[0]!==typed||hints[0]&&hints[0]!==typed))return '';
 const role=labelRoles[0]||hints[0]||typed||'';
 if(role)return role;
 // Legacy unlabelled tasks must have a canonical development mapping.
 return old&&/^(task|subtask|sub-task|sub task)$/i.test(old.row.kind||old.row.issueType)&&/^(task|subtask|sub-task|sub task)$/i.test(item.type)?'software-developer':'';
}
// Jira-only imports are independent of the ATGV publication marker. A BR
// number is a display identifier, never sufficient approval or identity proof.
const brNumber=value=>/^\s*(BR-[0-9]{1,8})(?:[:·.\-–—]|\s|$)/i.exec(String(value||''))?.[1]?.toUpperCase()||'';
const normalizedBR=value=>/^BR-[0-9]{1,8}$/.test(String(value||''))?String(Number(String(value).slice(3))):'';
const rejectedStatus=value=>/^(?:draft|rejected|retired|cancelled|canceled|withdrawn|won.t do|duplicate)$/i.test(clean(value));
const approvedStatus=value=>/^(?:approved|accepted|published|ready for (?:development|implementation|design)|business approved|requirements approved)$/i.test(clean(value));
const approvalLabel=value=>/^(?:atgv-br-approved|br-approved|business-requirement-approved)$/i.test(String(value||''));
const baApprovalTitle=value=>/\b(?:approv(?:e|al|ed)|sign[ -]?off|accept(?:ance|ed)?)\b/i.test(clean(value))&&/\b(?:business requirements?|requirements?|BR|stakeholder)\b/i.test(clean(value));
function jiraOnlyRoots({register,items,projectKey,independentRoots=[],previous={},verified=[]}){
 const rows=items.filter(row=>row?.key?.startsWith(projectKey+'-')&&/^[A-Z][A-Z0-9_]*-[1-9][0-9]*$/.test(row.key));
 const byKey=new Map(rows.map(row=>[row.key,row])),children=new Map();
 if(byKey.size!==rows.length)return [];
 for(const row of rows)if(row.parentKey){if(!children.has(row.parentKey))children.set(row.parentKey,[]);children.get(row.parentKey).push(row);}
 const allRoots=rows.filter(row=>isBrRootType(row.type)),numberCounts=new Map();
 for(const row of allRoots){const n=normalizedBR(brNumber(row.summary));if(n)numberCounts.set(n,(numberCounts.get(n)||0)+1);}
 const localMappings=[...Object.entries(register.synced||{}),...Object.entries(register.roleTaskMappings||{})];
 const deleted=register.deletedRequirements||[],result=[];
 for(const row of allRoots){
  if(verified.some(root=>root.key===row.key)||row.brHidden||row.parentKey||!ID.test(String(row.id||'')))continue;
  const id=brNumber(row.summary),number=normalizedBR(id);
  if(!number||number==='0'||numberCounts.get(number)!==1)continue;
  if(verified.some(root=>normalizedBR(root.id)===number))continue;
  if(deleted.some(entry=>normalizedBR(entry.id)===number||entry.epicKey===row.key||entry.jiraKey===row.key))continue;
  if((register.brs||[]).some(br=>normalizedBR(br.id)===number&&inactive.has(br.status)))continue;
  const claims=localMappings.filter(([path,m])=>!path.includes('/')&&(normalizedBR(path)===number||m?.key===row.key));
  if(claims.some(([path,m])=>path!==id||m?.key!==row.key||m.issueId&&String(m.issueId)!==String(row.id)))continue;
  const shared=independentRoots.filter(entry=>normalizedBR(entry.id)===number||entry.key===row.key);
  if(shared.length>1||shared.some(entry=>entry.id!==id||entry.key!==row.key))continue;
  // A marker known to belong to another publication remains a conflict.
  if(independentRoots.some(entry=>entry.key!==row.key&&entry.marker&&row.labels?.includes(entry.marker))||
   localMappings.some(([path,m])=>path!==id&&m?.marker&&row.labels?.includes(m.marker)))continue;
  const prior=previous[row.key];
  if(prior&&(prior.brId!==id||String(prior.issueId)!==String(row.id)))continue;
  if(Object.values(previous).some(p=>p?.epic!==row.key&&normalizedBR(p?.brId)===number))continue;
  const keys=[row.key],seen=new Set(keys);
  for(let i=0;i<keys.length;i++)for(const child of children.get(keys[i])||[]){
   if(seen.has(child.key)||isBrRootType(child.type))continue;
   seen.add(child.key);keys.push(child.key);
  }
  if(keys.length<2||keys.some(key=>byKey.get(key)?.brHidden))continue;
  if(localMappings.some(([path,m])=>seen.has(m?.key)&&path.split('/')[0]!==id))continue;
  if(localMappings.some(([path,m])=>path.startsWith(id+'/')&&m?.key&&!seen.has(m.key)))continue;
  // Native Jira parentage is required; contradictory legacy root labels or
  // source-story links must never silently attach a task to the wrong BR.
  if(keys.some(key=>{
   const item=byKey.get(key);
   return (item.labels||[]).some(label=>typeof label==='string'&&label.startsWith('atgv-br-root-')&&label.slice(13)!==row.key)||
    !!item.sourceStoryKey&&!seen.has(item.sourceStoryKey);
  }))continue;
  const localBr=(register.brs||[]).find(br=>br.id===id);
  const localPublished=claims.length===1&&ownership.publishedSnapshot(register,localBr);
  const archived=(register.completedCycles||[]).some(cycle=>(cycle.requirements||[]).some(br=>br.id===id&&br.jiraKey===row.key&&br.approvedRevision&&br.approvedContent));
  const journal=shared[0];
  // The completed journal already verifies the exact published keys. Require
  // its entire confirmed child set to remain in the native Jira hierarchy;
  // removed historical labels alone are not a reason to lose approval.
  const journalProof=journal&&Array.isArray(journal.members)&&journal.members.length>0&&journal.members.every(m=>seen.has(m.key)&&m.key!==row.key);
  const archivedIndex=(register.completedIndex||[]).some(br=>br.id===id&&br.jiraKey===row.key&&br.approvedRevision);
  const approval=localPublished?'local-approved-publication':archived||archivedIndex?'archived-approved-publication':journalProof?'confirmed-journal-hierarchy':'';
  const hasRole=keys.slice(1).some(key=>!!roleFor(byKey.get(key),null));
  if(!hasRole)continue;
  // Only queue plausible Jira-only candidates. The full direct reads below
  // establish approval again, so cached status/labels cannot authorize work.
  const baDone=keys.slice(1).some(key=>{const task=byKey.get(key);return roleFor(task,null)==='business-analyst'&&baApprovalTitle(task.summary)&&String(task.statusCategory||'').toLowerCase()==='done'&&!rejectedStatus(task.status)&&!rejectedStatus(task.resolution);});
  if(!approval&&!approvedStatus(row.status)&&!(row.labels||[]).some(approvalLabel)&&!baDone)continue;
  result.push({id,key:row.key,keys,source:'jira-only',approval,journal:journalProof?journal:null});
 }
 return result;
}
function discoverRoots(args){
 const verified=publishedRoots(args.items,args.register,args);
 return [...verified,...jiraOnlyRoots({...args,verified})];
}
function verifyJiraOnlyApproval(root,issues){
 const epic=issues.find(issue=>issue.key===root.key),f=epic?.fields||{};
 if(!epic||brNumber(f.summary)!==root.id||f.parent?.key||rejectedStatus(f.status?.name)||rejectedStatus(f.resolution?.name))throw Error('Jira-only BR identity or approval changed.');
 if(root.approval==='local-approved-publication'||root.approval==='archived-approved-publication')return root.approval;
 if(root.approval==='confirmed-journal-hierarchy'&&root.journal?.members?.length&&root.journal.members.every(member=>issues.some(issue=>issue.key===member.key)))return root.approval;
 if(approvedStatus(f.status?.name))return 'jira-approved-status';
 if((f.labels||[]).some(approvalLabel))return 'jira-approval-label';
 const approval=issues.find(issue=>issue.key!==root.key&&roleFor({type:issue.fields?.issuetype?.name,labels:issue.fields?.labels||[]},null)==='business-analyst'&&baApprovalTitle(issue.fields?.summary)&&String(issue.fields?.status?.statusCategory?.key||'').toLowerCase()==='done'&&!rejectedStatus(issue.fields?.status?.name)&&!rejectedStatus(issue.fields?.resolution?.name));
 if(approval)return 'jira-ba-signoff:'+approval.key;
 throw Error('Jira-only BR has no verified approval. Approve the Epic or complete its BA approval task.');
}
function makeSnapshot({root,register,items,issues,projectKey,previous,verifyMarker}){
 const base=(register.brs||[]).find(b=>b.id===root.id);
 if(inactive.has(base?.status)||register.deletedRequirements?.some(x=>x.id===root.id))throw Error('BR inactive.');
 const byKey=new Map(items.map(x=>[x.key,x])),read=new Map(issues.map(x=>[x.key,x]));
 const allMappings=[...Object.entries(register.synced||{}),...Object.entries(register.roleTaskMappings||{})];
 const mappings=new Map(),members=new Set(root.keys);
 for(const [path,row] of allMappings){
  // An unrelated legacy mapping collision must not invalidate the selected BR.
  if(!row?.key||!members.has(row.key))continue;
  const other=mappings.get(row.key);
  if(other&&other.path!==path)throw Error('Ambiguous Jira mapping '+row.key);
  mappings.set(row.key,{path,row});
 }
 const rows=[];
 const jiraOnly=root.source==='jira-only';
 const approvalEvidence=jiraOnly?verifyJiraOnlyApproval(root,issues):'';
 for(const key of root.keys){
  const item=byKey.get(key),issue=read.get(key),f=issue?.fields||{},old=mappings.get(key);
  if(!item||!issue||!ID.test(String(issue.id||''))||String(issue.id)!==String(item.id)||f.project?.key!==projectKey||
   clean(f.issuetype?.name).toLowerCase()!==clean(item.type).toLowerCase()||String(f.updated||'')!==String(item.updated||'')||
   String(f.parent?.key||'')!==String(item.parentKey||''))throw Error('Jira changed during snapshot read: '+key+'. Refresh again.');
  if(old&&(old.path.split('/')[0]!==root.id||old.row.issueId&&String(old.row.issueId)!==String(issue.id)||
   old.row.marker&&!(f.labels||[]).includes(old.row.marker)&&!(jiraOnly&&key===root.key&&!(f.labels||[]).some(label=>/^atgv-[a-f0-9]{24}$/.test(label)))))throw Error('Conflicting published identity: '+key);
  if(key===root.key){
   if(!isBrRootType(f.issuetype?.name)||!jiraOnly&&!(old?.row?.marker?(f.labels||[]).includes(old.row.marker):verifyMarker(root.id,{...item,labels:f.labels||[]})))throw Error('Unverified published Epic.');
  }else if(!members.has(item.parentKey)||isBrRootType(f.issuetype?.name))throw Error('Unverified Jira hierarchy: '+key);
  if(jiraOnly&&((f.labels||[]).some(label=>typeof label==='string'&&label.startsWith('atgv-br-root-')&&label.slice(13)!==root.key)||item.sourceStoryKey&&!members.has(item.sourceStoryKey)))throw Error('Conflicting Jira BR hierarchy: '+key);
  const role=key===root.key?'':roleFor({...item,labels:f.labels||[]},old);
  const kind=key===root.key?'Epic':/^(feature)$/i.test(old?.row?.kind||item.type)?'Feature':/^(story|user story)$/i.test(old?.row?.kind||item.type)?'Story':(/^(task|subtask|sub-task|sub task)$/i.test(item.type)||roleFromType(item.type)&&!/^business requirements?$/i.test(item.type))?'Task':'Other';
  const taskRole=role&&['Feature','Story','Task'].includes(kind)?role:'';
  const verifiedMarker=(old?.row?.marker&&(f.labels||[]).includes(old.row.marker)?old.row.marker:'')||(key===root.key?(f.labels||[]).find(label=>typeof label==='string'&&/^atgv-[a-f0-9]{24}$/.test(label)&&verifyMarker(root.id,{...item,labels:[label]})):'')||'';
  rows.push({key,id:String(issue.id),parentKey:item.parentKey||'',type:item.type,kind,roleId:taskRole,summary:clean(f.summary),description:plain(f.description),...checks(issue),marker:verifiedMarker,labels:[...(f.labels||[])].filter(x=>typeof x==='string').sort(),updated:String(f.updated||'')});
 }
 const epic=rows.find(x=>x.key===root.key);
 if(!epic||!epic.summary)throw Error('Published Epic has no readable summary.');
 // Stable semantic fingerprint excludes status, assignee and update timestamps.
 const semantic=rows.map(({updated,labels,...row})=>row).sort((a,b)=>a.key.localeCompare(b.key));
 const fingerprint=hash(jiraOnly?{semantic,approvalEvidence}:semantic);
 const previousSame=previous?.fingerprint===fingerprint&&previous.issueId===epic.id;
 const revision=previousSame?previous.revision:Math.max(Number(previous?.revision||0)+1,Number(base?.approvedRevision||0)+1,...rows.map(row=>Date.parse(row.updated)||0),1);
 const map=new Map(rows.map(x=>[x.key,x]));
 const features=new Map(),stories=new Map(),synced={};
 const node=row=>({title:row.summary,description:row.description,...(row.acceptanceCriteria?{acceptanceCriteria:row.acceptanceCriteria}:{}),...(row.definitionOfDone?{definitionOfDone:row.definitionOfDone}:{})});
 const ancestor=(row,kind)=>{let cur=row,seen=new Set();while(cur&&!seen.has(cur.key)){if(cur.kind===kind)return cur;seen.add(cur.key);cur=map.get(cur.parentKey);}return null;};
 function feature(row){
  const actual=ancestor(row,'Feature'),id='F-'+(actual?.id||epic.id);
  if(!features.has(id))features.set(id,{id,...(actual?node(actual):{title:'Published Jira work',description:''}),stories:[]});
  return features.get(id);
 }
 function story(row){
  const actual=ancestor(row,'Story'),f=feature(row),id='S-'+(actual?.id||ancestor(row,'Feature')?.id||epic.id),key=f.id+'/'+id;
  if(!stories.has(key)){const entry={id,...(actual?node(actual):{title:'Published tasks',description:''}),tasks:[]};stories.set(key,entry);f.stories.push(entry);}
  return {f,s:stories.get(key)};
 }
 const mapping=(row,kind)=>({key:row.key,issueId:row.id,kind,issueType:row.type,title:row.summary,...(row.marker?{marker:row.marker}:{}),...(row.parentKey?{parentKey:row.parentKey,parentIssueId:map.get(row.parentKey)?.id}:{}),...(row.roleId?{roleId:row.roleId,roleLabel:'atgv-role-'+row.roleId}:{})});
 synced[root.id]=mapping(epic,'Epic');
 for(const row of rows.filter(x=>x!==epic).sort((a,b)=>a.key.localeCompare(b.key))){
  if(row.kind==='Feature'){const f=feature(row);synced[root.id+'/'+f.id]=mapping(row,'Feature');continue;}
  const {f,s}=story(row),path=root.id+'/'+f.id+'/'+s.id;
  if(row.kind==='Story'){synced[path]=mapping(row,'Story');continue;}
  const id='T-'+row.id;
  s.tasks.push({id,...node(row),...(row.roleId?{roleId:row.roleId}:{})});
  // Unclassified tasks can be read, but must never inherit Developer by default.
  synced[path+'/'+id]=mapping(row,row.roleId?'Task':'Unclassified');
 }
 const evidence=semantic.map(row=>({key:row.key,type:row.type,roleId:row.roleId,summary:row.summary,description:row.description,acceptanceCriteria:row.acceptanceCriteria,definitionOfDone:row.definitionOfDone,parentKey:row.parentKey}));
 const content={title:epic.summary.replace(new RegExp('^'+root.id+'\\s*[:·.\\-–—]?\\s*','i'),'')||epic.summary,objective:epic.description,scope:'',acceptanceCriteria:epic.acceptanceCriteria||'',features:[...features.values()]};
 const verifiedAt=new Date().toISOString();
 return {brId:root.id,epic:root.key,issueId:epic.id,...(jiraOnly?{publicationSource:'jira-only',approvalEvidence}:{}),fingerprint,revision,verifiedAt,publishedAt:previousSame?(previous.publishedAt||previous.verifiedAt):verifiedAt,content,evidence,synced};
}
// A targeted repair must not infer publication from a BR-looking title or
// accept a deleted, hidden, foreign-project or conflicting issue identity.
async function recoverSelectedRoot({register,items,projectKey,verifyMarker,readIssue,previous,shouldContinue,targetEpic,independentRoots}){
 const originalRoots=discoverRoots({items,register,projectKey,verifyMarker,independentRoots,previous});
 const fail=reason=>({register,items,roots:originalRoots,warning:targetEpic+': '+reason});
 if(!/^[A-Z][A-Z0-9_]*-[1-9][0-9]*$/.test(targetEpic)||!targetEpic.startsWith(projectKey+'-'))return fail('selected issue is outside the configured Jira project.');
 if(!shouldContinue())throw Error('Project changed during selected BR recovery.');
 let issue;
 try{issue=await readIssue(targetEpic);}
 catch(error){return fail('direct Jira issue lookup failed; check project access and issue visibility. '+String(error.message||error).slice(0,140));}
 if(!shouldContinue())throw Error('Project changed during selected BR recovery.');
 const f=issue?.fields||{};
 if(issue?.key!==targetEpic||f.project?.key!==projectKey||!ID.test(String(issue?.id||'')))return fail('direct Jira issue identity or project does not match the selection.');
 if(!isBrRootType(f.issuetype?.name)){
  const parent=f.parent?.key;
  const root=originalRoots.find(row=>row.keys.includes(targetEpic)||row.keys.includes(parent));
  return fail('selected issue type "'+clean(f.issuetype?.name||'Unknown')+'" is not a BR root.'+(root?' Select its verified BR '+root.key+'.':parent?' Jira parent: '+parent+'.':''));
 }
 if(!Array.isArray(f.labels)||!clean(f.updated)||!clean(f.summary))return fail('direct Jira issue is missing required publication metadata.');
 const old=items.find(row=>row.key===targetEpic);
 if(old?.id&&String(old.id)!==String(issue.id))return fail('Jira issue ID conflicts with the project inventory.');
 const direct={...old,key:targetEpic,id:String(issue.id),type:clean(f.issuetype.name),summary:clean(f.summary),labels:f.labels.filter(x=>typeof x==='string'),updated:String(f.updated),parentKey:String(f.parent?.key||''),assigneeId:String(f.assignee?.accountId||''),status:clean(f.status?.name),statusCategory:clean(f.status?.statusCategory?.key),resolution:clean(f.resolution?.name)};
 const refreshed=items.filter(row=>row.key!==targetEpic).concat(direct);
 let candidate=register;
 let roots=discoverRoots({items:refreshed,register:candidate,projectKey,verifyMarker,independentRoots,previous});
 if(!roots.some(root=>root.key===targetEpic)){
  // A renamed BR may have lost its display ID and local register mapping.
  // SQLite publication history is usable only with the same immutable Jira
  // issue ID and the exact previously verified marker still present in Jira.
  const prior=previous?.[targetEpic],id=prior?.brId,mapping=prior?.synced?.[id];
  const deleted=(register.deletedRequirements||[]).some(row=>row.id===id||row.epicKey===targetEpic);
  const conflict=(independentRoots||[]).some(row=>row.key===targetEpic||row.id===id)||
   roots.some(row=>row.id===id&&row.key!==targetEpic)||
   Object.entries(register.synced||{}).some(([path,row])=>path===id||row?.key===targetEpic);
  const priorValid=/^BR-[0-9]{1,8}$/.test(id||'')&&prior.epic===targetEpic&&
   String(prior.issueId)===direct.id&&mapping?.key===targetEpic&&String(mapping.issueId)===direct.id&&
   /^atgv-[a-f0-9]{24}$/.test(mapping.marker||'')&&direct.labels.includes(mapping.marker);
  if(priorValid&&!deleted&&!conflict){
   candidate={...register,synced:{...register.synced,[id]:{...mapping}}};
   roots=discoverRoots({items:refreshed,register:candidate,projectKey,verifyMarker,independentRoots,previous});
  }
 }
 if(!roots.some(root=>root.key===targetEpic))return fail('direct Jira issue is visible as '+direct.type+', but no verified publication identity or Jira approval evidence was found. Approve the Epic or complete its BA approval task; conflicting or deleted BRs cannot be recovered.');
 return {register:candidate,items:refreshed,roots,warning:''};
}
async function collect({register,items,projectKey,verifyMarker,readIssue,previous={},shouldContinue=()=>true,maxIssues=350,accountId='',targetEpic='',independentRoots=[],onProgress=async()=>{}}){
 let roots=discoverRoots({items,register,projectKey,verifyMarker,independentRoots,previous});
 const snapshots=[],warnings=[];
 // Search indexing can lag direct Jira reads. On explicit selection, refresh
 // the exact issue and recover only identities backed by a verified marker.
 if(targetEpic&&!roots.some(root=>root.key===targetEpic)){
  const recovered=await recoverSelectedRoot({register,items,projectKey,verifyMarker,readIssue,previous,shouldContinue,targetEpic,independentRoots});
  register=recovered.register;items=recovered.items;roots=recovered.roots;
  if(recovered.warning)warnings.push(recovered.warning);
 }
 const assigned=new Set(accountId?items.filter(item=>item.assigneeId===accountId&&/^(task|subtask|sub-task|sub task|story|user story|feature)$/i.test(item.type)).map(item=>item.key):[]);
 // Recover the current user's assigned BRs before spending the bounded scan on unrelated work.
 roots.sort((a,b)=>Number(b.keys.some(key=>assigned.has(key)))-Number(a.keys.some(key=>assigned.has(key))));
 const counts=new Map();for(const r of roots)counts.set(r.id,(counts.get(r.id)||0)+1);
 let budget=maxIssues;
 for(const root of roots){
  if(targetEpic&&root.key!==targetEpic)continue;
  if(!shouldContinue())throw Error('Project changed during published BR synchronization.');
  if(counts.get(root.id)!==1){warnings.push(root.id+': duplicate published Epic identity.');continue;}
  if(root.keys.length>budget){warnings.push(root.id+': published snapshot scan limit reached; refresh with a smaller scope.');continue;}
  budget-=root.keys.length;
  try{
   const issues=[];
   for(let n=0;n<root.keys.length;n+=5){
    if(!shouldContinue())throw Error('Project changed during snapshot read.');
    await onProgress('Verifying '+root.id+' Jira issues: '+n+'/'+root.keys.length+'…');
    issues.push(...await Promise.all(root.keys.slice(n,n+5).map(readIssue)));
    if(!shouldContinue())throw Error('Project changed during snapshot read.');
    await onProgress('Verifying '+root.id+' Jira issues: '+issues.length+'/'+root.keys.length+'…');
   }
   snapshots.push(makeSnapshot({root,register,items,issues,projectKey,previous:previous[root.key],verifyMarker}));
  }catch(error){warnings.push(root.id+': '+String(error.message||error).slice(0,250));}
 }
 return {snapshots,warnings};
}
function project(register,snapshots){
 const next={...register,brs:[],synced:{},roleTaskMappings:{},baPublishedBRs:{}};
 for(const s of snapshots){
  const source=(register.brs||[]).find(b=>b.id===s.brId)||{};
  if(inactive.has(source.status)||register.deletedRequirements?.some(x=>x.id===s.brId))continue;
  next.brs.push({...source,id:s.brId,title:s.content.title,status:'approved',needsRefresh:false,externalReviewRequired:false,roleReviewRequired:false,dependencyReviewRequired:false,approvedContent:s.content,approvedRevision:s.revision,approvedAt:s.publishedAt||s.verifiedAt,livePublishedSnapshot:true,publicationSource:s.publicationSource||'atgv',jiraApprovalEvidence:s.approvalEvidence||'',publishedJiraEvidence:s.evidence,publishedFingerprint:s.fingerprint});
  Object.assign(next.synced,s.synced);
  next.baPublishedBRs[s.brId]=normalizedContent(s.content);
 }
 return next;
}
module.exports={makeSnapshot,collect,project,checks,roleFor};
