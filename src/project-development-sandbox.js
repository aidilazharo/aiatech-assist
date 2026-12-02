'use strict';
// One detached, SHA-pinned worktree for all BRs. Never reset or overwrite it.
// A release branch is created only after every current BR has passed locally.
const fs=require('node:fs/promises');
const path=require('node:path');
const crypto=require('node:crypto');
const {ensure}=require('./project-artifacts');
const {checkPath}=require('./ux-ticket-designs');
const {runGit:git}=require('./developer-br-pipeline');
const {allowedSource}=require('./project-predevelopment-output');
const developer=require('./developer-git');
const stat=async p=>fs.lstat(p).catch(e=>e.code==='ENOENT'?null:Promise.reject(e));
const appPath=root=>path.resolve(root,'artifacts','output','application');
async function write(root,file,data){
 await checkPath(root,file);await fs.mkdir(path.dirname(file),{recursive:true,mode:0o700});await checkPath(root,file);
 const tmp=file+'.'+crypto.randomUUID()+'.tmp';
 try{await fs.writeFile(tmp,JSON.stringify(data,null,2)+'\n',{flag:'wx',mode:0o600});await fs.rename(tmp,file);}
 finally{await fs.rm(tmp,{force:true}).catch(()=>{});}
}
async function prepare(root,repository,approval){
 const base=await ensure(root),app=appPath(root),metadata=path.join(base,'output','baseline.json');
 const repo=await developer.repository(repository);
 if(!/^[a-f0-9]{40}$/.test(approval.sha)||path.resolve(approval.root)!==repo.root)throw Error('Approved technology stack identity is invalid.');
 await git(repo.root,'cat-file','-e',approval.sha+'^{commit}');
 await checkPath(root,metadata);
 const current=await stat(app);
 if(current){
  if(!current.isDirectory()||current.isSymbolicLink()||await fs.realpath(app)!==app)throw Error('Unsafe output application folder.');
  const saved=JSON.parse(await fs.readFile(metadata,'utf8'));
  if(saved.sha!==approval.sha||saved.repository!==repo.root)throw Error('Output contains development based on a different stack. Preserve it and review migration before continuing.');
 }else{
  if(await stat(metadata))throw Error('Output baseline metadata exists but application is missing. Recover the output folder before continuing.');
  await git(repo.root,'worktree','add','--quiet','--detach',app,approval.sha);
  await write(root,metadata,{schema:1,repository:repo.root,sha:approval.sha,sourceBranch:repo.branch,createdAt:new Date().toISOString()});
 }
 const actual=await developer.repository(app);
 if(actual.sha!==approval.sha||actual.branch||await git(app,'rev-parse','--path-format=absolute','--git-common-dir')!==await git(repo.root,'rev-parse','--path-format=absolute','--git-common-dir'))throw Error('Output application is not the pinned detached project checkout.');
 return {worktree:app,branch:'',baseSha:approval.sha};
}
async function assertOutput(root,worktree,repository,approval){
 if(path.resolve(worktree)!==appPath(root))throw Error('Saved development is not in the shared project output. Start a fresh run or recover old source manually.');
 return prepare(root,repository,approval);
}
function releaseSource(name){
 return allowedSource(name)&&!name.split('/').some(p=>/^(?:dist|build|target|bin|obj|logs?|tmp|temp|private|\.cache|\.vscode|\.atgv-runtime.*)$/i.test(p)||/\.(?:sqlite(?:3)?|db)(?:[-.].*)?$/i.test(p)||/\.(?:log|tmp)$/i.test(p));
}
// Read the exact Git-visible application source, never ignored runtime data.
async function sourceFiles(app){
 const names=(await git(app,'ls-files','--cached','--others','--exclude-standard','-z')).split('\0').filter(Boolean);
 return [...new Set(names)].filter(releaseSource).sort();
}
async function copyRelease(root,app,target){
 const files=await sourceFiles(app),baseline=new Set((await git(target,'ls-files','-z')).split('\0').filter(Boolean));
 const copied=[];
 for(const name of files){
  const from=path.join(app,name),to=path.join(target,name);
  const s=await stat(from);
  await checkPath(target,to);
  if(!s){if(baseline.has(name)){await fs.rm(to,{force:true});copied.push(name);}continue;}
  if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1)throw Error('Unsafe release source: '+name);
  await checkPath(app,from);
  // Do not publish likely embedded credentials in changed textual source.
  if(s.size<=2*1024*1024&&/\.(?:json|ya?ml|[cm]?[jt]sx?|py|xml|ini|conf|properties|txt|env)$/i.test(name)){
   const body=await fs.readFile(from,'utf8');
   if(/-----BEGIN [^-]*PRIVATE KEY-----|(?:gh[pousr]_|github_pat_|sk-)[A-Za-z0-9_]{20,}/.test(body))throw Error('Possible credential in release source: '+name);
  }
  await fs.mkdir(path.dirname(to),{recursive:true});await checkPath(target,to);
  await fs.copyFile(from,to);if(process.platform!=='win32')await fs.chmod(to,s.mode&0o777);
  copied.push(name);
 }
 for(let i=0;i<copied.length;i+=100)await git(target,'add','--',...copied.slice(i,i+100));
 return copied;
}
async function recordCompletion(root,br,record,status='verified-local'){
 const file=path.join(root,'artifacts','output','progress.json');await checkPath(root,file);
 const prior=await fs.readFile(file,'utf8').then(JSON.parse,e=>e.code==='ENOENT'?{schema:1,requirements:{}}:Promise.reject(e));
 prior.requirements[br.id]={revision:br.approvedRevision,stackSha:record.approvalSha,completedAt:new Date().toISOString(),status,mockRuntime:!!record.mockRuntime};
 await write(root,file,prior);
}
async function releaseIfComplete({root,repository,approval,requirements,owner,name,verify,check=()=>{},onProgress=async()=>{}}){
 const progressFile=path.join(root,'artifacts','output','progress.json');await checkPath(root,progressFile);
 const progress=await fs.readFile(progressFile,'utf8').then(JSON.parse,e=>e.code==='ENOENT'?null:Promise.reject(e));
 if(!requirements.length||!requirements.every(br=>br.approvedRevision&&progress?.requirements?.[br.id]?.revision===br.approvedRevision&&progress.requirements[br.id].stackSha===approval.sha&&progress.requirements[br.id].status==='verified-local'))return {status:'waiting'};
 const {worktree:app}=await prepare(root,repository,approval);check();
 const releaseFile=path.join(root,'artifacts','output','release.json');await checkPath(root,releaseFile);
 const previous=await fs.readFile(releaseFile,'utf8').then(JSON.parse,e=>e.code==='ENOENT'?null:Promise.reject(e));
 const inputDigest=crypto.createHash('sha256').update(JSON.stringify(requirements.map(br=>[br.id,br.approvedRevision,progress.requirements[br.id].completedAt]).sort())).digest('hex');
 if(previous?.status==='published'&&previous.inputDigest===inputDigest)return previous;
 if(previous?.inputDigest===inputDigest&&['verified-local','failed-or-reconcile'].includes(previous.status)&&previous.sha&&previous.branch){
  const observed=(await git(repository,'ls-remote','--heads','origin','refs/heads/'+previous.branch)).split(/\s+/)[0];
  if(observed===previous.sha){const published={...previous,status:'published',publishedAt:new Date().toISOString()};await write(root,releaseFile,published);return published;}
  if(observed)throw Error('Prior release remote branch differs from its verified SHA. Reconcile before retrying.');
 }
 const repo=await developer.repository(repository);
 const origins=(await git(repo.root,'remote','get-url','--push','--all','origin')).split('\n');
 if(origins.length!==1||!developer.matchesGithubRepo(origins[0],owner,name))throw Error('Release push origin does not match the configured project repository.');
 const branch='release/atgv-'+new Date().toISOString().replace(/[^0-9]/g,'').slice(0,14)+'-'+crypto.randomBytes(4).toString('hex');
 const base=await ensure(root),dir=path.join(base,'output','release-candidates');
 await checkPath(root,path.join(dir,'check.json'));await fs.mkdir(dir,{recursive:true,mode:0o700});
 const target=path.join(dir,branch.split('/')[1]),file=path.join(base,'output','release.json');
 let state={schema:1,branch,worktree:target,stackSha:approval.sha,inputDigest,status:'preparing',at:new Date().toISOString()};
 await write(root,file,state);
 try{
  await onProgress('Creating local release branch from the approved stack.');
  await git(repo.root,'worktree','add','--quiet','-b',branch,target,approval.sha);
  await copyRelease(root,app,target);check();
  const excluded=(await git(target,'ls-files','-z')).split('\0').filter(name=>name&&!releaseSource(name));
  // Baseline tracked runtime and credential paths must not be included in release output.
  for(let i=0;i<excluded.length;i+=100)await git(target,'rm','-f','--ignore-unmatch','--',...excluded.slice(i,i+100));
  await git(target,'-c','user.name=ATGV','-c','user.email=atgv-local@localhost','commit','--allow-empty','-m','ATGV completed application release');
  const sha=await git(target,'rev-parse','HEAD');
  state={...state,sha,status:'verifying'};await write(root,file,state);
  const proof=await verify(target,branch,sha);check();
  if(!proof?.passed)throw Error('Release tests, build or local runtime verification failed.');
  if(await git(target,'rev-parse','HEAD')!==sha||await git(target,'status','--porcelain','--untracked-files=no'))throw Error('Release source changed during verification.');
  state={...state,status:'verified-local',mockRuntime:!!proof.mockRuntime};await write(root,file,state);
  await onProgress('Release verified locally; pushing exact release commit (no main merge).');
  await git(target,'push','origin',sha+':refs/heads/'+branch);
  const remote=(await git(target,'ls-remote','--heads','origin','refs/heads/'+branch)).split(/\s+/)[0];
  if(remote!==sha)throw Error('Remote release SHA could not be verified; reconcile before retrying.');
  state={...state,status:'published',publishedAt:new Date().toISOString()};await write(root,file,state);
  return state;
 }catch(error){await write(root,file,{...state,status:'failed-or-reconcile',error:String(error.message||error).slice(0,1000)}).catch(()=>{});throw error;}
}
module.exports={appPath,prepare,assertOutput,releaseSource,recordCompletion,releaseIfComplete};
