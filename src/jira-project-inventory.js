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
        const data={jql:`project = "${key}" ORDER BY created DESC`,maxResults:Math.min(PAGE_SIZE,maxIssues-scanned),fields:['project','summary','issuetype','status','creator','created','assignee','reporter','priority','duedate','updated','resolution','parent','labels','timeoriginalestimate','timeestimate','timespent','timetracking','issuelinks','description']};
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
module.exports={PAGE_SIZE,MAX_ISSUES,normalizeIssue,repairRoleLabel,scanProject,confirmEmptyProject};
