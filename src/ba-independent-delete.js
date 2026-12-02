'use strict';
// Delete only the selected document's publication, never by reusable BR number.
const fs=require('node:fs/promises');
const path=require('node:path');
const crypto=require('node:crypto');
const {validIssueKey}=require('./remote-actions');
const {childrenOfJira}=require('./remote-br-deletion');
const {readOrAbsent,isIssue404}=require('./jira-deletion-404');
const {getIdentity,readIssue}=require('./jira-owner-br-deletion');
const {requestJson}=require('./clients');
const {readMarkers}=require('./ba-independent-jira-preflight');
const digest=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
async function deleteDocument({registry,projectId,pageId,documentId,journal,actor,config,token,guard=async()=>{},onProgress=async()=>{},request=requestJson,identity=getIdentity,read=readIssue,children=childrenOfJira,findMarkers=readMarkers}){
 const who=await identity(config,token,request);
 if(who.accountId!==actor||who.project!==journal.projectKey)throw Error('Selected Jira project or signed-in account changed.');
 const auth={token,basicEmail:String(config.get('jira.email')||'').trim()};
 const live=await request(who.site+'/rest/api/3/project/'+encodeURIComponent(who.project),auth);
 if(String(live.id)!==String(journal.projectId))throw Error('Selected Jira project changed.');
 const id=digest([projectId,String(pageId),documentId,who.site,who.project,actor,journal.fingerprint]);
 const folder=path.join(path.dirname(registry.fileFor(projectId)),'artifacts','br-deletion');
 await fs.mkdir(folder,{recursive:true});
 const file=path.join(folder,id+'.json');
 const raw=await fs.readFile(file,'utf8').catch(e=>e.code==='ENOENT'?null:Promise.reject(e));
 const job=raw?JSON.parse(raw):{id,keys:[],done:{},errors:{},parents:{}};
 job.parents=job.parents||{};
 if(job.id!==id||!Array.isArray(job.keys)||!job.done||!job.errors)throw Error('Invalid document deletion checkpoint.');
 const scoped=key=>{const k=validIssueKey(key);if(!k.startsWith(who.project+'-'))throw Error('Jira issue '+k+' is outside the selected project.');return k;};
 const known=new Set(job.keys.map(scoped));
 const add=(key,parent='')=>{const k=scoped(key);known.add(k);if(parent)job.parents[k]=parent;};
 for(const item of journal.items||[]){if(item.key)add(item.key);else if(item.observedKey)add(item.observedKey);}
 // Recover responses lost before a Jira key was saved, without asking the BA.
 const unresolved=(journal.items||[]).filter(item=>!item.key&&!item.observedKey&&['in-flight','uncertain'].includes(item.status));
 let recoveryError='';
 if(unresolved.length){
  try{
   if(unresolved.some(item=>!item.marker))throw Error('An interrupted publication has no recovery marker.');
   const found=await findMarkers({request,site:who.site,auth,projectKey:who.project,projectId:String(live.id),markers:unresolved.map(item=>item.marker)});
   for(const rows of found.values())for(const item of rows)add(item.key);
  }catch(error){recoveryError=String(error.message||error);}
 }
 const save=async()=>{job.keys=[...known];const tmp=file+'.'+crypto.randomBytes(8).toString('hex')+'.tmp';try{await fs.writeFile(tmp,JSON.stringify(job,null,2)+'\n',{flag:'wx',mode:0o600});await fs.rename(tmp,file);}finally{await fs.rm(tmp,{force:true});}};
 await save();
 const visited=new Set(),active=new Set();
 const progress=key=>onProgress({key,done:Object.keys(job.done).length,total:known.size,failed:Object.keys(job.errors).length});
 async function remove(key,expectedParent=''){
  await guard();
  if(job.done[key])return true;
  if(active.has(key))return false;
  if(visited.has(key))return !job.errors[key]&&!!job.done[key];
  visited.add(key);active.add(key);
  try{
   const issue=await readOrAbsent(()=>read(config,token,key,request),key);
   if(!issue){job.done[key]='404';delete job.errors[key];await save();await progress(key);return true;}
   if(issue.key!==key||issue.fields?.project?.key!==who.project)throw Error('Jira returned an issue outside the selected project.');
   if(expectedParent&&issue.fields?.parent?.key!==expectedParent)throw Error('Jira child moved outside the selected parent; not deleted.');
   const kids=await children(config,token,key,request);
   const eligible=[];
   for(const child of kids){
    const k=scoped(child);
    add(k,key);eligible.push(k);
   }
   await save();
   let all=true;
   for(const child of eligible)if(!await remove(child,key))all=false;
   if(!all)throw Error('One or more child items could not be deleted; retry remaining items.');
   await guard();
   try{await request(who.site+'/rest/api/3/issue/'+encodeURIComponent(key)+'?deleteSubtasks=false',{...auth,method:'DELETE'});}
   catch(error){if(!isIssue404(error,key))throw error;}
   job.done[key]='deleted';delete job.errors[key];await save();await progress(key);return true;
  }catch(error){job.errors[key]=String(error.message||error).slice(0,500);await save();await progress(key);return false;}
  finally{active.delete(key);}
 }
 for(const key of known)await remove(key,job.parents[key]||'');
 await guard();
 const errors=Object.entries(job.errors);
 return {id,keys:[...known],done:Object.keys(job.done).length,errors,recoveryError,verifiedUnavailable:!recoveryError&&!errors.length&&[...known].every(key=>job.done[key])};
}
module.exports={deleteDocument};
