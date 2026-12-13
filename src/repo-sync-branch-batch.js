'use strict';
// Entire-tree, destination-native branch migration. No worktree checkout, source writes,
// source ancestry, PR, or dependency execution. Only destination refs are pushed.
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const exec=promisify(execFile);
const {githubUrl,patEnvironment,isAllowedPath,parseTreeEntries,sourceCopyMessage,hasCopilotTrailer}=require('./repo-sync-pr');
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
function redact(error,tokens){
 let message=String(error?.stderr||error?.message||error);
 for(const token of tokens)if(token){message=message.split(token).join('[REDACTED]');message=message.split(Buffer.from('x-access-token:'+token).toString('base64')).join('[REDACTED]');}
 return message.trim().slice(0,550);
}
async function transferAll({sourceUrl,destinationUrl,sourcePat,destPat,folder,checkpoint={},save=async()=>{},signal,copilotContributed=false,onProgress=async()=>{}}){
 const source=githubUrl(sourceUrl),destination=githubUrl(destinationUrl);
 if(source.name.toLowerCase()===destination.name.toLowerCase())throw Error('Repositories must differ.');
 const tokens=[sourcePat,destPat],sa=patEnvironment(sourcePat),da=patEnvironment(destPat);
 const rows=Object.assign(Object.create(null),checkpoint&&typeof checkpoint==='object'?checkpoint:{});
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-branch-batch-'));
 // Get the user's configured commit identity before isolating Git configuration.
 const identity=async key=>String((await exec('git',['config','--get',key],{cwd:folder,windowsHide:true,timeout:10000})).stdout).trim();
 try{
  const name=await identity('user.name').catch(()=>''),email=await identity('user.email').catch(()=>'');
  if(!name||!email||/[\r\n<>]/.test(name)||/[\r\n<>]/.test(email))throw Error('Configure Git user.name and user.email before transferring branches.');
  const empty=path.join(temp,'empty-config');await fs.writeFile(empty,'');
  const env={...process.env};
  for(const key of Object.keys(env))if(/^GIT_/i.test(key))delete env[key];
  Object.assign(env,{GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:empty,GIT_TERMINAL_PROMPT:'0',GCM_INTERACTIVE:'Never',GIT_AUTHOR_NAME:name,GIT_AUTHOR_EMAIL:email,GIT_COMMITTER_NAME:name,GIT_COMMITTER_EMAIL:email});
  const git=async(args,auth={},input=null)=>{
   try{
    const child=exec('git',args,{cwd:temp,env:{...env,...auth},encoding:'utf8',windowsHide:true,timeout:240000,maxBuffer:32*1024*1024});
    if(input!==null){child.child.stdin.on('error',()=>{});child.child.stdin.end(input);}
    else child.child.stdin.end();
    return (await child).stdout;
   }catch(error){throw Error('git '+args[0]+': '+redact(error,tokens));}
  };
  await git(['init','--bare','--quiet','.']);
  const heads=async(repo,auth)=>parseHeads(await git(['ls-remote','--heads','--',repo.url],auth));
  const remoteHead=async(repo,auth,branch)=>(parseHeads(await git(['ls-remote','--heads','--',repo.url,'refs/heads/'+branch],auth))).get(branch)||'';
  const snapshot=await heads(source,sa),branches=branchList(snapshot);
  let completed=0,failed=0,unchanged=0;
  const progress=async(message)=>onProgress(completed+'/'+branches.length+' completed · '+failed+' failed · '+message);
  const put=async(branch,value)=>{rows[branch]=value;await save(rows);};
  await progress('Discovered '+branches.length+' non-main branches.');
  // Base for missing branches: destination default branch as it existed at the start,
  // or an independent root commit when the destination has no branches.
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
   let sourceSha=snapshot.get(branch),expected='';
   try{
    if(isMain(branch))throw Error('main is excluded.');
    await git(['check-ref-format','refs/heads/'+branch]);
    await progress(branch+' · fetching source and destination');
    // Fetch exactly the pinned remote tips. Local refs are not destination refs.
    await git(['fetch','--quiet','--no-tags','--depth=1',source.url,'+refs/heads/'+branch+':refs/atgv/source'],sa);
    if((await git(['rev-parse','refs/atgv/source'])).trim()!==sourceSha)throw Error('Source branch changed during discovery; resume to refresh.');
    expected=await remoteHead(destination,da,branch);
    const old=rows[branch];
    if(old?.sourceSha===sourceSha&&old.destinationSha===expected&&expected&&old.status==='Completed'&&old.copilotContributed===copilotContributed){
     completed++;unchanged++;await progress(branch+' · checkpoint verified');continue;
    }
    if(expected){
     await git(['fetch','--quiet','--no-tags','--depth=1',destination.url,'+refs/heads/'+branch+':refs/atgv/destination'],da);
     if((await git(['rev-parse','refs/atgv/destination'])).trim()!==expected)throw Error('Destination branch advanced; resume to retry.');
    }
    const parent=expected||defaultBase;
    const src=parseTreeEntries(await git(['ls-tree','-r','-z',sourceSha]));
    const dst=parent?parseTreeEntries(await git(['ls-tree','-r','-z',parent])):new Map();
    const entries=selectedTree(src,dst);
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
     await put(branch,{sourceSha,destinationSha:expected,status:'Completed',copilotContributed});completed++;unchanged++;await progress(branch+' · unchanged');continue;
    }
    const message=sourceCopyMessage('Migrate branch '+branch,source.name,branch,sourceSha,copilotContributed||hasCopilotTrailer(await git(['log','-1','--format=%B',sourceSha])));
    commit=(await git(['commit-tree',tree,...(parent?['-p',parent]:[]),'-F','-'],{},message+'\n')).trim();
    if(!SHA.test(commit)||(await git(['rev-parse',commit+'^{tree}'])).trim()!==tree||(await git(['log','-1','--format=%B',commit])).trim()!==message)throw Error('New commit verification failed.');
    const parents=(await git(['cat-file','-p',commit])).split('\n').filter(s=>s.startsWith('parent '));
    if(parents.length!==(parent?1:0)||(parent&&parents[0]!=='parent '+parent))throw Error('Destination-only parent verification failed.');
    if(signal?.aborted)break;
    if(await remoteHead(source,sa,branch)!==sourceSha||await remoteHead(destination,da,branch)!==expected)throw Error('Remote changed before push; resume to retry.');
    // No force update: lease additionally protects new-branch creation and exact expected parent.
    if(isMain(branch))throw Error('main is excluded.');
    await git(['push','--no-follow-tags','--force-with-lease=refs/heads/'+branch+':'+expected,destination.url,commit+':refs/heads/'+branch],da);
    if(await remoteHead(destination,da,branch)!==commit)throw Error('Destination push could not be verified.');
    await put(branch,{sourceSha,destinationSha:commit,status:'Completed',copilotContributed});completed++;await progress(branch+' · pushed '+commit.slice(0,12));
   }catch(error){
    failed++;const reason=redact(error,tokens);await put(branch,{sourceSha,destinationSha:expected,status:'Error',reason,copilotContributed});await progress(branch+' · '+reason);
   }
  }
  const stopped=!!signal?.aborted;
  const message=(stopped?'Stopped. ':'Finished. ')+completed+'/'+branches.length+' branches verified ('+unchanged+' unchanged/checkpointed), '+failed+' failed. main excluded. Resume to retry or refresh.';
  return {completed,failed,unchanged,stopped,message};
 }finally{await fs.rm(temp,{recursive:true,force:true});}
}
module.exports={transferAll,parseHeads,branchList,selectedTree};
