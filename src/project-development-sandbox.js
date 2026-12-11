'use strict';
const {isPocPath}=require('./project-poc-policy');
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
// Compare native paths without treating Windows drive-letter casing or separators
// as a change of identity. Actual directory validation still rejects links.
function samePath(a,b,platform=process.platform){
 if(typeof a!=='string'||!a||typeof b!=='string'||!b)return false;
 const api=platform==='win32'?path.win32:path.posix;
 return api.isAbsolute(a)&&api.isAbsolute(b)&&api.relative(a,b)==='';
}
async function commonGitDirectory(root){
 return fs.realpath(await git(root,'rev-parse','--path-format=absolute','--git-common-dir'));
}
async function verifiedOutputDirectory(root,app){
 // The sentinel is the linked worktree's regular .git file. checkPath walks
 // every descendant component from the project root, rejecting junctions.
 await checkPath(root,path.join(app,'.git'));
 const entry=await stat(app);
 if(!entry?.isDirectory()||entry.isSymbolicLink())throw Error('Unsafe output application folder: expected a normal directory, not a file or link.');
 const real=await fs.realpath(app);
 const expected=appPath(await fs.realpath(root));
 if(!samePath(real,expected))throw Error('Unsafe output application folder: resolved outside the expected project output path.');
 return real;
}
// Restore only a missing worktree pointer when Git's own administrative
// record uniquely identifies this directory and its exact expected commit.
async function restoreMissingWorktreePointer(root,app,repo,baseSha){
 const pointer=path.join(app,'.git');
 await checkPath(root,pointer);
 if(await stat(pointer))return false;
 if(!/^[a-f0-9]{40}$/.test(baseSha))return false;
 const common=await commonGitDirectory(repo.root),parent=path.join(common,'worktrees');
 const directory=await stat(parent);
 if(!directory?.isDirectory()||directory.isSymbolicLink())return false;
 const matches=[];
 for(const entry of await fs.readdir(parent,{withFileTypes:true})){
  if(!entry.isDirectory()||entry.isSymbolicLink())continue;
  const admin=path.join(parent,entry.name);
  if(!samePath(await fs.realpath(admin),admin))continue;
  const names=['gitdir','HEAD','commondir','index'];
  const records=await Promise.all(names.map(name=>stat(path.join(admin,name))));
  if(records.some(v=>!v?.isFile()||v.isSymbolicLink()||v.nlink!==1)||records.slice(0,3).some(v=>v.size>8192))continue;
  const [backlink,head,shared]=await Promise.all(names.slice(0,3).map(name=>fs.readFile(path.join(admin,name),'utf8')));
  if(!samePath(backlink.trim(),pointer)||head.trim()!==baseSha||!samePath(path.resolve(admin,shared.trim()),common))continue;
  matches.push(admin);
 }
 if(matches.length!==1)return false;
 await checkPath(root,pointer);
 // Exclusive create: a concurrent repair or existing source always wins.
 await fs.writeFile(pointer,'gitdir: '+matches[0]+'\n',{flag:'wx',mode:0o600});
 return true;
}
async function verifyCheckout(root,app,repo,approval,baseSha=approval.sha){
 const real=await verifiedOutputDirectory(root,app);
 if(!/^[a-f0-9]{40}$/.test(baseSha))throw Error('Invalid output baseline SHA.');
 await git(repo.root,'merge-base','--is-ancestor',approval.sha,baseSha);
 await restoreMissingWorktreePointer(root,real,repo,baseSha);
 const actual=await developer.repository(real).catch(error=>{
  if(/does not contain a Git repository/i.test(error.message))throw Object.assign(Error('Output application is not a usable Git worktree: '+real+'. Existing files preserved.'),{code:'ATGV_OUTPUT_GIT_MISSING',cause:error});
  throw error;
 });
 if(!samePath(actual.root,real)||actual.sha!==baseSha||actual.branch||!samePath(await commonGitDirectory(real),await commonGitDirectory(repo.root)))throw Error('Output application is not the pinned detached project checkout.');
 return real;
}
async function write(root,file,data){
 await checkPath(root,file);await fs.mkdir(path.dirname(file),{recursive:true,mode:0o700});await checkPath(root,file);
 const tmp=file+'.'+crypto.randomUUID()+'.tmp';
 try{await fs.writeFile(tmp,JSON.stringify(data,null,2)+'\n',{flag:'wx',mode:0o600});await fs.rename(tmp,file);}
 finally{await fs.rm(tmp,{force:true}).catch(()=>{});}
}
// Runtime files are local only. Keep the existing Git and credential boundary;
// unlike releaseSource, this deliberately includes dependencies and build output.
function runtimeAllowed(name){
 const parts=name.split('/');
 return !!name&&!isPocPath(name)&&!path.isAbsolute(name)&&!name.includes('\\')&&!name.includes(':')&&parts.every(p=>p&&p!=='.'&&p!=='..'&&!/[\x00-\x1f]/.test(p)&&!/^(?:\.git|\.atgv|artifacts|\.env(?:\..*)?|\.npmrc|\.netrc|\.pypirc|\.ssh|secrets?|credentials?|id_(?:rsa|ed25519)|\.aws|\.azure)$/i.test(p)&&!/\.(?:pem|key|pfx|p12|jks|kdbx)$/i.test(p));
}
function inside(root,file){const rel=path.relative(root,file);return rel!==''&&!path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep);}
async function copyStackRuntime(source,target,tracked=new Set()){
 source=await fs.realpath(source);target=await fs.realpath(target);
 if(samePath(source,target))throw Error('Stack runtime source and destination must differ.');
 const links=[];
 async function walk(relative=''){
  const fromDir=path.join(source,relative),toDir=path.join(target,relative);
  const entries=await fs.readdir(fromDir,{withFileTypes:true});
  // Bounded file IO; existing dependency directories are never merged.
  for(let offset=0;offset<entries.length;offset+=12){
   await Promise.all(entries.slice(offset,offset+12).filter(entry=>!entry.isDirectory()).map(copy));
   for(const entry of entries.slice(offset,offset+12).filter(entry=>entry.isDirectory()))await copy(entry);
  }
  async function copy(entry){
   const name=relative?relative+'/'+entry.name:entry.name;
   if(!runtimeAllowed(name)||tracked.has(name))return;
   const from=path.join(source,name),to=path.join(target,name);
   // A project can contain its own output; never recurse into the destination.
   if(samePath(from,target)||inside(target,from))return;
   const existing=await stat(to);
   if(entry.isDirectory()){
    if(existing&&(!existing.isDirectory()||existing.isSymbolicLink()))return;
    if(existing&&entry.name.toLowerCase()==='node_modules')return;
    if(!existing)await fs.mkdir(to,{recursive:false,mode:0o700});
    await walk(name);
   }else if(!existing&&entry.isSymbolicLink()){
    // npm .bin and pnpm links must point into the copied tree, not the old checkout.
    const raw=await fs.readlink(from),resolved=path.resolve(path.dirname(from),raw);
    const actual=await fs.realpath(from);
    if(!inside(source,resolved)||!inside(source,actual)||!runtimeAllowed(path.relative(source,resolved).split(path.sep).join('/'))||!runtimeAllowed(path.relative(source,actual).split(path.sep).join('/')))throw Error('Stack runtime link points outside the application: '+name);
    links.push({to,resolved: path.join(target,path.relative(source,resolved)),directory:(await fs.stat(from)).isDirectory()});
   }else if(!existing&&entry.isFile()){
    await fs.copyFile(from,to,require('node:fs').constants.COPYFILE_EXCL);
    if(process.platform!=='win32')await fs.chmod(to,(await fs.lstat(from)).mode&0o777);
   }
  }
 }
 await walk();
 for(const link of links){
  const relative=path.relative(path.dirname(link.to),link.resolved);
  await fs.symlink(process.platform==='win32'&&link.directory?link.resolved:relative,link.to,link.directory?(process.platform==='win32'?'junction':'dir'):'file');
 }
}
async function hydrateRuntime(repo,approval,app){
 const preview=require('./architect-preview-worktree').previewLocation(repo.root,approval.sha);
 const candidates=approval.stackId==='custom'?[repo.root,preview]:[preview,repo.root];
 const common=await commonGitDirectory(repo.root);
 for(const candidate of candidates){
  const s=await stat(candidate);
  if(!s?.isDirectory()||s.isSymbolicLink()||!samePath(await fs.realpath(candidate),candidate))continue;
  if(await git(candidate,'rev-parse','HEAD').catch(()=>'')!==approval.sha||
     !samePath(await commonGitDirectory(candidate).catch(()=>''),common)||
     await git(candidate,'status','--porcelain','--untracked-files=no').catch(()=>'invalid'))continue;
  const tracked=new Set((await git(candidate,'ls-files','-z')).split('\0').filter(Boolean));
  await copyStackRuntime(candidate,app,tracked);
  return true;
 }
 // Another workstation may have only the approved commit; normal dependency
 // preparation remains responsible for installing anything not available locally.
 return false;
}
async function prepare(root,repository,approval){
 await ensure(root);root=await fs.realpath(root);
 const base=path.join(root,'artifacts'),app=appPath(root),metadata=path.join(base,'output','baseline.json');
 const repo=await developer.repository(repository);
 if(!/^[a-f0-9]{40}$/.test(approval.sha)||!samePath(await fs.realpath(approval.root).catch(()=>''),repo.root))throw Error('Approved technology stack identity is invalid.');
 await git(repo.root,'cat-file','-e',approval.sha+'^{commit}');
 await require('./git-runtime-excludes').ensureRuntimeExcludes(repo.root,git);
 await checkPath(root,metadata);
 const metadataStat=await stat(metadata);
 if(metadataStat&&metadataStat.nlink!==1)throw Error('Unsafe output baseline metadata: hard-linked file.');
 let current=await stat(app),saved;
 const newBaseline=()=>({schema:1,repository:repo.root,sha:approval.sha,sourceBranch:repo.branch,createdAt:new Date().toISOString()});
 if(current){
  if(!current.isDirectory()||current.isSymbolicLink())throw Error('Unsafe output application folder: expected a normal directory, not a file or link.');
  await verifiedOutputDirectory(root,app);
  // Only an empty, unbound directory may be removed. Never discard development.
  if(!(await fs.readdir(app)).length&&!metadataStat){await fs.rmdir(app);current=null;}
 }
 if(current){
  if(metadataStat){
   saved=JSON.parse(await fs.readFile(metadata,'utf8'));
   if(saved.schema!==1||saved.sha!==approval.sha||!samePath(saved.repository,repo.root))throw Error('Output contains development based on a different stack. Preserve it and review migration before continuing.');
  }
  // A journaled fast-forward may be interrupted before or after checkout.
  // Recover only the exact previous or intended descendant SHA.
  if(saved?.pendingBaseSha){
   const previous=saved.baseSha||approval.sha,pending=saved.pendingBaseSha;
   if(![previous,pending].every(v=>/^[a-f0-9]{40}$/.test(v)))throw Error('Invalid output synchronization journal.');
   await git(repo.root,'merge-base','--is-ancestor',approval.sha,previous);
   await git(repo.root,'merge-base','--is-ancestor',previous,pending);
   const actual=await git(app,'rev-parse','HEAD');
   if(actual!==previous&&actual!==pending)throw Error('Interrupted output synchronization requires manual reconciliation. Existing source preserved.');
   await verifyCheckout(root,app,repo,approval,actual);
   saved={...saved,baseSha:actual,pendingBaseSha:null};await write(root,metadata,saved);
  }
  await verifyCheckout(root,app,repo,approval,saved?.baseSha||approval.sha);
  // A crash between worktree creation and baseline persistence is recoverable
  // only after verifying the exact detached commit and shared Git directory.
  if(!saved){saved=newBaseline();await write(root,metadata,saved);}
 }else{
  if(metadataStat)throw Error('Output baseline metadata exists but application is missing. Recover the output folder before continuing.');
  await git(repo.root,'worktree','add','--quiet','--detach',app,approval.sha);
  await verifyCheckout(root,app,repo,approval);
  saved=newBaseline();await write(root,metadata,saved);
 }
 const baseSha=saved.baseSha||approval.sha;
 if(!saved.runtimeCopied&&await hydrateRuntime(repo,{...approval,sha:baseSha},app))await write(root,metadata,{...saved,runtimeCopied:true});
 return {worktree:app,branch:'',baseSha};
}
// Read the exact shared development ref without switching the Architect checkout.
// Reconcile the exact configured project remote, without switching a checkout.
async function reconcileDevelopment(repository,approval,{owner,name,token,baseSha=approval.sha,check=()=>{},onProgress=async()=>{},resolveConflict,validateCandidate,readOnly=false}={}){
 const repo=await developer.repository(repository);
 if(!samePath(await fs.realpath(approval.root),repo.root))throw Error('Approved stack repository identity differs from the project checkout.');
 if(!repo.remote)return {status:'local-only',remoteSha:approval.sha};
 const origin=await git(repo.root,'remote','get-url','--all','origin');
 const pushOrigin=await git(repo.root,'remote','get-url','--push','--all','origin');
 if([origin,pushOrigin].some(value=>value.includes('\n')||!developer.matchesGithubRepo(value,owner,name)))throw Error('Project GitHub origin differs from configured repository; synchronization blocked.');
 const remoteRef='refs/heads/development',trackingRef='refs/remotes/origin/development';
 let remote='origin',network=async(...args)=>git(repo.root,...args);
 if(token){
  const auth=require('./github-handoff-auth');
  remote=auth.identity(owner,name);
  if(await git(repo.root,'ls-remote','--get-url',remote)!==remote)throw Error('Git URL rewrite differs from configured GitHub repository. No credentials sent.');
  const env=auth.authEnvironment(remote,token);
  const execute=require('node:util').promisify(require('node:child_process').execFile);
  network=async(...args)=>{
   const result=await execute('git',args,{cwd:repo.root,env,windowsHide:true,timeout:90000,maxBuffer:1024*1024});
   return String(result.stdout||'').trim();
  };
 }
 const readRemote=async()=>{
  try{
   const observed=await network('ls-remote','--heads',remote,remoteRef);
   if(!observed)return '';
   const match=/^([a-f0-9]{40})\trefs\/heads\/development$/.exec(observed);
   if(!match)throw Error('Unexpected remote ref.');
   await network('fetch','--no-tags','--no-recurse-submodules','--no-write-fetch-head',remote,remoteRef+':'+trackingRef);
   const sha=await git(repo.root,'rev-parse','--verify',trackingRef);
   if(sha!==match[1]||await network('ls-remote','--heads',remote,remoteRef)!==observed)throw Error('Remote changed during fetch.');
   return sha;
  }catch{throw Error('Unable to verify origin/development. Check GitHub access or changed remote history; no fallback to main or stale cache.');}
 };
 await onProgress('Checking the latest project development branch…');check();
 if(readOnly){
  const remoteSha=await readRemote();check();
  if(!remoteSha)throw Error('Development branch is unavailable; local output preserved.');
  await require('./git-ancestry').requireAncestor(git,repo.root,approval.sha,remoteSha,'Integrated development baseline');
  return {status:'current',remoteSha};
 }
 return require('./project-development-sync').reconcile({root:repo.root,git,approvedSha:approval.sha,baseSha,readRemote,canWrite:!!token,check,onProgress,resolveConflict,validateCandidate,publish:async sha=>{
  // Standard non-force push: branch protection and concurrent non-fast-forward
  // changes remain authoritative. Never use a forced ref update.
  try{await network('push',remote,sha+':'+remoteRef);}
  catch{throw Error('Unable to publish approved stack to development. Check repository write permission, branch protection, or concurrent changes; no force-push was attempted.');}
 }});
}
async function syncDevelopment(root,repository,approval,options={}){
 const {check=()=>{},onProgress=async()=>{}}=options;
 const workspace=await prepare(root,repository,approval);check();
 const reconciled=await reconcileDevelopment(repository,approval,{...options,baseSha:workspace.baseSha});
 if(reconciled.status==='local-only'){await onProgress('Local-only repository: no shared development branch to synchronize.');return {...workspace,status:'local-only'};}
 const remoteSha=reconciled.remoteSha;
 check();
 const metadata=path.join(await fs.realpath(root),'artifacts','output','baseline.json');
 await checkPath(root,metadata);
 let saved=JSON.parse(await fs.readFile(metadata,'utf8'));
 if(saved.sha!==approval.sha||(saved.baseSha||saved.sha)!==workspace.baseSha||saved.pendingBaseSha)throw Error('Output baseline changed during synchronization. Retry after reconciling the local workspace.');
 const result=await require('./project-development-sync').advance({app:workspace.worktree,git,approvedSha:approval.sha,baseSha:workspace.baseSha,remoteSha,check,record:async patch=>{
  saved={...saved,...patch};await write(root,metadata,saved);
 }});
 await onProgress('Development branch synchronized · '+result.baseSha.slice(0,12)+(result.status==='advanced'?' · output updated':' · existing output retained'));
 return {...workspace,...result};
}
// Explicit SA recovery only: remove failed application from its active path,
// preserving the entire worktree and associated output evidence in a backup.
async function rebuildPrototype(root,repository,approval,{check=()=>{},onProgress=async()=>{}}={}){
 const repo=await developer.repository(repository),app=appPath(root);
 if(!samePath(await fs.realpath(approval.root).catch(()=>''),repo.root)||!/^[a-f0-9]{40}$/.test(approval.sha))throw Error('Approved prototype source identity is invalid.');
 await git(repo.root,'cat-file','-e',approval.sha+'^{commit}');
 const recovery=require('./architect-startup-recovery');
 const base=await ensure(root),output=path.join(base,'output');
 check();await checkPath(root,path.join(app,'.atgv-recovery-path-check'));
 let backup='';
 if(await stat(app)){
  const actual=await developer.repository(app).catch(()=>null);
  const same=actual&&samePath(actual.root,await fs.realpath(app))&&samePath(await commonGitDirectory(app).catch(()=>''),await commonGitDirectory(repo.root));
  // Move a valid linked worktree using Git, not a raw filesystem rename.
  backup=await recovery.backupFolder(root,app,'prototype',same?{move:(from,to)=>git(repo.root,'worktree','move',from,to)}:{});
  await onProgress('Failed prototype removed from active output; backup: '+backup);
 }
 const archive=path.join(base,'private','sa-recovery','prototype-evidence-'+crypto.randomUUID());
 await checkPath(root,path.join(archive,'.atgv-recovery-path-check'));await fs.mkdir(archive,{recursive:true,mode:0o700});
 for(const name of ['baseline.json','progress.json','release.json']){
  check();const file=path.join(output,name);await checkPath(root,file);const entry=await stat(file);
  if(entry){if(!entry.isFile()||entry.isSymbolicLink())throw Error('Unsafe prototype metadata.');await fs.rename(file,path.join(archive,name));}
 }
 check();const prepared=await prepare(root,repo.root,approval);
 await onProgress('Recreated prototype from verified repository revision '+approval.sha.slice(0,12)+'.');
 return {...prepared,backup,archive};
}
// Recover only absent files from the exact approved revision and its local
// runtime. Never reset, copy Git metadata or replace existing development files.
async function recoverMissingStackFiles(root,repository,approval,{check=()=>{}}={}){
 const {worktree:app,baseSha}=await prepare(root,repository,approval);
 const listing=(await git(app,'ls-tree','-r','-z',baseSha)).split('\0').filter(Boolean);
 const missing=[];
 for(const entry of listing){
  check();
  const match=entry.match(/^100(?:644|755) blob [a-f0-9]+\t(.+)$/s);
  if(!match||!runtimeAllowed(match[1]))continue;
  const name=match[1],file=path.join(app,...name.split('/'));
  await checkPath(app,file);
  if(!await stat(file))missing.push(name);
 }
 // Use literal pathspecs and restore only missing regular baseline files.
 // --worktree leaves the index and existing user edits untouched.
 let restored=0;
 for(let i=0;i<missing.length;i+=100){
  check();const batch=[];
  for(const name of missing.slice(i,i+100)){
   const file=path.join(app,...name.split('/'));
   await checkPath(app,file);if(!await stat(file))batch.push(':(literal)'+name);
  }
  if(batch.length){await git(app,'restore','--source='+baseSha,'--worktree','--',...batch);restored+=batch.length;}
 }
 check();
 const runtime=await hydrateRuntime(await developer.repository(repository),{...approval,sha:baseSha},app);
 check();return {restored,runtime};
}
// Startup smoke check, followed by one bounded missing-file repair and retry.
async function auditApplication({launch,stop,repair,check=()=>{},onProgress=async()=>{}}){
 check();await onProgress('Application audit: starting the local output application.');
 try{return await launch();}
 catch(first){
  check();await stop();check();
  await onProgress('Application startup failed; checking for missing stack files and dependencies.');
  try{
   const result=await repair();check();
   await onProgress('Application audit: restored '+result.restored+' missing baseline files; '+(result.runtime?'checked local runtime and dependencies':'no matching local runtime available')+'. Retrying startup.');
   return await launch();
  }catch(second){
   check();await stop();
   throw Object.assign(Error('Output application audit failed after automatic recovery: '+String(second.message||second)),{cause:second,firstStartupError:String(first.message||first)});
  }
 }
}
// Deterministic, private BR workspace. Never move or overwrite legacy output.
function isolatedIdentity(brId,revision,approval){
 if(!/^BR-\d{1,6}$/.test(String(brId))||!/^\d{1,20}$/.test(String(revision))||!/^[a-f0-9]{40}$/.test(String(approval?.sha)))throw Error('Invalid independent BR workspace identity.');
 return {brId:String(brId),revision:String(revision),sha:approval.sha};
}
function isolatedRootPath(root,brId,revision,approval,attempt=0){
 const identity=isolatedIdentity(brId,revision,approval);
 if(!Number.isInteger(attempt)||attempt<0||attempt>15)throw Error('Invalid independent workspace attempt.');
 const digest=crypto.createHash('sha256').update(JSON.stringify(identity)).digest('hex').slice(0,16);
 return path.resolve(root,'artifacts','private','b',identity.brId+'-'+digest+(attempt?'-'+attempt:''));
}
function isolatedRootCandidates(root,brId,revision,approval){
 const id=isolatedIdentity(brId,revision,approval);
 return [...Array.from({length:16},(_,attempt)=>isolatedRootPath(root,brId,revision,approval,attempt)),
  path.resolve(root,'artifacts','private','br-development',id.brId,'revision-'+id.revision+'-'+id.sha)];
}
function savedIsolatedRoot(root,brId,revision,approval,worktree){
 if(typeof worktree!=='string'||!worktree)return null;
 return isolatedRootCandidates(root,brId,revision,approval).find(scope=>samePath(appPath(scope),worktree))||null;
}
async function isolatedRoot(root,brId,revision,approval,{savedWorktree}={}){
 await ensure(root);root=await fs.realpath(root);
 const identity=isolatedIdentity(brId,revision,approval);
 const candidates=isolatedRootCandidates(root,brId,revision,approval);
 const saved=savedWorktree?savedIsolatedRoot(root,brId,revision,approval,savedWorktree):null;
 if(savedWorktree&&!saved)throw Error('Saved independent BR workspace identity does not match this BR.');
 for(const scope of saved?[saved]:candidates.slice(0,-1)){
  const sentinel=path.join(scope,'.atgv-scope-check');
  await checkPath(root,sentinel);await fs.mkdir(scope,{recursive:true,mode:0o700});await checkPath(root,sentinel);
  if(!samePath(await fs.realpath(scope),scope))throw Error('Independent BR workspace resolves outside its expected path.');
  // Preserve historical long paths only when an exact saved checkpoint points
  // to them. A failed legacy checkout without a checkpoint is never reused.
  if(scope===candidates.at(-1))return scope;
  const binding=path.join(scope,'scope.json');
  await checkPath(root,binding);
  const existing=await stat(binding);
  if(existing&&(!existing.isFile()||existing.isSymbolicLink()||existing.nlink!==1||existing.size>4096))throw Error('Unsafe independent BR identity file.');
  if(!existing){
   await fs.writeFile(binding,JSON.stringify(identity)+'\n',{flag:'wx',mode:0o600}).catch(e=>{if(e.code!=='EEXIST')throw e;});
  }
  await checkPath(root,binding);
  const bound=JSON.parse(await fs.readFile(binding,'utf8'));
  if(bound.brId!==identity.brId||bound.revision!==identity.revision||bound.sha!==identity.sha)throw Error('Independent BR identity collision; existing workspace preserved.');
  // An interrupted worktree add may leave an incomplete checkout without
  // baseline metadata. Never adopt or delete it: use another compact slot.
  const baseline=path.join(scope,'artifacts','output','baseline.json');
  await checkPath(root,baseline);await checkPath(root,path.join(appPath(scope),'.git'));
  if(await stat(appPath(scope))&&!await stat(baseline)){
   if(saved)throw Error('Saved independent workspace has no baseline evidence; existing checkpoint preserved.');
   continue;
  }
  return scope;
 }
 throw Error('Independent BR workspace recovery slots exhausted. Existing worktrees preserved for review.');
}
async function assertOutput(root,worktree,repository,approval){
 if(!samePath(path.resolve(worktree),appPath(root))&&!samePath(path.resolve(worktree),appPath(await fs.realpath(root))))throw Error('Saved development is not in the shared project output. Start a fresh run or recover old source manually.');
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
async function completionEvidence(root){
 const file=path.join(root,'artifacts','output','progress.json');await checkPath(root,file);
 const app=await stat(appPath(root));
 if(!app?.isDirectory()||app.isSymbolicLink())return {};
 const meta=await stat(file);if(!meta)return {};
 if(!meta.isFile()||meta.isSymbolicLink()||meta.nlink!==1||meta.size>4*1024*1024)throw Error('Unsafe development progress evidence.');
 const value=JSON.parse(await fs.readFile(file,'utf8'));
 if(value.schema!==1||!value.requirements||typeof value.requirements!=='object')throw Error('Invalid development progress evidence.');
 return value.requirements;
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
 const {worktree:app,baseSha}=await prepare(root,repository,approval);check();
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
  await onProgress('Creating local release branch from the synchronized output baseline.');
  await git(repo.root,'worktree','add','--quiet','-b',branch,target,baseSha);
  await copyRelease(root,app,target);check();
  const excluded=(await git(target,'ls-files','-z')).split('\0').filter(name=>name&&!isPocPath(name)&&!releaseSource(name));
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
module.exports={restoreMissingWorktreePointer,appPath,samePath,isolatedRootPath,savedIsolatedRoot,isolatedRoot,prepare,syncDevelopment,reconcileDevelopment,rebuildPrototype,copyStackRuntime,recoverMissingStackFiles,auditApplication,assertOutput,releaseSource,recordCompletion,completionEvidence,releaseIfComplete};
