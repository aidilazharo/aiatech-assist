'use strict';
const core=require('./ba-new-requirement');
const {textFromAdf}=require('./utils');
function jiraAdapter({site,auth,request,check=()=>{}}){
 site=new URL(site).origin;
 const call=async(route,options={})=>{check();if(!auth?.token)throw Error('Connect Jira before importing or publishing.');const result=await request(site+route,{...auth,...options});check();return result;};
 const keyOf=(value,allowKey=false)=>core.epicKey(value,site,{allowKey});
 const readEpic=async key=>{
  const issue=await call('/rest/api/3/issue/'+encodeURIComponent(key)+'?fields=summary,description,issuetype');
  core.confirmEpic(issue,key);return issue;
 };
 const row=(issue,parent=null)=>{const f=issue.fields||{};return {id:issue.key,reference:issue.key,sourceType:'jira',status:'ready',parent,summary:String(f.summary||''),type:String(f.issuetype?.name||''),text:[String(f.summary||''),typeof f.description==='string'?f.description:textFromAdf(f.description)||''].filter(Boolean).join('\n\n')};};
 async function importEpic(value){
  const key=keyOf(value),epic=await readEpic(key),items=[row(epic)],seen=new Set([key]),tokens=new Set();let nextPageToken;
  try{
   for(let page=0;page<100;page++){
    const data={jql:'parent = '+key+' ORDER BY key ASC',fields:['summary','description','issuetype','parent'],maxResults:100,...(nextPageToken?{nextPageToken}:{})};
    const result=await call('/rest/api/3/search/jql',{method:'POST',data});
    if(!Array.isArray(result?.issues))throw Error('Invalid Jira search response.');
    for(const issue of result.issues){
     if(!/^[A-Z][A-Z0-9_]{0,20}-[1-9][0-9]{0,11}$/.test(issue.key||'')||seen.has(issue.key))continue;
     if(issue.fields?.parent?.key!==key)continue;
     if(issue.fields?.issuetype?.subtask||String(issue.fields?.issuetype?.name||'').toLowerCase()==='epic')continue;
     seen.add(issue.key);items.push(row(issue,key));
    }
    if(result.isLast===true)return {items,incomplete:false};
    if(!result.nextPageToken||tokens.has(result.nextPageToken))throw Error('Jira pagination did not confirm completion.');
    nextPageToken=result.nextPageToken;tokens.add(nextPageToken);
   }
   throw Error('Jira import page limit reached.');
  }catch(error){return {items,incomplete:true,error:String(error.message||error)};}
 }
 async function validateDestination(value){
  const key=keyOf(value,true),epic=core.confirmEpic(await readEpic(key),key);
  const response=await call('/rest/api/3/mypermissions?issueKey='+encodeURIComponent(key)+'&permissions=CREATE_ATTACHMENTS');
  return {...epic,canAttach:response?.permissions?.CREATE_ATTACHMENTS?.havePermission===true,link:site+'/browse/'+key};
 }
 async function upload(key,name,bytes){
  key=keyOf(key,true);
  const form=new FormData();form.append('file',new Blob([bytes]),name);
  let result;
  try{result=await call('/rest/api/3/issue/'+encodeURIComponent(key)+'/attachments',{method:'POST',form,headers:{'X-Atlassian-Token':'nocheck'},timeoutMs:120000});}
  catch(error){if([400,401,403,404,413,415].includes(error.status))error.definitelyNotUploaded=true;throw error;}
  if(!Array.isArray(result)||result.length!==1||String(result[0]?.filename)!==name||Number(result[0]?.size)!==bytes.length||!result[0]?.id)throw Error('Jira did not confirm the exact uploaded attachment.');
  return {id:String(result[0].id)};
 }
 // Reconcile an ambiguous write only by exact attachment content, not filename alone.
 async function reconcile(key,file){
  key=keyOf(key,true);await validateDestination(key);
  const issue=await call('/rest/api/3/issue/'+encodeURIComponent(key)+'?fields=attachment');
  if(issue?.key!==key||!Array.isArray(issue.fields?.attachment))throw Error('Attachment inventory unavailable.');
  const matches=issue.fields.attachment.filter(a=>a.filename===file.name&&Number(a.size)===file.bytes.length&&/^\d+$/.test(String(a.id||'')));
  if(matches.length!==1)return null;
  const attachment=matches[0],bytes=await call('/rest/api/3/attachment/content/'+encodeURIComponent(attachment.id)+'?redirect=false',{binaryLimit:file.bytes.length,headers:{Accept:'application/octet-stream'},timeoutMs:120000});
  const expected=require('node:crypto').createHash('sha256').update(file.bytes).digest('hex');
  if(!Buffer.isBuffer(bytes)||bytes.length!==file.bytes.length||require('node:crypto').createHash('sha256').update(bytes).digest('hex')!==expected)return null;
  return {id:String(attachment.id)};
 }
 return {importEpic,validateDestination,upload,reconcile};
}
module.exports={jiraAdapter};
