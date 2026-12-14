'use strict';
// Entire-tree, destination-native branch migration with separate local Git repositories.
// Copy eligible file blobs only; never copy source refs, ancestry, config or credentials.
// No worktree checkout, source writes, PR, or dependency execution.
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const exec=promisify(execFile);
const {githubUrl,patEnvironment,isAllowedPath,parseTreeEntries,sourceCopyMessage,hasCopilotTrailer}=require('./repo-sync-pr');
const pushGuard=require('./repo-sync-push-guard');
const SHA=/^[a-f0-9]{40}$/;
const isMain=branch=>branch.toLowerCase()==='main';
function parseHeads(raw){
 const result=new Map();
 for(const line of String(raw||'').split(/\r?\n/).filter(Boolean)){
  const m=/^([a-f0-9]{40})\trefs\/heads\/(.+)$/.exec(line);
  if(!m||result.has(m[2]))throw Error('Invalid or duplicate remote branch.');
  result.set(m[2],m[1]);
 }
 return result;
}
function branchList(heads){return [...heads.keys()].filter(b=>!isMain(b)).sort((a,b)=>a==='development'?-1:b==='development'?1:a.localeCompare(b));}
function selectedTree(source,destination){
 const result=new Map();
 for(const [name,entry] of destination)if(!isAllowedPath(name))result.set(name,entry);
 for(const [name,entry] of source)if(isAllowedPath(name)){
  if(!['100644','100755'].includes(entry.mode)||!SHA.test(entry.sha))throw Error('Unsupported eligible source entry: '+name);
  if(name.includes('\\')||name.includes('\r')||name.includes('\n'))throw Error('Unsupported source path: '+name);
  result.set(name,entry);
 }
 // Reject file-directory and case collisions instead of silently losing entries.
 const names=new Set(),dirs=new Set();
 for(const name of result.keys()){
  const lower=name.toLowerCase(),parts=lower.split('/');
  if(names.has(lower)||dirs.has(lower))throw Error('Conflicting tree path: '+name);
  for(let i=1;i<parts.length;i++){const parent=parts.slice(0,i).join('/');if(names.has(parent))throw Error('Conflicting tree path: '+name);dirs.add(parent);}
  names.add(lower);
 }
 return result;
}
function redact(error,tokens=[]){
 let message=String(error?.stderr||error?.message||error);
 for(const token of tokens)if(token){message=message.split(token).join('[REDACTED]');message=message.split(Buffer.from('x-access-token:'+token).toString('base64')).join('[REDACTED]');}
 // Also hide URL userinfo and common GitHub token formats in server output.
 message=message.replace(/(https?:\/\/)[^/\s@]+@/gi,'$1[REDACTED]@').replace(/\b(?:gh[pousr]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+)\b/g,'[REDACTED]').replace(/(authorization:\s*(?:basic|bearer)\s+)\S+/gi,'$1[REDACTED]');
 return message.trim().slice(0,8000);
}
async function copySourceBlobs(sourceGit,destinationGit,entries,packPrefix){
 const ids=[...new Set([...entries.values()].filter(e=>['100644','100755'].includes(e.mode)).map(e=>e.sha))];
 if(!ids.length)return 0;
 if(ids.some(sha=>!SHA.test(sha)))throw Error('Invalid source blob identity.');
 const inspect=async()=>String(await destinationGit(['cat-file','--batch-check=%(objectname) %(objecttype)'],{},ids.join('\n')+'\n')).trim().split(/\r?\n/);
 const missing=rows=>{
  if(rows.length!==ids.length)throw Error('Destination blob inventory mismatch.');
  return ids.filter((sha,i)=>{if(rows[i]===sha+' blob')return false;if(rows[i]===sha+' missing')return true;throw Error('Unexpected destination object type: '+sha);});
 };
 const pending=missing(await inspect());
 if(pending.length){
  // Git writes a self-contained pack of explicitly named blobs, not commits or trees.
  await sourceGit(['pack-objects','--no-reuse-delta','--no-reuse-object',packPrefix],pending.join('\n')+'\n');
  if(missing(await inspect()).length)throw Error('Destination file copy verification failed.');
 }
 return pending.length;
}
async function transferAll({sourceUrl,destinationUrl,sourcePat,destPat,folder,checkpoint={},save=async()=>{},signal,copilotContributed=false,onProgress=async()=>{},onRows=async()=>{},onDiagnostic=async()=>{}}){
 const source=githubUrl(sourceUrl),destination=githubUrl(destinationUrl);
 if(source.name.toLowerCase()===destination.name.toLowerCase())throw Error('Repositories must differ.');
 const tokens=[sourcePat,destPat],sa=patEnvironment(sourcePat),da=patEnvironment(destPat);
 const rows=Object.assign(Object.create(null),checkpoint&&typeof checkpoint==='object'?checkpoint:{});
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-branch-batch-'));
 const sourceDir=path.join(temp,'source'),destinationDir=path.join(temp,'destination');
 // Get the user's configured commit identity before isolating Git configuration.
 const identity=async key=>String((await exec('git',['config','--get',key],{cwd:folder,windowsHide:true,timeout:10000})).stdout).trim();
 try{
  const name=await identity('user.name').catch(()=>''),email=await identity('user.email').catch(()=>'');
  if(!name||!email||/[\r\n<>]/.test(name)||/[\r\n<>]/.test(email))throw Error('Configure Git user.name and user.email before transferring branches.');
  const empty=path.join(temp,'empty-config');await fs.writeFile(empty,'');
  await fs.mkdir(sourceDir);await fs.mkdir(destinationDir);
  const env={...process.env};
  for(const key of Object.keys(env))if(/^(?:GIT_|GCM_|GH_TOKEN$|GITHUB_TOKEN$|COPILOT_GITHUB_TOKEN$)/i.test(key))delete env[key];
  Object.assign(env,{GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:empty,GIT_TERMINAL_PROMPT:'0',GCM_INTERACTIVE:'Never',GIT_AUTHOR_NAME:name,GIT_AUTHOR_EMAIL:email,GIT_COMMITTER_NAME:name,GIT_COMMITTER_EMAIL:email});
  let activeBranch='',stage='Initialize';
  const diagnostic=async(message,level='INFO')=>onDiagnostic({branch:activeBranch,stage,level,message});
  const git=async(args,auth={},input=null,cwd=auth===sa?sourceDir:destinationDir)=>{
   if(auth===sa&&(!['fetch','ls-remote'].includes(args[0])||!args.includes(source.url)||cwd!==sourceDir))throw Error('Source repository is read-only.');
   if(auth===da&&(!args.includes(destination.url)||cwd!==destinationDir))throw Error('Destination credential/repository mismatch.');
   const started=Date.now();
   const operation=args[0]+(auth===sa?' [source]':auth===da?' [destination]':' [local]');
   try{
    const child=exec('git',args,{cwd,env:{...env,...auth},encoding:'utf8',windowsHide:true,timeout:240000,maxBuffer:32*1024*1024});
    if(input!==null){child.child.stdin.on('error',()=>{});child.child.stdin.end(input);}
    else child.child.stdin.end();
    const result=await child;
    // Git stdout may contain source commit text; do not log it.
    if(['fetch','push','ls-remote','commit-tree'].includes(args[0]))await diagnostic('git '+operation+' succeeded in '+(Date.now()-started)+' ms');
    return result.stdout;
   }catch(error){const reason='git '+operation+': '+redact(error,tokens);await diagnostic(reason,'ERROR');throw Error(reason);}
  };
  const sourceGit=(args,input=null)=>git(args,{},input,sourceDir);
  await sourceGit(['init','--bare','--quiet','.']);
  await git(['init','--bare','--quiet','.']);
  await diagnostic('Isolated local source and destination repositories initialized. Source network operations are read-only.');
  const heads=async(repo,auth)=>parseHeads(await git(['ls-remote','--heads','--',repo.url],auth));
  const remoteHead=async(repo,auth,branch)=>(parseHeads(await git(['ls-remote','--heads','--',repo.url,'refs/heads/'+branch],auth))).get(branch)||'';
  stage='Discover source branches';
  const snapshot=await heads(source,sa),branches=branchList(snapshot);
  let completed=0,failed=0,unchanged=0,blocked=false;
  const progress=async(message)=>onProgress(completed+'/'+branches.length+' completed · '+failed+' failed · '+message);
  const current=Object.create(null);
  for(const branch of branches){
   const old=rows[branch];
   current[branch]={...old,sourceSha:snapshot.get(branch),status:old?.sourceSha===snapshot.get(branch)?old.status:'Queued',stage:old?.sourceSha===snapshot.get(branch)?old.stage||'':'Pending',reason:old?.sourceSha===snapshot.get(branch)?old.reason||'':''};
  }
  const showRows=()=>onRows(Object.fromEntries(branches.map(branch=>[branch,current[branch]])));
  const put=async(branch,value)=>{rows[branch]=value;current[branch]=value;await save(rows);await showRows();};
  const step=async(value)=>{stage=value;if(activeBranch){current[activeBranch]={...current[activeBranch],status:'In Progress',stage,reason:''};await showRows();}await diagnostic(value);};
  await showRows();
  await progress('Discovered '+branches.length+' non-main branches.');
  // Base for missing branches: destination default branch as it existed at the start,
  // or an independent root commit when the destination has no branches.
  await step('Discover destination branches');
  const initialDest=await heads(destination,da);
  let defaultBase='';
  if(initialDest.size){
   const info=await git(['ls-remote','--symref','--',destination.url,'HEAD'],da);
   const match=/^ref: refs\/heads\/(.+)\tHEAD$/m.exec(info);
   if(!match||!initialDest.has(match[1]))throw Error('Destination default branch is unavailable; configure it before migration.');
   defaultBase=initialDest.get(match[1]);
   await git(['fetch','--quiet','--no-tags','--depth=1',destination.url,'+refs/heads/'+match[1]+':refs/atgv/base'],da);
   if((await git(['rev-parse','refs/atgv/base'])).trim()!==defaultBase)throw Error('Destination base changed during discovery.');
  }
  for(const branch of branches){
   if(signal?.aborted)break;
   let sourceSha=snapshot.get(branch),expected='';activeBranch=branch;
   try{
    await step('Validate branch');
    if(isMain(branch))throw Error('main is excluded.');
    await git(['check-ref-format','refs/heads/'+branch]);
    await step('Fetch source branch');
    await progress(branch+' · fetching source and destination');
    // Fetch exactly the pinned remote tips. Local refs are not destination refs.
    await git(['fetch','--quiet','--no-tags','--depth=1',source.url,'+refs/heads/'+branch+':refs/atgv/source'],sa);
    if((await sourceGit(['rev-parse','refs/atgv/source'])).trim()!==sourceSha)throw Error('Source branch changed during discovery; resume to refresh.');
    await step('Read destination branch');
    expected=await remoteHead(destination,da,branch);
    const old=rows[branch];
    if(old?.sourceSha===sourceSha&&old.destinationSha===expected&&expected&&old.status==='Completed'&&old.copilotContributed===copilotContributed){
     current[branch]={...old,status:'Completed',stage:'Checkpoint verified',reason:''};await showRows();
     completed++;unchanged++;await progress(branch+' · checkpoint verified');continue;
    }
    if(expected){
     await step('Fetch destination branch');
     await git(['fetch','--quiet','--no-tags','--depth=1',destination.url,'+refs/heads/'+branch+':refs/atgv/destination'],da);
     if((await git(['rev-parse','refs/atgv/destination'])).trim()!==expected)throw Error('Destination branch advanced; resume to retry.');
    }
    await step('Build and verify file tree');
    const parent=expected||defaultBase;
    const src=parseTreeEntries(await sourceGit(['ls-tree','-r','-z',sourceSha]));
    const dst=parent?parseTreeEntries(await git(['ls-tree','-r','-z',parent])):new Map();
    const entries=selectedTree(src,dst);
    await step('Copy source files to local destination');
    const eligibleSource=new Map([...src].filter(([file])=>isAllowedPath(file)));
    const copied=await copySourceBlobs(sourceGit,git,eligibleSource,path.join(destinationDir,'objects','pack','pack'));
    await diagnostic('Verified destination file copy: '+copied+' new file blobs; source Git history and credentials not copied.');
    await step('Build and verify destination file tree');
    // An empty temporary index avoids source history, checkout filters and executable hooks.
    await git(['read-tree','--empty']);
    if(entries.size)await git(['update-index','-z','--index-info'],{},[...entries].map(([file,e])=>e.mode+' '+e.sha+'\t'+file+'\0').join(''));
    const tree=(await git(['write-tree'])).trim();
    const actual=parseTreeEntries(await git(['ls-tree','-r','-z',tree]));
    if(actual.size!==entries.size||[...entries].some(([file,e])=>actual.get(file)?.sha!==e.sha||actual.get(file)?.mode!==e.mode))throw Error('Destination snapshot verification failed.');
    const parentTree=parent?(await git(['rev-parse',parent+'^{tree}'])).trim():'';
    let commit=expected;
    if(expected&&tree===parentTree){
     if(await remoteHead(source,sa,branch)!==sourceSha||await remoteHead(destination,da,branch)!==expected)throw Error('Remote changed during verification.');
     await put(branch,{sourceSha,destinationSha:expected,status:'Completed',stage:'Unchanged',reason:'',updatedAt:new Date().toISOString(),copilotContributed});completed++;unchanged++;await progress(branch+' · unchanged');continue;
    }
    await step('Check destination upload size');
    await pushGuard.checkSizes(git,tree,parent,message=>diagnostic(message));
    await step('Create destination commit');
    const message=sourceCopyMessage('Migrate branch '+branch,source.name,branch,sourceSha,copilotContributed||hasCopilotTrailer(await sourceGit(['log','-1','--format=%B',sourceSha])));
    commit=(await git(['commit-tree',tree,...(parent?['-p',parent]:[]),'-F','-'],{},message+'\n')).trim();
    if(!SHA.test(commit)||(await git(['rev-parse',commit+'^{tree}'])).trim()!==tree||(await git(['log','-1','--format=%B',commit])).trim()!==message)throw Error('New commit verification failed.');
    const parents=(await git(['cat-file','-p',commit])).split('\n').filter(s=>s.startsWith('parent '));
    if(parents.length!==(parent?1:0)||(parent&&parents[0]!=='parent '+parent))throw Error('Destination-only parent verification failed.');
    if(signal?.aborted){current[branch]={...current[branch],status:'Paused',stage:'Stopped before push'};await showRows();break;}
    await step('Verify remote heads before push');
    if(await remoteHead(source,sa,branch)!==sourceSha||await remoteHead(destination,da,branch)!==expected)throw Error('Remote changed before push; resume to retry.');
    // No force update: lease additionally protects new-branch creation and exact expected parent.
    if(isMain(branch))throw Error('main is excluded.');
    await step('Push destination branch');
    await pushGuard.publish({git:args=>git(args,da),args:['push','--no-follow-tags','--force-with-lease=refs/heads/'+branch+':'+expected,destination.url,commit+':refs/heads/'+branch],readRemote:()=>remoteHead(destination,da,branch),expected,commit,log:message=>diagnostic(message),check:()=>{if(signal?.aborted)throw Error('Stopped by user before push.');}});
    await step('Verify destination push');
    if(await remoteHead(destination,da,branch)!==commit)throw Error('Destination push could not be verified.');
    await put(branch,{sourceSha,destinationSha:commit,status:'Completed',stage:'Push verified',reason:'',updatedAt:new Date().toISOString(),copilotContributed});completed++;await progress(branch+' · pushed '+commit.slice(0,12));
   }catch(error){
    failed++;const reason=redact(error,tokens);
    await put(branch,{sourceSha,destinationSha:expected,status:'Error',stage,reason,updatedAt:new Date().toISOString(),copilotContributed});
    await diagnostic(reason,'ERROR');await progress(branch+' · '+stage+' · '+reason);
    if(error.code==='ATGV_DESTINATION_HTTP_403'||pushGuard.forbidden(error)){blocked=true;await progress('Paused remaining branches after destination HTTP 403. Replace/authorize the Destination PAT or resolve proxy restrictions, then Resume. Completed checkpoints retained.');break;}
   }
  }
  const stopped=!!signal?.aborted||blocked;
  const message=(stopped?'Stopped. ':'Finished. ')+completed+'/'+branches.length+' branches verified ('+unchanged+' unchanged/checkpointed), '+failed+' failed. main excluded. Resume to retry or refresh.';
  return {completed,failed,unchanged,stopped,message};
 }finally{await fs.rm(temp,{recursive:true,force:true});}
}
module.exports={transferAll,parseHeads,branchList,selectedTree,redact,copySourceBlobs};
