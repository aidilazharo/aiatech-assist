'use strict';
// Local, private Git metadata. Never publish partial code or unverified tests.
// Exact BR revision, approved stack and base commit bind all reusable output.
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const digest=value=>crypto.createHash('sha256').update(String(value)).digest('hex');
async function open({git,repo,scope,stage,base}){
 if(!/^BR-\d{1,6}$/.test(scope.brId)||!['pre','initial','full'].includes(stage)||! /^[a-f0-9]{40}$/.test(base)||! /^[a-f0-9]{40}$/.test(scope.approvalSha)||! /^\d{1,20}$/.test(String(scope.revision)))throw Error('Invalid stage checkpoint identity.');
 const identity=JSON.stringify({brId:scope.brId,revision:String(scope.revision),approvalSha:scope.approvalSha,stage,base});
 const common=await fs.realpath(await git(repo,'rev-parse','--path-format=absolute','--git-common-dir'));
 const dir=path.join(common,'atgv-stage-recovery');
 await fs.mkdir(dir,{recursive:true,mode:0o700});
 const stat=await fs.lstat(dir);if(!stat.isDirectory()||stat.isSymbolicLink()||await fs.realpath(dir)!==dir)throw Error('Unsafe stage recovery directory.');
 const file=path.join(dir,digest(identity)+'.json');
 let state={identity};
 const existing=await fs.lstat(file).catch(e=>e.code==='ENOENT'?null:Promise.reject(e));
 if(existing){
  if(!existing.isFile()||existing.isSymbolicLink()||existing.size>16*1024*1024)throw Error('Unsafe stage recovery record.');
  const row=JSON.parse(await fs.readFile(file,'utf8'));
  if(row.identity!==identity)throw Error('Stage recovery record does not match the current BR.');
  state=row;
 }
 return {get state(){return state;},async save(patch){
  const next={...state,...patch,identity,updatedAt:new Date().toISOString()};
  const body=JSON.stringify(next);if(Buffer.byteLength(body)>16*1024*1024)throw Error('Stage recovery record exceeds safe size.');
  const temp=path.join(dir,crypto.randomUUID()+'.tmp');
  try{await fs.writeFile(temp,body,{flag:'wx',mode:0o600});await fs.rename(temp,file);state=next;}
  finally{await fs.rm(temp,{force:true});}
 },async clear(){await fs.rm(file,{force:true});state={identity};}};
}
module.exports={open,digest};
