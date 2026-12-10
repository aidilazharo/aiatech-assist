'use strict';
// SA-only recovery. Remove failed folders from active paths by moving them to
// private project recovery storage; never permanently destroy local work.
const fs=require('node:fs/promises');
const path=require('node:path');
const crypto=require('node:crypto');
const {checkPath}=require('./ux-ticket-designs');
const artifacts=require('./project-artifacts');
const stat=p=>fs.lstat(p).catch(e=>e.code==='ENOENT'?null:Promise.reject(e));
// Custom-stack mock commits are deliberately local-only; recovery must not
// fetch or push their generated refs, even when the source origin is valid.
function localCustomFixBranch(branch){return /^fix\/atgv-custom-stack-[a-f0-9]{10}$/.test(branch||'');}
function retryable(error){
 return !/cancel|abort|project changed|permission denied|access denied|unauthori[sz]ed|forbidden|unsafe|another.*running|currently managed|refusing|credential|authentication|node\.js.*missing/i.test(String(error?.message||error));
}
function recoverablePrototypeBaseline(error){
 return /output contains development based on a different stack|output application contains changes|output baseline metadata exists but application is missing|output application is not the pinned detached project checkout|prototype source differs from the verified repository revision/i.test(String(error?.message||error));
}
async function backupFolder(projectRoot,folder,label,{move=fs.rename}={}){
 const root=await fs.realpath(projectRoot);
 await checkPath(root,path.join(folder,'.atgv-recovery-path-check'));
 const entry=await stat(folder);
 if(!entry)return '';
 if(!entry.isDirectory()||entry.isSymbolicLink())throw Error('Unsafe recovery folder: '+folder);
 const base=await artifacts.ensure(root,['solution-architect']);
 const parent=path.join(base,'private','sa-recovery');
 await checkPath(root,path.join(parent,'.atgv-recovery-path-check'));await fs.mkdir(parent,{recursive:true,mode:0o700});await checkPath(root,path.join(parent,'.atgv-recovery-path-check'));
 const backup=path.join(parent,label+'-'+crypto.randomUUID());
 await move(folder,backup);
 return backup;
}
async function recoverRepository({projectRoot,selected,owner,name,branch,driver,clone,pull,check=()=>{},onProgress=async()=>{},refresh=false}){
 if(!/^[A-Za-z0-9-]{1,39}$/.test(owner||'')||!/^[-.A-Za-z0-9_]{1,100}$/.test(name||'')||['.','..'].includes(name))throw Error('Invalid configured GitHub repository.');
 const root=await fs.realpath(projectRoot),parent=path.join(root,'repository');
 await checkPath(root,path.join(parent,'.atgv-recovery-path-check'));await fs.mkdir(parent,{recursive:true});await checkPath(root,path.join(parent,'.atgv-recovery-path-check'));
 if(await fs.realpath(parent)!==parent)throw Error('Unsafe repository parent.');
 const canonical=path.join(parent,name);
 let folder=selected?path.resolve(selected):canonical;
 if(folder!==canonical&&path.dirname(folder)!==parent)throw Error('Unsafe recovery target: repository must be a direct child of the project repository directory.');
 if(driver.localLogs()?.running)throw Error('Stop the currently managed application before repository recovery.');
 check();
 const verify=async target=>{
  await checkPath(root,path.join(target,'.atgv-recovery-path-check'));const entry=await stat(target);
  if(!entry)return null;
  if(!entry.isDirectory()||entry.isSymbolicLink())throw Error('Unsafe repository recovery target.');
  const repo=await driver.repository(target).catch(()=>null);
  return repo&&path.relative(repo.root,target)===''&&driver.matchesGithubRepo(repo.remote,owner,name)?repo:null;
 };
 const refreshVerified=async(target,repo)=>{
  if(!refresh)return repo;
  check();
  if(localCustomFixBranch(repo.branch)){
   if(!/^[a-f0-9]{40}$/i.test(String(repo.sha||'')))throw Error('Local custom stack branch has no verified commit. No remote fetch attempted.');
   await onProgress('Preserving local-only custom stack branch '+repo.branch+' at '+repo.sha.slice(0,12)+'; remote pull skipped. Retrying startup from local source.');
   const unchanged=await verify(target);
   if(!unchanged||unchanged.branch!==repo.branch||unchanged.sha!==repo.sha)throw Error('Local custom stack revision changed during recovery.');
   return unchanged;
  }
  await onProgress('Repository origin verified; pulling latest '+repo.branch+' with fast-forward only.');
  await pull(target,{expectedSha:repo.sha,owner,name,driver});
  const updated=await verify(target);
  if(!updated)throw Error('Repository identity changed during pull.');
  return updated;
 };
 let current=await verify(folder);
 if(current){
  current=await refreshVerified(folder,current);
  return {root:folder,sha:current.sha,branch:current.branch};
 }
 // Inspect canonical destination before moving any selected wrong checkout.
 const canonicalRepo=folder===canonical?null:await verify(canonical);
 const backups=[];
 for(const target of new Set([folder,...(canonicalRepo?[]:[canonical])])){
  check();
  if(await stat(target)){
   const backup=await backupFolder(root,target,'repository');
   if(backup){backups.push(backup);await onProgress('Moved invalid repository to local recovery backup: '+backup);}
  }
 }
 if(canonicalRepo){
  await refreshVerified(canonical,canonicalRepo);
 }else{
  check();await onProgress('Cloning configured repository '+owner+'/'+name+'…');
  // A missing checkout cannot be reconstructed from an unpublished local ref.
  // Clone the configured origin's default branch, then let Save Stack recreate
  // its local preview; never pretend the old commit was recovered.
  const cloneBranch=localCustomFixBranch(branch)?'':branch||'';
  if(localCustomFixBranch(branch))await onProgress('Local-only custom stack branch is unavailable; cloning the remote default branch. Local preview will be prepared again.');
  await clone(parent,owner,name,cloneBranch);
 }
 check();const verified=await verify(canonical);
 if(!verified)throw Error('Recovered repository does not match configured GitHub origin.');
 return {root:canonical,sha:verified.sha,branch:verified.branch,backups};
}
async function retryOnce({launch,recover,check=()=>{},onProgress=async()=>{}}){
 try{return await launch(false);}
 catch(first){
  if(!retryable(first))throw first;
  check();await onProgress('Startup failed; checking repository or prototype before one retry.');
  try{await recover(first);check();return await launch(true);}
  catch(second){throw Object.assign(Error('SA startup failed after recovery: '+String(second.message||second)),{cause:second,firstStartupError:String(first.message||first)});}
 }
}
module.exports={retryable,recoverablePrototypeBaseline,backupFolder,recoverRepository,retryOnce};
