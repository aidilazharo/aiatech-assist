'use strict';
const {requestJson,baseAtlassian} = require('./clients');
const {validProjectKey} = require('./remote-actions');
const {textFromAdf}=require('./utils');
const {resolveIssueRole}=require('../media/ba-jira-epics');
const PAGE_SIZE = 100;
const MAX_ROLE_REPAIRS=100;
// Add a single missing label with Jira's atomic label operation. Never replace
// existing labels or touch assignees, and re-read the current issue before writing.
async function repairRoleLabel({item,key,site,auth,request}){
 const inferred=resolveIssueRole(item);
 if(inferred.status!=='inferred')return item;
 const url=site+'/rest/api/3/issue/'+encodeURIComponent(item.key);
 const fields='project,issuetype,labels,updated';
 const live=await request(url+'?fields='+fields,auth);
 if(live?.key!==item.key||live.fields?.project?.key!==key)return item;
 const role=resolveIssueRole({type:live.fields.issuetype?.name,labels:live.fields.labels});
 if(role.status==='inferred'&&role.id===inferred.id&&Array.isArray(live.fields.labels)){
  await request(url,{...auth,method:'PUT',data:{update:{labels:[{add:'atgv-role-'+role.id}]}}});
 }
 // Read back Jira's real metadata; do not invent labels on unsuccessful writes.
 const checked=await request(url+'?fields='+fields,auth);
 if(checked?.key!==item.key||checked.fields?.project?.key!==key||!Array.isArray(checked.fields.labels))return item;
 return {...item,type:clean(checked.fields.issuetype?.name||item.type,80),labels:checked.fields.labels.filter(x=>typeof x==='string'),updated:clean(checked.fields.updated||item.updated,50)};
}
const MAX_ISSUES = 20000;
const ISSUE_FIELDS=['project','summary','issuetype','status','creator','created','assignee','reporter','priority','duedate','updated','resolution','parent','labels','timeoriginalestimate','timeestimate','timespent','timetracking','issuelinks','description'];
function clean(value,limit=500){return String(value??'').slice(0,limit);}
function normalizeIssue(issue,projectKey){
    const f=issue?.fields||{};
    const key=String(issue?.key||'');
    if (!new RegExp('^'+projectKey.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'-\\d+$','i').test(key) || f.project?.key && String(f.project.key).toUpperCase()!==projectKey) return null;
    const user=f.creator||{};
    const assignee=f.assignee||{};
    const reporter=f.reporter||{};
    return {id:clean(issue.id,30),key,summary:clean(f.summary,350),type:clean(f.issuetype?.name||'Unknown',80),status:clean(f.status?.name||'Unknown',80),creator:clean(user.displayName||user.name||user.accountId||'Unavailable',160),creatorId:clean(user.accountId,200),created:clean(f.created,50),
      assignee:clean(assignee.displayName||assignee.accountId||'',160),assigneeId:clean(assignee.accountId,200),
      reporter:clean(reporter.displayName||reporter.accountId||'',160),reporterId:clean(reporter.accountId,200),
      priority:clean(f.priority?.name||'',80),dueDate:clean(f.duedate,30),updated:clean(f.updated,50),
      resolution:clean(f.resolution?.name||'',80),statusCategory:clean(f.status?.statusCategory?.key||'',30),
      blocked:(Array.isArray(f.issuelinks)&&f.issuelinks.some(link=>/blocks|is blocked by/i.test(String(link.type?.name||''))&&!!link.inwardIssue)),
      parentKey:clean(f.parent?.key,80),parentId:clean(f.parent?.id,30),sourceStoryKey:clean((textFromAdf(f.description||'').match(/^Jira parent Story:\s*([A-Z][A-Z0-9]{1,19}-[1-9][0-9]*)\s*$/m)||[])[1],80),labels:(Array.isArray(f.labels)?f.labels:[]).filter(x=>typeof x==='string'),
      originalEstimateSeconds:Number(f.timeoriginalestimate||f.timetracking?.originalEstimateSeconds)||0,
      remainingEstimateSeconds:Number(f.timeestimate||f.timetracking?.remainingEstimateSeconds)||0,
      timeSpentSeconds:Number(f.timespent)||0,
      dependsOn:(Array.isArray(f.issuelinks)?f.issuelinks:[]).filter(link=>/is blocked by/i.test(String(link.type?.inward||''))&&link.inwardIssue).map(link=>clean(link.inwardIssue.key,80))};
}
// Enhanced JQL search; exact-type role metadata repair is permission-gated and bounded.
async function scanProject({config,token,projectKey,onPage,request=requestJson,shouldContinue=()=>true,maxIssues=MAX_ISSUES,repairRoleLabels=true}){
    const key=validProjectKey(projectKey);
    if (!token) throw Error('Connect Jira in Extension Settings before searching project items.');
    const endpoint=baseAtlassian(config)+'/rest/api/3/search/jql';
    const seen=new Set();let nextPageToken='',scanned=0,page=0,repairCount=0,repairAllowed=null;
    const site=baseAtlassian(config),auth={token,basicEmail:config.get('jira.email')};
    while (scanned<maxIssues) {
        if (!shouldContinue()) return {count:scanned,cancelled:true,truncated:false};
        const data={jql:`project = "${key}" ORDER BY created DESC`,maxResults:Math.min(PAGE_SIZE,maxIssues-scanned),fields:ISSUE_FIELDS};
        if(nextPageToken)data.nextPageToken=nextPageToken;
        const response=await request(endpoint,{token,basicEmail:config.get('jira.email'),method:'POST',data});
        if (!Array.isArray(response?.issues))throw Error('Jira returned an invalid search result.');
        const issues=response.issues.map(issue=>normalizeIssue(issue,key)).filter(Boolean);
        for(let i=0;i<issues.length&&repairRoleLabels&&repairCount<MAX_ROLE_REPAIRS&&shouldContinue();i++){
            if(resolveIssueRole(issues[i]).status!=='inferred')continue;
            if(repairAllowed===null){
                try{
                    const permissions=await request(site+'/rest/api/3/mypermissions?projectKey='+encodeURIComponent(key)+'&permissions=EDIT_ISSUES',auth);
                    repairAllowed=permissions?.permissions?.EDIT_ISSUES?.havePermission===true;
                }catch{repairAllowed=false;}
            }
            if(!repairAllowed)break;
            repairCount++;
            try{issues[i]=await repairRoleLabel({item:issues[i],key,site,auth,request});}
            catch{/* A failed repair must not block inventory or falsely claim a label exists. */}
        }
        scanned+=issues.length;
        page++;
        if(typeof onPage==='function')await onPage({issues,projectKey:key,scanned,page});
        if (response.isLast===true || !response.nextPageToken || !response.issues.length) return {count:scanned,truncated:false};
        if(seen.has(response.nextPageToken))throw Error('Jira returned a repeated pagination token. Search stopped to prevent a loop.');
        seen.add(response.nextPageToken);
        nextPageToken=response.nextPageToken;
        if(page>1000)throw Error('Jira search exceeded the safe pagination limit.');
    }
    return {count:scanned,truncated:true};
}
// An explicit terminal, empty search can replace a stale display even when
// shared BR visibility cannot be resolved. Never use this to authorize writes.
async function confirmEmptyProject({config,token,projectKey,accountId,request=requestJson,shouldContinue=()=>true}){
 const key=validProjectKey(projectKey),site=baseAtlassian(config);
 if(!token||!accountId||!shouldContinue())return false;
 const auth={token,basicEmail:String(config.get('jira.email')||'').trim()};
 const [project,permissions]=await Promise.all([
  request(site+'/rest/api/3/project/'+encodeURIComponent(key),auth),
  request(site+'/rest/api/3/mypermissions?projectKey='+encodeURIComponent(key)+'&permissions=BROWSE_PROJECTS',auth)
 ]);
 if(!shouldContinue()||project?.key!==key||!/^\d+$/.test(String(project.id||''))||
  permissions?.permissions?.BROWSE_PROJECTS?.havePermission!==true)return false;
 const result=await request(site+'/rest/api/3/search/jql',{...auth,method:'POST',
  data:{jql:`project = "${key}"`,maxResults:1,fields:['project']}});
 return shouldContinue()&&Array.isArray(result?.issues)&&result.issues.length===0&&
  result.isLast===true&&!result.nextPageToken;
}
// Read-only fallback for the verified BA's own Jira-first publications. Never
// substitute a partial inventory for shared visibility or use it for execution.
// Direct issue reads avoid search-index delays immediately after publication.
async function readOwnedPublished({root,config,token,projectKey,accountId,request=requestJson,shouldContinue=()=>true,assertBinding=async()=>{}}){
 const key=validProjectKey(projectKey),site=baseAtlassian(config),actor=String(accountId||'');
 if(!token||!actor||!shouldContinue())return null;
 const auth={token,basicEmail:String(config.get('jira.email')||'').trim()};
 async function guard(){if(!shouldContinue())throw Error('Jira inventory request changed.');await assertBinding();if(!shouldContinue())throw Error('Jira inventory request changed.');}
 async function verifyAccount(){await guard();const me=await request(site+'/rest/api/3/myself',auth);await guard();if(me?.accountId!==actor)throw Error('Jira inventory account changed.');}
 await verifyAccount();
 const [project,permissions]=await Promise.all([
  request(site+'/rest/api/3/project/'+encodeURIComponent(key),auth),
  request(site+'/rest/api/3/mypermissions?projectKey='+encodeURIComponent(key)+'&permissions=BROWSE_PROJECTS',auth)
 ]);
 await guard();
 const projectId=String(project?.id||'');
 if(project?.key!==key||!/^[1-9]\d*$/.test(projectId)||permissions?.permissions?.BROWSE_PROJECTS?.havePermission!==true)throw Error('Verified Jira project and Browse Projects permission required.');
 const local=require('./ba-local-cycle-store'),journalModule=require('./ba-independent-write-journal');
 const store=local.create({root,site,jiraProjectId:projectId,actor,identity:async()=>{await guard();return {me:actor,scope:'jira'};}});
 const {rows,errors}=await store.list({viewOnly:true,recoveryOverview:true});
 const candidates=[],counts=new Map(),markerCounts=new Map();
 for(const row of rows){
  const s=row.state,j=s.publicationJournal;
  if(!local.localPageId(row.pageId)||row.identityRecovery||row.decisionRecovery||s.identityMismatchArchive||s.archivedAt||s.publishedDeletion||s.transfer||
    s.ownerId!==actor||s.createdBy!==actor||j?.schema!==2||j.actor!==actor||j.projectId!==projectId||j.projectKey!==key||
    !j.items.length||!j.items.every(item=>item.status==='confirmed'))continue;
  journalModule.validate(s.publicationIntent,j);
  const byPath=new Map(j.items.map(item=>[item.path,item]));
  for(const item of j.items){
   counts.set(item.key,(counts.get(item.key)||0)+1);
   markerCounts.set(item.marker,(markerCounts.get(item.marker)||0)+1);
   candidates.push({item,parentKey:item.parent===null?'':byPath.get(item.parent).key,source:item.parent===null?s.source:null});
  }
 }
 if(!candidates.length)return null;
 const items=[],sourceDocuments={};let unavailable=0,notFound=0;
 const eligible=candidates.filter(({item})=>counts.get(item.key)===1&&markerCounts.get(item.marker)===1).slice(0,MAX_ISSUES);
 unavailable+=candidates.length-eligible.length;
 // Bound concurrency and stop on authorization changes or rate limits.
 for(let offset=0;offset<eligible.length;offset+=6){
  await guard();
  const batch=await Promise.all(eligible.slice(offset,offset+6).map(async ({item,parentKey,source})=>{
   try{
    const issue=await request(site+'/rest/api/3/issue/'+encodeURIComponent(item.key)+'?fields='+ISSUE_FIELDS.join(','),auth);
    const f=issue?.fields,markers=Array.isArray(f?.labels)?f.labels.filter(x=>/^atgv-[a-f0-9]{24}$/.test(x)):[];
    if(issue?.key!==item.key||String(f?.project?.id)!==projectId||f?.project?.key!==key||String(f?.issuetype?.id)!==item.issueTypeId||
      f?.reporter?.accountId!==actor||String(f?.parent?.key||'')!==parentKey||markers.length!==1||markers[0]!==item.marker){unavailable++;return null;}
    const normalized=normalizeIssue(issue,key);if(!normalized){unavailable++;return null;}
    if(source?.name)sourceDocuments[item.key]={name:source.name,digests:source.checksum?[source.checksum]:[],uploaders:[],uploaderUnknown:true};
    return {...normalized,verifiedOwnedPublication:true};
   }catch(error){if(error?.status===401||error?.status===429)throw error;if(error?.status===404)notFound++;else unavailable++;return null;}
  }));
  items.push(...batch.filter(Boolean));
 }
 await verifyAccount();
 return {items,sourceDocuments,notFound,unavailable:unavailable+errors.length,expected:candidates.length};
}
module.exports={PAGE_SIZE,MAX_ISSUES,normalizeIssue,repairRoleLabel,scanProject,confirmEmptyProject,readOwnedPublished};
