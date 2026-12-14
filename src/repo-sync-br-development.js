'use strict';
// Project BR development uses an isolated bare object database. No project
// scripts, checkout hooks, source writes or automatic PR merge are performed.
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const exec=require('node:util').promisify(require('node:child_process').execFile);
const sync=require('./repo-sync-pr'),api=require('./repo-sync-github-api'),{redact}=require('./repo-sync-branch-batch');
const pushGuard=require('./repo-sync-push-guard');
const SHA=/^[a-f0-9]{40}$/,BR=/^BR-\d{1,6}$/;
const secret=/PRIVATE KEY|(?:github_pat_|gh[pousr]_|sk-)[A-Za-z0-9_-]{20,}|(?:password|api[_-]?key|client[_-]?secret|access[_-]?token)\s*[:=]\s*['"][^'"]+/i;
function allowed(name){
 return typeof name==='string'&&sync.isAllowedPath(name)&&/^[A-Za-z0-9_./-]{1,210}$/.test(name)&&name.split('/').every(s=>s&&!s.startsWith('.')&&!/^(?:design|artifacts|dist|build|coverage|node_modules|vendor|tests?|__tests__|scripts|fixtures|e2e|secrets?|credentials?|private)$/i.test(s))&&
 !/(?:^|\/)(?:[^/]*(?:config|lock|test|spec|secret|credential|migration)[^/]*|package\.json)$/i.test(name)&&/\.(?:[cm]?[jt]sx?|css|scss|html|vue|svelte|py|java|cs|php|go|rs|sql)$/i.test(name);
}
function json(raw){return JSON.parse(String(raw||'').trim().replace(/^\x60\x60\x60(?:json)?\s*/i,'').replace(/\s*\x60\x60\x60$/,''));}
function manifest(raw,destination,provided){
 const value=json(raw);
 if(!value||!Array.isArray(value.files)||value.files.length>32||typeof value.summary!=='string'||!value.summary.trim())throw Error('Invalid AI implementation manifest.');
 const seen=new Set();let bytes=0;
 for(const file of value.files){
  if(!allowed(file.path)||seen.has(file.path.toLowerCase())||typeof file.content!=='string'||file.content.includes('\0')||secret.test(file.content))throw Error('Unsafe or duplicate generated source path/content.');
  seen.add(file.path.toLowerCase());bytes+=Buffer.byteLength(file.content);
  if(bytes>1024*1024||Buffer.byteLength(file.content)>220000)throw Error('Generated source exceeds review limits.');
  if(destination.has(file.path)&&(!provided.has(file.path)||!['100644','100755'].includes(destination.get(file.path).mode)))throw Error('Existing destination file not supplied in full: '+file.path);
  for(const existing of destination.keys())if(existing!==file.path&&(existing.toLowerCase()===file.path.toLowerCase()||existing.toLowerCase().startsWith(file.path.toLowerCase()+'/')||file.path.toLowerCase().startsWith(existing.toLowerCase()+'/')))throw Error('Generated path conflicts with destination tree: '+file.path);
 }
 return value;
}
const hash=v=>crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');
async function run({source,destination,sourcePat,destPat,folder,ids,readRequirement,generate,signal,progress=async()=>{}}){
 const tokens=[sourcePat,destPat],sa=sync.patEnvironment(sourcePat),da=sync.patEnvironment(destPat);
 if(source.name.toLowerCase()===destination.name.toLowerCase())throw Error('Repositories must differ.');
 const check=()=>{if(signal?.aborted)throw Error('Stopped by user.');};
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-project-br-'));
 let done=0,failed=0,unchanged=0,blocked=false;
 try{
  const env={...process.env};for(const key of Object.keys(env))if(/^GIT_/i.test(key))delete env[key];
  const empty=path.join(temp,'empty-config');await fs.writeFile(empty,'');
  const identity=async key=>(await exec('git',['config','--get',key],{cwd:folder,timeout:10000,windowsHide:true})).stdout.trim();
  const name=await identity('user.name'),email=await identity('user.email');
  if(!name||!email||/[\r\n<>]/.test(name+email))throw Error('Configure Git user.name and user.email.');
  Object.assign(env,{GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:empty,GIT_TERMINAL_PROMPT:'0',GCM_INTERACTIVE:'Never',GIT_AUTHOR_NAME:name,GIT_AUTHOR_EMAIL:email,GIT_COMMITTER_NAME:name,GIT_COMMITTER_EMAIL:email});
  const git=async(args,auth={})=>{check();try{return (await exec('git',args,{cwd:temp,env:{...env,...auth},encoding:'utf8',maxBuffer:32*1024*1024,timeout:240000,windowsHide:true})).stdout;}catch(error){throw Error('git '+args[0]+': '+redact(error,tokens));}};
  await git(['init','--bare','--quiet','.']);
  const remote=async(repo,auth,branch)=>{
   const raw=await git(['ls-remote','--heads','--',repo.url,'refs/heads/'+branch],auth);
   if(!raw.trim())return '';
   const [sha,ref]=raw.trim().split('\t');
   if(!SHA.test(sha)||ref!=='refs/heads/'+branch)throw Error('Invalid remote branch response.');
   return sha;
  };
  const fetch=async(repo,auth,branch,ref)=>{
   const before=await remote(repo,auth,branch);if(!before)return '';
   await git(['fetch','--quiet','--no-tags','--depth=1',repo.url,'+refs/heads/'+branch+':refs/atgv/'+ref],auth);
   if((await git(['rev-parse','refs/atgv/'+ref])).trim()!==before||await remote(repo,auth,branch)!==before)throw Error('Remote changed during fetch; retry.');
   return before;
  };
  const tree=async sha=>sync.parseTreeEntries(await git(['ls-tree','-r','-z',sha]));
  const read=async(map,name)=>{
   const entry=map.get(name);if(!entry||!allowed(name)||!['100644','100755'].includes(entry.mode))return null;
   if(Number(await git(['cat-file','-s',entry.sha]))>220000)return null;
   const value=await git(['cat-file','blob',entry.sha]);
   return value.includes('\0')||value.includes('\ufffd')||secret.test(value)?null:value;
  };
  await api.getRepository(destination,destPat);
  for(const id of ids){
   if(signal?.aborted)break;
   try{
    if(!BR.test(id))throw Error('Invalid published BR identity.');
    await progress(id+' · Study approved BR and mapped Jira items');
    const requirements=await readRequirement(id);check();
    if(!requirements?.requirements||!requirements.items?.length||requirements.brId!==id)throw Error('Published BR or Jira evidence missing.');
    if(secret.test(JSON.stringify(requirements)))throw Error('Requirements contain potential credentials; review before sending to AI.');
    if(Buffer.byteLength(JSON.stringify(requirements))>180000)throw Error('BR/Jira scope exceeds the safe AI input budget; split requirements.');
    const sourceSha=await fetch(source,sa,id,'source');if(!sourceSha)throw Error('Source BR branch does not exist; transfer or provision it first.');
    const dev=await fetch(destination,da,'development','development');if(!dev)throw Error('Destination development branch is missing.');
    const expected=await fetch(destination,da,id,'destination'),base=expected||dev;
    const key=hash({requirements,sourceSha});
    const prior=(await git(['log','-1','--format=%B',base])).trim();
    const openPr=async()=>{
     const existing=await api.findOpenPr(destination,destPat,{branch:id,base:'development'});
     if(existing)return existing;
     return api.createPr(destination,destPat,{branch:id,base:'development',title:id+' — Implement published BR and Jira requirements',body:'ATGV Workspace requirement-driven update.\n\nJira: '+requirements.items.map(x=>x.key).join(', ').slice(0,3000)+'\nSource commit: '+sourceSha+'\n\nNo project tests or build executed. Review implementation and required checks before merging.'});
    };
    if(expected&&prior.split(/\r?\n/).includes('ATGV-Requirement-Study: '+key)){
     const url=await openPr();done++;await progress(id+' · Resumed existing commit / PR: '+url);continue;
    }
    const src=await tree(sourceSha),dst=await tree(base);
    const paths=[...new Set([...dst.keys(),...src.keys()])].filter(allowed).sort();
    if(paths.length>5000)throw Error('Repository source inventory exceeds review limit; narrow project.');
    const selection=await generate({phase:'select',context:{requirements,paths},signal});
    const selected=json(selection.raw).paths;
    if(!Array.isArray(selected)||selected.length>40||selected.some(p=>!paths.includes(p)))throw Error('AI selected invalid source paths.');
    const supplied=new Set(),files=[];let budget=180000;
    for(const name of new Set(selected)){
     for(const [side,map] of [['destination',dst],['source',src]]){
      const content=await read(map,name);if(content===null||Buffer.byteLength(content)>budget)continue;
      budget-=Buffer.byteLength(content);files.push({side,path:name,content});if(side==='destination')supplied.add(name);
     }
    }
    if(!files.length)throw Error('No eligible full source files available to study.');
    await progress(id+' · Develop against destination '+base.slice(0,12)+' using '+files.length+' full source references');
    const answer=await generate({phase:'implement',context:{requirements,paths,files,sourceSha,destinationSha:base},signal});check();
    const output=manifest(answer.raw,dst,supplied);
    if(!output.files.length){unchanged++;await progress(id+' · AI proposed no changes; manual acceptance review required. No commit or PR created.');continue;}
    await git(['read-tree',base]);
    for(const file of output.files){
     const blob=path.join(temp,crypto.randomUUID());await fs.writeFile(blob,file.content,{flag:'wx'});
     const sha=(await git(['hash-object','-w','--no-filters',blob])).trim();await fs.rm(blob,{force:true});
     await git(['update-index','--add','--cacheinfo',dst.get(file.path)?.mode||'100644',sha,file.path]);
    }
    const nextTree=(await git(['write-tree'])).trim(),oldTree=(await git(['rev-parse',base+'^{tree}'])).trim();
    if(nextTree===oldTree){unchanged++;await progress(id+' · No code difference. No commit or PR created.');continue;}
    const refreshed=await readRequirement(id);if(hash({requirements:refreshed,sourceSha})!==key)throw Error('BR or Jira changed during development; retry against current requirements.');
    if(await remote(source,sa,id)!==sourceSha||await remote(destination,da,id)!==expected||!expected&&await remote(destination,da,'development')!==dev)throw Error('Remote changed during development; retry against latest commits.');
    await pushGuard.checkSizes(git,nextTree,base,message=>progress(id+' · '+message));
    const message=id+' implement published BR and Jira items\n\nATGV-Requirement-Study: '+key+'\nSource-commit: '+sourceSha+'\nJira: '+requirements.items.map(x=>x.key).join(', ')+(answer.copilot?'\n\nCo-authored-by: Copilot <copilot@github.com>':'\n\nAI-assisted-by: configured AI service');
    const commit=(await git(['commit-tree',nextTree,'-p',base,'-m',message])).trim();
    if(!SHA.test(commit)||(await git(['show','-s','--format=%P',commit])).trim()!==base)throw Error('Destination commit verification failed.');
    check();await pushGuard.publish({git:args=>git(args,da),args:['push','--no-follow-tags','--force-with-lease=refs/heads/'+id+':'+expected,destination.url,commit+':refs/heads/'+id],readRemote:()=>remote(destination,da,id),expected,commit,check,log:message=>progress(id+' · '+message)});
    if(await remote(destination,da,id)!==commit)throw Error('Commit push could not be verified; refresh branch.');
    await progress(id+' · Committed '+commit.slice(0,12)+'; creating PR into development');
    check();const url=await openPr();done++;await progress(id+' · PR '+url);
   }catch(error){if(signal?.aborted)break;failed++;await progress(id+' · ERROR: '+redact(error,tokens));if(error.code==='ATGV_DESTINATION_HTTP_403'||pushGuard.forbidden(error)){blocked=true;await progress('Paused remaining BRs after destination HTTP 403. Resolve access and resume.');break;}}
  }
  return {failed,stopped:!!signal?.aborted||blocked,message:(signal?.aborted||blocked?'Stopped. ':'Finished. ')+done+' PRs created/reused, '+unchanged+' no-change proposals, '+failed+' failed. No tests executed; PR review required.'};
 }finally{await fs.rm(temp,{recursive:true,force:true});}
}
module.exports={run,allowed,manifest};
