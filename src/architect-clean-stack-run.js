'use strict';
const fs=require('node:fs/promises'),path=require('node:path');
const exec=require('node:util').promisify(require('node:child_process').execFile);
const stat=p=>fs.lstat(p).catch(e=>e.code==='ENOENT'?null:Promise.reject(e));
const same=(a,b)=>path.relative(a,b)==='';
const inside=(a,b)=>{const r=path.relative(a,b);return !!r&&!path.isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+path.sep);};
async function git(root,...args){return (await exec('git',['-C',root,...args],{timeout:120000,windowsHide:true,maxBuffer:4*1024*1024,env:{...process.env,GIT_TERMINAL_PROMPT:'0'}})).stdout.trim();}
async function directory(folder,missing=false){
 const s=await stat(folder);if(!s&&missing)return false;
 if(!s?.isDirectory()||s.isSymbolicLink()||!same(await fs.realpath(folder),folder))throw Error('Unsafe stack cleanup directory: '+folder);
 return true;
}
async function plan({projectRoot,root}){
 if(!path.isAbsolute(projectRoot||'')||!path.isAbsolute(root||''))throw Error('Absolute project and repository paths required.');
 const project=await fs.realpath(projectRoot),parent=path.join(project,'repository'),repo=path.resolve(root);
 await directory(parent);
 if(!same(parent,repo)&&!inside(parent,repo))throw Error('Stack cleanup repository is outside the active project repository folder.');
 await directory(repo);
 if(!same(await git(repo,'rev-parse','--show-toplevel'),repo))throw Error('Stack cleanup target is not the exact Git worktree root.');
 const head=await git(repo,'rev-parse','--verify','HEAD').catch(async e=>{await git(repo,'symbolic-ref','HEAD');if(await git(repo,'show-ref','--head').catch(e=>{if(e.code===1)return '';throw e;}))throw e;return '';});
 const artifacts=path.join(project,'artifacts'),output=path.join(artifacts,'output'),app=path.join(output,'application');
 const hasOutput=await directory(artifacts,true)&&await directory(output,true);
 let linked=false;
 if(hasOutput){
  const s=await stat(app);
  if(s?.isDirectory()&&!s.isSymbolicLink()){
   await directory(app);const dot=await stat(path.join(app,'.git'));
   if(dot?.isFile()&&!dot.isSymbolicLink()){
    const common=await fs.realpath(await git(app,'rev-parse','--path-format=absolute','--git-common-dir'));
    if(!inside(parent,common)||!same(await git(app,'rev-parse','--show-toplevel'),app))throw Error('Output worktree belongs to a different project.');
    linked=true;
   }
  }
 }
 return {repo,head,artifacts,output,app,hasOutput,linked};
}
// Hard reset local HEAD only; no git clean or remote changes. An unborn branch has no HEAD.
async function reset({projectRoot,root,check=()=>{}}){
 const p=await plan({projectRoot,root});check();
 if(p.head)await git(p.repo,'reset','--hard','HEAD');
 check();
 if(p.hasOutput){
  await directory(p.artifacts);await directory(p.output);
  if(p.linked)await git(p.app,'worktree','remove','--force',p.app);
  for(const entry of await fs.readdir(p.output)){check();await fs.rm(path.join(p.output,entry),{recursive:true,force:true,maxRetries:3,retryDelay:150});}
 }
 return {root:p.repo,head:p.head,output:p.output};
}
module.exports={plan,reset};
