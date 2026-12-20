'use strict';
// Read-only live Jira preflight for independent BRs. A clean report is NOT
// publication authorization: numeric allocation and the durable write journal
// must still be implemented. Never adopt an issue based only on a marker.
const preview=require('./ba-independent-jira-preview');
const details=require('./jira-preview-details');
const routing=require('./jira-role-routing');
const fields=require('./jira-field-preflight');
const {canSet}=require('./jira-field-values');
const {validProjectKey,jiraIssueTypes,jiraIssueFieldMetadata,resolveJiraIssueType}=require('./remote-actions');
const {baseAtlassian,requestJson}=require('./clients');
const MARKER=/^atgv-[a-f0-9]{24}$/;
const ID=/^\d+$/;
const issueKey=/^[A-Z][A-Z0-9_]{1,20}-[1-9]\d*$/;
const core=['project','issuetype','summary','description','labels'];
async function readMarkers({request,site,auth,projectKey,projectId,markers,check=()=>{}}){
 const key=validProjectKey(projectKey);
 if(!ID.test(String(projectId))||!Array.isArray(markers)||markers.some(m=>!MARKER.test(m)))throw Error('Invalid Jira marker search scope.');
 const unique=[...new Set(markers)],found=new Map(unique.map(m=>[m,[]]));
 for(let offset=0;offset<unique.length;offset+=40){
  const batch=unique.slice(offset,offset+40),wanted=new Set(batch),seenTokens=new Set(),seenKeys=new Set();
  let token='',finished=false;
  for(let page=0;page<100;page++){
   check();
   const data={jql:'project = "'+key+'" AND labels in ('+batch.map(m=>'"'+m+'"').join(',')+')',maxResults:100,fields:['project','summary','issuetype','parent','labels','reporter']};
   if(token)data.nextPageToken=token;
   const result=await request(site+'/rest/api/3/search/jql',{...auth,method:'POST',data});
   check();
   if(!Array.isArray(result?.issues)||result.issues.length>100)throw Error('Invalid Jira marker search response.');
   for(const issue of result.issues){
    const f=issue?.fields,k=String(issue?.key||'');
    if(!issueKey.test(k)||!k.startsWith(key+'-')||String(f?.project?.id)!==String(projectId)||String(f?.project?.key)!==key||!Array.isArray(f.labels)||!ID.test(String(f.issuetype?.id||''))||seenKeys.has(k))throw Error('Unverified or repeated Jira issue in marker search.');
    seenKeys.add(k);
    const matched=[...new Set(f.labels.filter(m=>wanted.has(m)))];
    if(!matched.length)throw Error('Jira search returned an issue outside the requested marker scope.');
    const observed={key:k,summary:String(f.summary||''),typeId:String(f.issuetype.id),typeName:String(f.issuetype.name||''),parentKey:String(f.parent?.key||''),reporterId:String(f.reporter?.accountId||''),markers:f.labels.filter(m=>MARKER.test(m))};
    for(const marker of matched)found.get(marker).push(observed);
   }
   if(result.isLast===true){if(result.nextPageToken)throw Error('Contradictory Jira pagination result.');finished=true;break;}
   if(!result.nextPageToken){
    if(result.isLast===false||result.issues.length===100)throw Error('Incomplete Jira marker search; no absence claim is safe.');
    finished=true;break;
   }
   if(typeof result.nextPageToken!=='string'||seenTokens.has(result.nextPageToken))throw Error('Repeated or invalid Jira pagination token.');
   token=result.nextPageToken;seenTokens.add(token);
  }
  if(!finished)throw Error('Jira marker search exceeded the safe page limit.');
 }
 return found;
}
// An alternate search by reserved BR number can find a root whose marker is
// not visible in the label index. The caller must independently GET and
// verify the original marker; a summary match alone is never write evidence.
async function readReservedRootCandidates({request,site,auth,projectKey,projectId,brId,summary,check=()=>{}}){
 const key=validProjectKey(projectKey);
 if(!ID.test(String(projectId))||!/^BR-\d{3,}$/.test(brId)||typeof summary!=='string'||!summary.startsWith(brId+': '))throw Error('Invalid reserved BR recovery scope.');
 const candidates=[],seen=new Set(),tokens=new Set();
 let token='';
 for(let page=0;page<100;page++){
  check();const data={jql:'project = "'+key+'" AND summary ~ "\\"'+brId+'\\""',maxResults:100,fields:['project','summary','issuetype','parent','labels','reporter']};
  if(token)data.nextPageToken=token;
  const result=await request(site+'/rest/api/3/search/jql',{...auth,method:'POST',data});check();
  if(!Array.isArray(result?.issues)||result.issues.length>100)throw Error('Invalid reserved BR recovery search response.');
  for(const issue of result.issues){
   const f=issue?.fields,k=String(issue?.key||'');
   if(!issueKey.test(k)||!k.startsWith(key+'-')||String(f?.project?.id)!==String(projectId)||f?.project?.key!==key||seen.has(k))throw Error('Invalid reserved BR search identity.');
   seen.add(k);
   if(String(f.summary||'')===summary)candidates.push({key:k});
  }
  if(result.isLast===true){if(result.nextPageToken)throw Error('Contradictory Jira recovery pagination.');return candidates;}
  if(!result.nextPageToken){if(result.isLast===false||result.issues.length===100)throw Error('Incomplete reserved BR recovery search.');return candidates;}
  if(typeof result.nextPageToken!=='string'||tokens.has(result.nextPageToken))throw Error('Invalid Jira recovery pagination token.');
  token=result.nextPageToken;tokens.add(token);
 }
 throw Error('Reserved BR recovery search exceeded safe page limit.');
}
// A project/type inventory is independent of the label and summary search
// indices. Read every page; never treat a truncated response as absence.
async function scanLegacyRoot({request,site,auth,projectKey,projectId,brId,entry,check=()=>{}}){
 const key=validProjectKey(projectKey);
 if(!ID.test(String(projectId))||!/^BR-\d{3,}$/.test(brId)||entry.parent!==null||!ID.test(entry.issueTypeId)||!MARKER.test(entry.marker))throw Error('Invalid legacy BR recovery scope.');
 const candidates=[],seen=new Set(),tokens=new Set();
 const numberPattern=new RegExp('(?:^|[^A-Za-z0-9])'+brId+'(?![0-9])','i');
 let token='';
 for(let page=0;page<200;page++){
  check();const data={jql:'project = "'+key+'" AND issuetype = '+entry.issueTypeId,maxResults:100,fields:['project','summary','issuetype','parent','labels','reporter']};
  if(token)data.nextPageToken=token;
  const result=await request(site+'/rest/api/3/search/jql',{...auth,method:'POST',data});check();
  if(!Array.isArray(result?.issues)||result.issues.length>100)throw Error('Invalid legacy recovery inventory.');
  for(const issue of result.issues){
   const f=issue?.fields,k=String(issue?.key||'');
   if(!issueKey.test(k)||!k.startsWith(key+'-')||String(f?.project?.id)!==String(projectId)||f?.project?.key!==key||String(f?.issuetype?.id)!==entry.issueTypeId||!Array.isArray(f.labels)||seen.has(k))throw Error('Unverified legacy recovery inventory row.');
   seen.add(k);
   if(f.labels.includes(entry.marker)||numberPattern.test(String(f.summary||'')))candidates.push({key:k,markerMatch:f.labels.includes(entry.marker)});
  }
  if(result.isLast===true){if(result.nextPageToken)throw Error('Contradictory legacy recovery pagination.');return candidates;}
  if(!result.nextPageToken){if(result.isLast===false||result.issues.length===100)throw Error('Incomplete legacy recovery inventory.');return candidates;}
  if(typeof result.nextPageToken!=='string'||tokens.has(result.nextPageToken))throw Error('Repeated legacy recovery pagination token.');
  token=result.nextPageToken;tokens.add(token);
 }
 throw Error('Legacy recovery inventory exceeds the page limit.');
}
// Parent/type inventory bypasses the label index for unresolved descendants.
// A matching summary is only a candidate: confirmation still requires a direct GET.
async function scanLegacyChild({request,site,auth,projectKey,projectId,parentKey,summary,entry,check=()=>{}}){
 const key=validProjectKey(projectKey);
 if(!ID.test(String(projectId))||!entry.parent||!ID.test(entry.issueTypeId)||!MARKER.test(entry.marker)||!issueKey.test(parentKey)||!parentKey.startsWith(key+'-')||typeof summary!=='string'||!summary)throw Error('Invalid child recovery scope.');
 const candidates=[],seen=new Set(),tokens=new Set();
 let token='';
 for(let page=0;page<200;page++){
  check();const data={jql:'project = "'+key+'" AND parent = "'+parentKey+'" AND issuetype = '+entry.issueTypeId,maxResults:100,fields:['project','summary','issuetype','parent','labels','reporter']};
  if(token)data.nextPageToken=token;
  const result=await request(site+'/rest/api/3/search/jql',{...auth,method:'POST',data});check();
  if(!Array.isArray(result?.issues)||result.issues.length>100)throw Error('Invalid child recovery inventory.');
  for(const issue of result.issues){
   const f=issue?.fields,k=String(issue?.key||'');
   if(!issueKey.test(k)||!k.startsWith(key+'-')||String(f?.project?.id)!==String(projectId)||f?.project?.key!==key||String(f?.issuetype?.id)!==entry.issueTypeId||f?.parent?.key!==parentKey||!Array.isArray(f.labels)||seen.has(k))throw Error('Unverified child recovery inventory row.');
   seen.add(k);
   const markerMatch=f.labels.includes(entry.marker);
   if(markerMatch||String(f.summary||'')===summary)candidates.push({key:k,markerMatch});
  }
  if(result.isLast===true){if(result.nextPageToken)throw Error('Contradictory child recovery pagination.');return candidates;}
  if(!result.nextPageToken){if(result.isLast===false||result.issues.length===100)throw Error('Incomplete child recovery inventory.');return candidates;}
  if(typeof result.nextPageToken!=='string'||tokens.has(result.nextPageToken))throw Error('Repeated child recovery pagination token.');
  token=result.nextPageToken;tokens.add(token);
 }
 throw Error('Child recovery inventory exceeds the page limit.');
}
async function inspect({state,config,token,projectId,expectedActor,jiraAssigned=false,check=()=>{},request=requestJson,loadTypes=jiraIssueTypes,loadMetadata=jiraIssueFieldMetadata,onProgress=()=>{}}){
 const plan=preview.prepare(state);
 if(!plan.assessment.eligible||state.jiraPlan?.binding!==plan.binding||state.jiraPlanApproval?.binding!==plan.binding||state.jiraPlanApproval.actor!==expectedActor||state.ownerId!==expectedActor)throw Error('An approved current logical Jira plan owned by the signed-in BA is required.');
 const key=validProjectKey(config.get('jira.projectKey')),site=baseAtlassian(config),auth={token,basicEmail:String(config.get('jira.email')||'').trim()};
 if(!ID.test(String(projectId)))throw Error('Verified Jira project ID required.');
 const guard=()=>check();
 guard();
 const [me,project,permissions]=await Promise.all([
  request(site+'/rest/api/3/myself',auth),
  request(site+'/rest/api/3/project/'+encodeURIComponent(key),auth),
  request(site+'/rest/api/3/mypermissions?projectKey='+encodeURIComponent(key)+'&permissions=BROWSE_PROJECTS%2CCREATE_ISSUES',auth)
 ]);
 guard();
 if(me?.accountId!==expectedActor||String(project?.id)!==String(projectId)||String(project?.key)!==key)throw Error('Jira account or project changed during preflight.');
 const errors=[],warnings=[],rows=[],types=await loadTypes(config,token);
 for(const permission of ['BROWSE_PROJECTS','CREATE_ISSUES'])if(permissions?.permissions?.[permission]?.havePermission!==true)errors.push({path:state.id,problem:'Jira '+permission+' permission is not verified.'});
 if(!Array.isArray(types)||!types.length)throw Error('No creatable Jira issue types verified.');
 const matches=await readMarkers({request,site,auth,projectKey:key,projectId,markers:plan.items.map(i=>i.marker),check:guard});
 const cache=new Map(),byPath=new Map(),roots=state.requirements;
 for(let i=0;i<plan.items.length;i++){
  guard();const item=plan.items[i];await onProgress(i+1,plan.items.length);guard();
  const row={path:item.path,kind:item.kind,summary:item.title,marker:item.marker,parent:item.parent,issueType:'',issueTypeId:'',existing:matches.get(item.marker)||[],fields:[],blocking:[]};
  try{
   const name=details.issueType(item,types);
   if(!name)throw Error('Required Jira issue type is unavailable for '+item.kind+'.');
   const type=resolveJiraIssueType(types,name);
   if(!ID.test(String(type.id)))throw Error('Invalid Jira issue type identity.');
   row.issueType=type.name;row.issueTypeId=String(type.id);
   const parent=item.parent?byPath.get(item.parent):null;
   if(item.parent&&!parent?.issueTypeId)row.blocking.push('Parent issue type has not been verified.');
   if(type.subtask&&(!parent||parent.subtask||parent.kind==='Epic'))row.blocking.push('Subtask requires a verified standard-level parent.');
   row.subtask=!!type.subtask;
   if(!cache.has(row.issueTypeId))cache.set(row.issueTypeId,await loadMetadata(config,token,{issueTypeId:row.issueTypeId}));
   guard();
   const metadata=cache.get(row.issueTypeId);
   if(!Array.isArray(metadata))throw Error('Invalid Jira create field metadata.');
   for(const id of [...core,...(item.parent?['parent']:[])]){
    if(!metadata.some(f=>f.id===id&&canSet(f)))row.blocking.push('Core Jira field '+id+' is not writable on the create screen.');
   }
   const root=roots.find(r=>item.path===r.id||item.path.startsWith(r.id+'/'));
   if(!root)throw Error('Missing BR source for this work item.');
   const fp=fields.planFields(item,metadata,{approvedBR:root,discoveryAnswers:state.answers,jiraAssigned,automaticGeneralization:state.automaticGeneralization===true});
   row.fields=fp.fields.map(f=>({id:f.id,name:f.name,required:f.required,status:f.status,display:f.display}));
   row.schema=fp.schema;row.blocking.push(...fp.blocking);
   // Existing helper derives the BR reference from the first path segment,
   // which is a cycle UUID here. Never present that as a published numeric ID.
   for(const f of metadata)if(!jiraAssigned&&f.required&&/^(business requirement id|br id|br reference)$/i.test(String(f.name||'').trim()))row.blocking.push(f.name+' requires a verified published BR identifier.');
   if(['Task','Role'].includes(item.kind)&&(!routing.normalizeRole(item.roleId)||routing.roleLabel(item.roleId)!==item.roleLabel))row.blocking.push('Responsible SDLC role is not verified.');
   if(row.existing.length>1)row.blocking.push('Multiple Jira issues have the same traceability marker.');
   else if(row.existing.length===1){
    const existing=row.existing[0];
    if(existing.typeId!==row.issueTypeId)row.blocking.push('Existing marker matches a different issue type.');
    if(existing.markers.length!==1)row.blocking.push('Existing issue contains multiple ATGV identity markers.');
    if(existing.parentKey!==(parent?.existing.length===1?parent.existing[0].key:'')||item.parent&&parent?.existing.length!==1)row.blocking.push('Existing issue parent cannot be verified against the planned hierarchy.');
    if(existing.reporterId!==expectedActor)row.blocking.push('Existing Jira reporter does not match the verified BR owner.');
    row.blocking.push('Existing Jira marker candidate requires explicit reconciliation; it is not adopted automatically.');
   }
  }catch(error){guard();row.blocking.push(String(error.message||error).slice(0,350));}
  for(const problem of row.blocking)errors.push({path:row.path,problem});
  byPath.set(row.path,row);rows.push(row);
 }
 warnings.push({path:state.id,problem:jiraAssigned?'Jira assigns issue keys at creation. Empty search results alone never permit retrying an uncertain create.':'Jira search visibility is not sufficient proof of a shared BR reservation or a failed create.'});
 guard();
 return {binding:plan.binding,projectId:String(projectId),projectKey:key,actor:expectedActor,checkedAt:new Date().toISOString(),errors,warnings,rows,checksPassed:errors.length===0,publicationEnabled:false};
}
function markdown(report){
 const out=['# Live Jira preflight — read-only','','Project: '+report.projectKey,'','Logical plan SHA-256: '+report.binding,'','Checked: '+report.checkedAt,'','Checks: '+(report.checksPassed?'No blockers detected by these checks':'Blocked'),'','**Publication remains disabled. No Jira issues were created or modified.**','','## Blockers','',...report.errors.map(x=>'- '+x.path+' — '+x.problem),'','## Warnings','',...report.warnings.map(x=>'- '+x.path+' — '+x.problem),'','## Work items',''];
 for(const row of report.rows){
  out.push('### '+row.kind+' · '+row.summary,'','Path: '+row.path,'','Jira type: '+(row.issueType||'Unavailable'),'','Existing marker candidates: '+(row.existing.map(i=>i.key).join(', ')||'None visible in search'),'');
  for(const f of row.fields.filter(f=>f.required))out.push('- Required field: '+f.name+' — '+f.status);
  out.push('');
 }
 return out.join('\n');
}
module.exports={inspect,readMarkers,readReservedRootCandidates,scanLegacyRoot,scanLegacyChild,markdown};
