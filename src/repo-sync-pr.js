'use strict';
// Repo A selected branch -> Repo B Git checkout, using independent PATs for each repository.
// GitHub credentials are supplied only through subprocess environments, never Git URLs or command arguments.
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const crypto=require('node:crypto');
const {execFile,spawn}=require('node:child_process');
const {createWriteStream}=require('node:fs');
const {pipeline}=require('node:stream/promises');
const {promisify}=require('node:util');
const githubApiDefault=require('./repo-sync-github-api');
const exec=promisify(execFile);
const MAX_FILES=6000,MAX_BYTES=100*1024*1024,MAX_SINGLE_FILE=20*1024*1024;
// Release artifact limits are separate from tracked Git source files.
const MAX_SOURCE_FILE=100*1024*1024;
function assertSourceFileSize(size,rel){
 if(!Number.isSafeInteger(size)||size<0)throw Error('Invalid source file size: '+rel);
 if(size>MAX_SOURCE_FILE)throw Error('Source file exceeds GitHub regular Git limit of 100 MiB: '+rel+' ('+size+' bytes). Use Git LFS for larger files; LFS object migration is separate.');
}
const OWNER=/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const REPO=/^[A-Za-z0-9_.-]{1,100}$/;
const BASE=/^[A-Za-z0-9][A-Za-z0-9._/-]{0,110}$/;
function githubUrl(value,{origin=false}={}){
 const raw=String(value||'').trim();
 let match=/^https:\/\/github\.com\/([^/?#\s]+)\/([^/?#\s]+?)\/?$/i.exec(raw);
 if(!match&&origin)match=/^(?:git@github\.com:|ssh:\/\/git@github\.com\/)([^/\s]+)\/([^/\s]+)$/i.exec(raw);
 if(!match)throw Error('Expected a GitHub repository URL: https://github.com/OWNER/REPO');
 const owner=match[1],repo=match[2].replace(/\.git$/i,'');
 if(!OWNER.test(owner)||!REPO.test(repo)||repo==='.'||repo==='..')throw Error('Invalid GitHub repository owner or name.');
 return {owner,repo,name:owner+'/'+repo,url:'https://github.com/'+owner+'/'+repo+'.git'};
}
function baseName(input){
 const name=String(input||'').trim();
 if(!BASE.test(name)||name.includes('..')||name.includes('//')||name.endsWith('/')||name.includes('@{'))throw Error('Invalid destination PR base branch.');
 return name;
}
function scopeName(input){
 const value=String(input||'.').trim().replace(/\\/g,'/');
 if(!value||value==='.')return '.';
 if(value.length>280||value.startsWith('/')||/^[A-Za-z]:/.test(value)||value.includes('\0'))throw Error('Copy scope must be a short relative path.');
 const segments=value.split('/');
 if(segments.some(s=>!s||s==='.'||s==='..'||s.includes(':')))throw Error('Copy scope cannot contain parent traversal or unsafe segments.');
 if(!isAllowedPath(value))throw Error('Copy scope includes protected Git, credential or generated paths.');
 return value;
}
const BLOCKED_DIRS=new Set(['.git','.github','node_modules','dist','build','coverage','.atgv','.venv','venv','.next','.cache','tmp','temp']);
const BLOCKED_FILES=new Set(['action.yml','action.yaml','.env','.npmrc','.pypirc','id_rsa','id_ed25519','credentials.json']);
function isAllowedPath(relative){
 const segments=String(relative||'').replace(/\\/g,'/').split('/');
 if(segments.some(s=>!s||s==='.'||s==='..'||BLOCKED_DIRS.has(s.toLowerCase())))return false;
 const lower=segments.map(s=>s.toLowerCase()),name=lower[lower.length-1];
 if(lower[0]==='release-artifacts')return false;
 if(BLOCKED_FILES.has(name)||name.startsWith('.env.')||/\.(?:pem|key|p12|pfx|jks|keystore)$/i.test(name))return false;
 return true;
}
// Prefer the actual Repo A commit intent. File names are a factual fallback
// for generic upstream messages such as "Sync tech-stacks-skills from main".
function commitSubject(message){
 const line=String(message||'').split(/\r?\n/).map(x=>x.trim()).find(Boolean)||'';
 return cleanAiField(line,110).replace(/\s+/g,' ');
}
function actionText(message){
 return commitSubject(message).replace(/^(?:feat|fix|docs|chore|ci|refactor|test|perf|build|style|revert)(?:\([^)]+\))?!?:\s*/i,'').trim();
}
function genericMessage(message){
 const value=actionText(message).toLowerCase().replace(/[-_]+/g,' ').replace(/\s+/g,' ').trim();
 return !value||value.length<6||
  /^(?:sync|copy|import|pull|merge)(?:\s+.+)?\s+from\s+(?:main|master|develop|dev|[a-z0-9./-]+)$/.test(value)||
  /^(?:sync|update|copy|import|pull|refresh)(?:\s+(?:the\s+)?(?:latest\s+)?(?:repo|repository|files|source|code|changes|updates|library|catalog|content|project|improvements))?$/.test(value)||
  /^(?:merge|rebase)\s+(?:branch|pull request)\b/.test(value)||
  /^(?:sync|copy|import)\b.*\b(?:via|using)\s+(?:ai|automation|repo sync)\b/.test(value)||
  /^(?:sync|copy|import)\b.*\b(?:improvements|updates|changes)$/.test(value)||
  /^(?:initial (?:commit|repo|repository)(?: .*)?|minor changes|misc changes|various updates)$/.test(value);
}
function pathsSummary(files=[]){
 const paths=[...new Set((Array.isArray(files)?files:[]).map(x=>String(x||'').trim()).filter(x=>x&&isAllowedPath(x)))].slice(0,2);
 return paths.length?'Update '+paths.join(' and '):'Update source files';
}
function meaningfulSubject(sourceMessage,files=[]){
 const subject=commitSubject(sourceMessage);
 return genericMessage(subject)?pathsSummary(files):subject;
}
function readableTitle(sourceMessage,files=[]){
 const text=actionText(meaningfulSubject(sourceMessage,files));
 return text?formatSubject(text):'Update source files';
}
function slugify(value){
 return String(value||'').normalize('NFKD').toLowerCase().replace(/[\u0300-\u036f]/g,'')
  .replace(/[^a-z0-9]+/g,'-').replace(/-+/g,'-').replace(/^-|-$/g,'');
}
// Identifies release-derived names while allowing changes to release functionality.
function releaseBasedName(value,{release=null,codeVersion='',branch=false}={}){
 const raw=String(value||'').trim();
 const subject=branch?raw:commitSubject(raw);
 if(branch&&/^(?:release|releases|version|versions|tag)\//i.test(subject))return true;
 if(/(?:^|[^a-z0-9])v?\d+\.\d+\.\d+(?=$|[^a-z0-9])/i.test(subject))return true;
 if(branch&&/(?:^|[-/])v?\d+[-.]\d+[-.]\d+(?=$|[-/])/i.test(subject))return true;
 const normalized=slugify(raw),subjectSlug=slugify(actionText(subject));
 const branchSlug=branch?slugify(raw.replace(/^[^/]+\//,'')):'';
 for(const id of [release?.tag,codeVersion]){
  const token=slugify(id);
  if(token&&('-'+normalized+'-').includes('-'+token+'-'))return true;
 }
 const title=slugify(release?.name);
 return !!title&&(subjectSlug===title||branchSlug===title||normalized===title);
}
// Chooses a factual source-change message when supplied metadata is release-derived.
function sourceChangeCommit(message,files=[],metadata={}){
 if(!releaseBasedName(message,metadata))return formatCommitMessage(message);
 const candidates=[branchType(message)+': '+pathsSummary(files),'chore: Update source files','chore: Synchronize reviewed code changes'];
 const safe=candidates.find(candidate=>!releaseBasedName(candidate,metadata));
 if(!safe)throw Error('Enter a source-change commit message without the release name or version.');
 return formatCommitMessage(safe);
}
// Use the actual code-change category, never the fact that two repos are
// being synchronized, to name destination review branches.
function branchType(sourceMessage=''){
 const subject=commitSubject(sourceMessage);
 const typed=/^(feat|fix|docs|chore|ci|refactor|test|perf|build|style|revert)(?:\([^)]+\))?!?:\s*/i.exec(subject);
 if(typed)return typed[1].toLowerCase();
 if(/^(?:fix|resolve|repair|correct|patch)\b/i.test(subject))return 'fix';
 if(/^(?:add|implement|introduce|create)\b/i.test(subject))return 'feat';
 if(/^(?:sync|mirror|import|copy|pull)\b/i.test(subject))return 'sync';
 return 'chore';
}
function branchName(repo,sha,sourceMessage='',files=[],metadata={}){
 const short=String(sha||'').slice(0,8).toLowerCase();
 if(!/^[a-f0-9]{8}$/.test(short))throw Error('Source commit SHA is required for Repo Sync naming.');
 const prefix=branchType(sourceMessage)+'/';
 const intent=sourceChangeCommit(meaningfulSubject(sourceMessage,files),files,metadata);
 const slug=slugify(actionText(intent))||'source-update';
 const room=110-prefix.length;
 const name=stripCommitHashSuffix(prefix+slug.slice(0,room).replace(/-$/,''),sha);
 const candidate=baseName(name===prefix?prefix+'source-update':name);
 if(!releaseBasedName(candidate,{...metadata,branch:true}))return candidate;
 const safe=[prefix+'source-update',prefix+'reviewed-code-changes'].find(value=>!releaseBasedName(value,{...metadata,branch:true}));
 if(!safe)throw Error('Enter a source-change branch name without the release name or version.');
 return baseName(safe);
}
// Strip a hash only from the final branch component; preserve meaningful numbers.
function stripCommitHashSuffix(value,sha=''){
 const branch=String(value||'').trim();
 const match=/-([a-f0-9]{7,40})$/i.exec(branch);
 if(!match)return branch;
 const part=match[1].toLowerCase(),revision=String(sha||'').toLowerCase();
 if((revision.length===40&&revision.startsWith(part))||
    (part.length>=7&&/[a-f]/.test(part)))return branch.slice(0,-match[0].length);
 return branch;
}
// Format prose without changing identifiers, paths, URLs, or the commit body.
function formatSubject(value){
 const raw=String(value||'').trim();
 const words={jira:'Jira',github:'GitHub',confluence:'Confluence',api:'API',sdlc:'SDLC',tdd:'TDD',ui:'UI',ux:'UX','ui/ux':'UI/UX',pr:'PR',vite:'Vite',react:'React',typescript:'TypeScript',javascript:'JavaScript','node.js':'Node.js',npm:'npm',vsix:'VSIX'};
 const parts=raw.split(/(`[^`]*`|https?:\/\/\S+)/g).map((part,i)=>i%2?part:
  part.replace(/(?<![\w./-])(ui\/ux|node\.js|jira|github|confluence|api|sdlc|tdd|ui|ux|pr|vite|react|typescript|javascript|npm|vsix)(?![\w./-])/gi,w=>words[w.toLowerCase()]));
 let text=parts.join('');
 const conventional=/^(feat|fix|docs|chore|ci|refactor|test|perf|build|style|revert)(\([^)]+\))?(!)?:\s*/i.exec(text);
 const prefix=conventional?conventional[1].toLowerCase()+(conventional[2]||'')+(conventional[3]||'')+': ':'';
 text=conventional?text.slice(conventional[0].length):text;
 if(text&&!/^(?:npm)\b/.test(text))text=text.charAt(0).toUpperCase()+text.slice(1);
 return prefix+text;
}
function formatCommitMessage(value){
 const [subject,...body]=String(value||'').trim().split(/\r?\n/);
 return [formatSubject(subject),...body].join('\n');
}
function formatPrDetails(value,fallback=''){
 const lines=String(value||'').split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
 const bullets=[];
 for(let line of lines){
  if(/^#{1,6}\s*(?:summary|description|changes|details|source)\s*:?\s*$/i.test(line))continue;
  line=line.replace(/^#{1,6}\s*/, '').replace(/^(?:[-*+]\s+|\d+[.)]\s+)/,'').trim();
  if(line)bullets.push('- '+line);
  if(bullets.length===10)break;
 }
 if(!bullets.length&&fallback)bullets.push('- '+String(fallback).trim());
 return bullets.join('\n').slice(0,4000).trim();
}
function validateReviewPresentation(review,sha,{branchOnly=false,release=null,codeVersion=''}={}){
 if(releaseBasedName(review.branch,{branch:true,release,codeVersion}))throw Error('Use a branch name describing source changes, not a release name or version.');
 if(releaseBasedName(review.commitMessage,{release,codeVersion}))throw Error('Use a commit message describing source changes, not a release name or version.');
 if(stripCommitHashSuffix(review.branch,sha)!==String(review.branch||'').trim())
  throw Error('Remove the trailing commit hash from the destination branch name.');
 if(branchOnly)return;
 const lines=String(review.prDescription||'').trim().split(/\r?\n/).filter(line=>line.trim());
 if(!lines.length||lines.length>10||lines.some(line=>!/^\s*[-*+]\s+\S/.test(line)))
  throw Error('Enter PR details as bullet points, with a maximum of 10 points.');
}
function prDetails({source,destination,sha,scope,base,branch,count,changedFiles=[],sourceBranch='',sourceMessage='',sourceCommitFiles=[]}){
 const relevant=sourceCommitFiles.length?sourceCommitFiles:changedFiles;
 const action=meaningfulSubject(sourceMessage,relevant);
 const label=readableTitle(sourceMessage,relevant);
 // Keep verifiable source identity before long path lists in the ten-bullet summary.
 const paths=changedFiles.slice(0,25).map(file=>'`'+String(file).replace(/[\r\n\0`]/g,'?')+'`');
 return {
  title:label.slice(0,110),
  commit:action.slice(0,110),
  body:formatPrDetails([
   '- '+label,
   '- Files changed: '+count,
   '- Source: '+source.name+' ('+(sourceBranch||'default')+' @ '+sha.slice(0,8)+')',
   '- Commit: '+sha,
   '- Target: '+destination.name+' / '+base,
   '- PR base: '+base,
   '- Review branch: '+branch,
   '- Copy scope: '+(scope==='.'?'eligible tracked files':scope),
   '- Changed paths: '+paths.join(', '),
   ...(changedFiles.length>25?['- Other changed files: '+(changedFiles.length-25)]:[])
  ].join('\n'))
 };
}
function patEnvironment(pat,{githubCli=false}={}){
 const token=String(pat||'');
 if(!/^[^\s\x00-\x1f\x7f]{20,512}$/.test(token))throw Error('A valid GitHub Personal Access Token (PAT) is required for both repositories.');
 const basic=Buffer.from('x-access-token:'+token,'utf8').toString('base64');
 return {
  GIT_CONFIG_COUNT:'1',
  GIT_CONFIG_KEY_0:'http.https://github.com/.extraheader',
  GIT_CONFIG_VALUE_0:'AUTHORIZATION: basic '+basic,
  ...(githubCli?{GH_TOKEN:token,GITHUB_TOKEN:token}:{})
 };
}
async function run(bin,args,{cwd,timeout=120000,env={}}={}){
 try{
  const result=await exec(bin,args,{cwd,timeout,maxBuffer:8*1024*1024,windowsHide:true,
   env:{...process.env,GIT_TERMINAL_PROMPT:'0',GCM_INTERACTIVE:'Never',...env}});
  return String(result.stdout||'').trim();
 }catch(e){
  // Git error messages must not accidentally include environment secrets.
  let detail=String(e.stderr||e.message||'').trim().slice(0,800);
  const token=String(env.GH_TOKEN||'');
  if(token)detail=detail.split(token).join('[REDACTED]');
  const raw=String(env.GIT_CONFIG_VALUE_0||'');
  if(raw)detail=detail.split(raw).join('[REDACTED]');
  throw Error(bin+' '+args[0]+' failed: '+detail);
 }
}
async function destinationFileSafe(root,rel){
 const segments=rel.split('/'),target=path.resolve(root,...segments);
 if(target!==root&&!target.startsWith(root+path.sep))throw Error('Destination path leaves Repo B.');
 let parent=root;
 for(let i=0;i<segments.length;i++){
  parent=path.join(parent,segments[i]);
  const stat=await fs.lstat(parent).catch(e=>e.code==='ENOENT'?null:Promise.reject(e));
  if(stat?.isSymbolicLink())throw Error('Refusing symbolic link in Repo B: '+rel);
  if(stat&&i<segments.length-1&&!stat.isDirectory())throw Error('Destination directory is not a directory: '+rel);
  if(stat&&i===segments.length-1&&!stat.isFile())throw Error('Destination path is not a regular file: '+rel);
 }
 return target;
}
// Inventories tracked source files, preserving explicitly removed paths in managed A.
async function trackedFiles(source,scope,deleted=[]){
 const raw=await run('git',['ls-tree','-r','--name-only','-z','HEAD'],{cwd:source});
 const omitted=new Set(deleted);
 const candidates=raw.split('\0').filter(Boolean).map(p=>p.replace(/\\/g,'/'));
 const paths=candidates.filter(p=>isAllowedPath(p)&&(scope==='.'||p===scope||p.startsWith(scope+'/')));
 if(!paths.length)throw Error('Repo A has no eligible tracked files in '+scope+'.');
 if(paths.length>MAX_FILES)throw Error('Copy exceeds '+MAX_FILES+' tracked files. Select a smaller scope.');
 const valid=[];
 for(const rel of paths){
  const file=path.resolve(source,...rel.split('/'));
  if(!file.startsWith(source+path.sep))throw Error('Invalid Git source path.');
  if(omitted.has(rel))continue;
  const stat=await fs.lstat(file);
  if(!stat.isFile()||stat.isSymbolicLink())continue;
  assertSourceFileSize(stat.size,rel);
  valid.push(rel);
 }
 if(!valid.length&&!paths.some(p=>omitted.has(p)))throw Error('No regular eligible files in selected scope.');
 return valid;
}
function cleanAiField(input,limit=220){
 const str=String(input||'').trim().replace(/[\x00-\x1f\x7f]/g,' ');
 return str.length<=limit?str:str.slice(0,limit).trim();
}
function aiSyncPlan(raw,source,sourceMessage='',sourceSha=''){
 if(!raw||typeof raw!=='object'||Array.isArray(raw))return {};
 const prefix=branchType(sourceMessage)+'/';
 let branch=stripCommitHashSuffix(cleanAiField(raw.branch,115),sourceSha);
 // AI can improve a change slug but cannot override the verified commit type.
 // Permit one conventional type segment and a descriptive slug without a hash.
 if(!branch.startsWith(prefix)||!/^[a-z]+\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(branch))branch='';
 if(branch&&sourceSha&&!/^[a-f0-9]{40}$/i.test(sourceSha))branch='';
 if(branch)try{baseName(branch);}catch{branch='';}
 const suffix=branch.slice(prefix.length).replace(/[-_/]+/g,' ');
 if(branch&&(releaseBasedName(branch,{branch:true})||genericMessage(suffix)||/^(?:main|master|develop|dev|source|latest|sync|updates|changes)$/.test(suffix)))branch='';
 const commitMessage=cleanAiField(raw.commitMessage,110);
 const prTitle=cleanAiField(raw.prTitle,110);
 return {branch,commitMessage:genericMessage(commitMessage)||releaseBasedName(commitMessage)?'':formatCommitMessage(commitMessage),
  prTitle:genericMessage(prTitle)?'':formatSubject(prTitle),prDescription:formatPrDetails(raw.prDescription)};
}
async function inspectSourceCode(cloned,files){
 // Inspect source syntax and package scripts locally; never send raw source bodies,
 // credentials or ignored files to the AI planner.
 const code=files.filter(f=>/\.(?:js|jsx|ts|tsx|py|php|go|rs|java|cs|rb|vue)$/i.test(f)&&
  !/(?:\.min\.|\.bundle\.|\.lock$)/i.test(f))
  .sort((a,b)=>(/^(src|app|lib)\//.test(a)?-1:0)-(/^(src|app|lib)\//.test(b)?-1:0)||a.localeCompare(b));
 const counts={};for(const f of files){const ext=path.extname(f).slice(1).toLowerCase()||'other';counts[ext]=(counts[ext]||0)+1;}
 const keyFiles=[],symbols=[];
 for(const file of code.slice(0,18)){
  const full=path.join(cloned,...file.split('/'));
  let body='';try{const stat=await fs.stat(full);if(stat.size>35000)continue;body=await fs.readFile(full,'utf8');}catch{continue;}
  keyFiles.push(file);
  // Only identifiers/signatures, not executable code, comments or arbitrary strings.
  const expression=/\b(?:async\s+)?function\s+([a-zA-Z_$][\w$]*)\s*\(|\bclass\s+([A-Za-z_$][\w$]*)\b|\b(?:export\s+(?:default\s+)?(?:const|function|class)|module\.exports\s*=)\s*([A-Za-z_$][\w$]*)/g;
  for(const match of body.matchAll(expression)){
   const name=(match[1]||match[2]||match[3]||'').slice(0,75);
   if(name&&symbols.length<40&&!symbols.some(s=>s.file===file&&s.name===name))symbols.push({file,name});
  }
 }
 let scripts=[],dependencies=[];
 if(files.includes('package.json'))try{
  const pkg=JSON.parse(await fs.readFile(path.join(cloned,'package.json'),'utf8'));
  scripts=Object.keys(pkg.scripts||{}).slice(0,18);
  dependencies=Object.keys({...pkg.dependencies,...pkg.devDependencies}).slice(0,30);
 }catch{}
 return {fileTypes:counts,keyFiles,testFiles:files.filter(f=>/(?:^|\/)(?:test|tests|__tests__)\/|\.(?:test|spec)\./i.test(f)).slice(0,16),
  symbols,scripts,dependencies};
}
async function readSourceFacts({cloned,source,chosenBranch,sha,sourceMessage,files,destination,base,sourceCommitFiles=[]}){
 let project={};
 try{
  const pkg=JSON.parse(await fs.readFile(path.join(cloned,'package.json'),'utf8'));
  project={name:cleanAiField(pkg.name,80),version:cleanAiField(pkg.version,35),description:cleanAiField(pkg.description,180)};
 }catch{}
 // The SDLC Library and other non-Node repositories publish a root VERSION file.
 if(!project.version)try{
  const raw=(await fs.readFile(path.join(cloned,'VERSION'),'utf8')).trim();
  if(/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(raw)&&raw.length<=35)project.version=raw;
 }catch{}
 // Source info: safe metadata only, never PATs, raw code, README text or secrets.
 const codeOverview=await inspectSourceCode(cloned,files);
 return {sourceRepo:source.name,sourceBranch:chosenBranch,sourceSha:sha,
  sourceCommitMessage:sourceMessage.slice(0,700),sourceCommitFiles:sourceCommitFiles.slice(0,30),project,codeOverview,
  destinationRepo:destination.name,baseBranch:base,files:files.slice(0,80),fileCount:files.length};
}
// Authoritative Workspace projection, with protected infrastructure excluded.
function mirrorCodePath(rel,scope='.',managedRelease=false){
 return isAllowedPath(rel)&&(scope==='.'||rel===scope||rel.startsWith(scope+'/'))&&
  !(managedRelease&&(rel==='release'||rel.startsWith('release/')));
}
function mirrorRemovalPlan(tracked,sourceFiles,scope='.',managedRelease=false){
 const keep=new Set(sourceFiles);
 return [...new Set(tracked)].filter(rel=>!keep.has(rel)&&(
  mirrorCodePath(rel,scope,managedRelease)||
  (managedRelease&&(rel.startsWith('release/')||rel.startsWith('release-artifacts/'))&&
    rel.split('/').every(seg=>seg&&seg!=='.'&&seg!=='..'))
 )).sort();
}
function parseTreeEntries(raw,index=false){
 const result=new Map();
 for(const line of String(raw||'').split('\0').filter(Boolean)){
  const m=(index?/^(\d+) ([a-f0-9]{40}) 0\t([\s\S]+)$/:/^(\d+) (?:blob|commit|tree) ([a-f0-9]{40})\t([\s\S]+)$/).exec(line);
  if(!m)throw Error('Unable to verify repository tree inventory.');
  result.set(m[3],{mode:m[1],sha:m[2]});
 }
 return result;
}
// Copy an immutable source blob into B's object database without clean/EOL filters.
async function stageExactSourceBlob({sourceRoot,destRoot,rel,entry,runner=run}){
 if(!isAllowedPath(rel)||!entry||!['100644','100755'].includes(entry.mode)||! /^[a-f0-9]{40}$/.test(entry.sha))
  throw Error('Invalid reviewed source blob: '+rel);
 await destinationFileSafe(destRoot,rel);
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-exact-blob-'));
 try{
  const size=Number(await runner('git',['cat-file','-s',entry.sha],{cwd:sourceRoot}));
  assertSourceFileSize(size,rel);
  const file=path.join(temp,'blob');
  // Stream large immutable blobs to disk, instead of buffering them in memory.
  const child=spawn('git',['cat-file','blob',entry.sha],{cwd:sourceRoot,windowsHide:true,stdio:['ignore','pipe','ignore']});
  const finished=new Promise((resolve,reject)=>{
   child.once('error',reject);
   child.once('close',(code,signal)=>code===0?resolve():reject(Error('Cannot read source blob: '+rel+' ('+(signal||code)+')')));
  });
  const timer=setTimeout(()=>child.kill(),180000);timer.unref?.();
  try{await Promise.all([finished,pipeline(child.stdout,createWriteStream(file,{flags:'wx'}))]);}
  catch(error){child.kill();throw error;}
  finally{clearTimeout(timer);}
  if((await fs.stat(file)).size!==size)throw Error('Source blob size changed: '+rel);
  const object=await runner('git',['hash-object','-w','--no-filters','--',file],{cwd:destRoot});
  if(object!==entry.sha)throw Error('Source blob hash mismatch: '+rel);
  await runner('git',['update-index','--add','--cacheinfo',entry.mode+','+entry.sha+','+rel],{cwd:destRoot});
  // Refresh the working tree and index stat cache using the destination's normal checkout rules.
  await runner('git',['checkout-index','-f','-u','--',rel],{cwd:destRoot});
 }finally{await fs.rm(temp,{recursive:true,force:true});}
}
function verifyMirrorEntries(files,sourceEntries,index){
 for(const rel of files){
  const a=sourceEntries.get(rel),b=index.get(rel);
  if(!a||!b||a.sha!==b.sha||a.mode!==b.mode)
   throw Error('Folder B differs from A at '+rel+' ('+(!a||!b?'missing Git entry':a.sha!==b.sha?'blob content/hash mismatch':'file mode mismatch')+'). No publication was performed.');
 }
}
// Delete only prior files explicitly owned by a tracked, valid ATGV release manifest.
async function pruneManagedReleaseArtifacts({root,tracked,sourceName,keepTag,runner}){
 const removed=[],known=new Set(tracked);
 const manifests=tracked.filter(f=>/^release-artifacts\/[A-Za-z0-9][A-Za-z0-9._-]*\/release\.json$/.test(f));
 for(const file of manifests){
  const tag=file.split('/')[1];
  githubApiDefault.safeReleaseComponent(tag);
  if(tag===keepTag)continue;
  const filename=await destinationFileSafe(root,file);
  const stat=await fs.stat(filename);
  if(stat.size>131072)throw Error('Managed release manifest exceeds size limit: '+file);
  let manifest;
  try{manifest=JSON.parse(await fs.readFile(filename,'utf8'));}catch{throw Error('Invalid prior release manifest: '+file);}
  if(manifest.schema!==1||manifest.sourceRepository!==sourceName||manifest.releaseTag!==tag||!Array.isArray(manifest.assets))continue;
  const paths=new Set([file]);
  for(const asset of manifest.assets){
   const name=githubApiDefault.safeReleaseComponent(asset.name);
   const rel='release-artifacts/'+tag+'/'+name;
   if(known.has(rel))paths.add(rel);
  }
  for(const rel of paths){
   await destinationFileSafe(root,rel);
   await runner('git',['rm','--',rel],{cwd:root});
   removed.push(rel);
  }
 }
 return removed;
}
// Folder A's release/ is a verified local overlay, not a source-code edit.
const releaseReceiptName='atgv-workspace-release.json';
const releasePath=rel=>rel.startsWith('release/');
async function releaseInventory(dir){
 const stat=await fs.lstat(dir).catch(e=>e.code==='ENOENT'?null:Promise.reject(e));
 if(!stat)return [];
 if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('Unsafe managed release directory.');
 const names=(await fs.readdir(dir)).sort(),entries=[];
 let total=0;
 for(const name of names){
  githubApiDefault.safeReleaseComponent(name);
  const filename=path.join(dir,name),st=await fs.lstat(filename);
  if(!st.isFile()||st.isSymbolicLink()||st.size>MAX_SINGLE_FILE)throw Error('Unmanaged or unsafe release file: '+name);
  total+=st.size;if(total>MAX_BYTES)throw Error('Release directory exceeds safe size.');
  entries.push({name,digest:crypto.createHash('sha256').update(await fs.readFile(filename)).digest('hex')});
 }
 return entries;
}
async function releaseReceipt(root){
 const git=await fs.lstat(path.join(root,'.git')).catch(e=>e.code==='ENOENT'?null:Promise.reject(e));
 if(!git?.isDirectory()||git.isSymbolicLink())return '';
 return path.join(root,'.git',releaseReceiptName);
}
async function readManagedSourceRelease(root,runner=run){
 const receipt=await releaseReceipt(root);
 if(!receipt)return null;
 const stat=await fs.lstat(receipt).catch(e=>e.code==='ENOENT'?null:Promise.reject(e));
 if(!stat)return null;
 if(!stat.isFile()||stat.isSymbolicLink()||stat.size>131072)throw Error('Unsafe Folder A release receipt.');
 const meta=JSON.parse(await fs.readFile(receipt,'utf8'));
 if(meta.schema!==1||meta.head!==await runner('git',['rev-parse','HEAD'],{cwd:root})||
    !Array.isArray(meta.files)||!meta.files.length||
    JSON.stringify(meta.files)!==JSON.stringify(await releaseInventory(path.join(root,'release')))||
    await runner('git',['diff','--cached','--name-only','--','release/'],{cwd:root}))
  throw Error('Folder A managed release was edited or HEAD changed. Preserve your files and reconcile release/ before continuing.');
 return {receipt,meta};
}
async function restoreManagedSourceRelease(root,runner=run){
 const managed=await readManagedSourceRelease(root,runner);
 if(!managed)return;
 const dir=path.join(root,'release');
 const backup=await fs.mkdtemp(path.join(root,'.git','atgv-release-restore-'));
 const saved=path.join(backup,'release');
 await fs.rename(dir,saved);
 try{
  const tracked=await runner('git',['ls-tree','-r','--name-only','-z','HEAD','--','release/'],{cwd:root});
  if(tracked)await runner('git',['restore','--source=HEAD','--worktree','--','release/'],{cwd:root});
  await fs.unlink(managed.receipt);
 }catch(error){
  // Retain the verified overlay if restoring the source checkout fails.
  await fs.rm(dir,{recursive:true,force:true});
  await fs.rename(saved,dir);
  throw error;
 }finally{await fs.rm(backup,{recursive:true,force:true});}
}
async function materializeSourceRelease({root,staging,manifest,runner=run}){
 const receipt=await releaseReceipt(root);
 if(!receipt)throw Error('Folder A needs a regular Git checkout for managed releases.');
 if(await readManagedSourceRelease(root,runner))throw Error('Folder A release overlay was not restored before refresh.');
 if(await runner('git',['status','--porcelain','--untracked-files=all','--','release/'],{cwd:root}))
  throw Error('Folder A release/ contains local changes. Preserve them before refreshing the managed release.');
 const dir=path.join(root,'release'),existing=await releaseInventory(dir);
 const tracked=new Set((await runner('git',['ls-tree','-r','--name-only','-z','HEAD','--','release/'],{cwd:root})).split('\0').filter(Boolean));
 // Do not overwrite ignored user files or non-release source content.
 const known=/^(?:atgv-aiatech-assist-[0-9.]+\.vsix|ATGV-AIATECH-Assist-v[0-9.]+-Source\.zip|tech-stacks-skills-[0-9.]+-source\.zip|(?:vsix|source|library-source)\.sha256|vsix-size-report\.(?:json|md)|release\.json)$/;
 if(existing.some(f=>!tracked.has('release/'+f.name)||!known.test(f.name))||
    [...tracked].some(rel=>!existing.some(f=>'release/'+f.name===rel)))
  throw Error('Folder A release/ contains unmanaged files; move them before refreshing the release package.');
 const temp=await fs.mkdtemp(path.join(root,'.git','atgv-release-stage-'));
 const next=path.join(temp,'next'),saved=path.join(temp,'previous');
 let moved=false,installed=false;
 try{
  await fs.mkdir(next);
  for(const asset of manifest.assets){
   githubApiDefault.safeReleaseComponent(asset.name);
   await fs.copyFile(path.join(staging,asset.name),path.join(next,asset.name));
  }
  await fs.writeFile(path.join(next,'release.json'),JSON.stringify(manifest,null,2)+'\n','utf8');
  const files=await releaseInventory(next);
  const head=await runner('git',['rev-parse','HEAD'],{cwd:root});
  const record={schema:1,head,files};
  if(await fs.lstat(dir).catch(e=>e.code==='ENOENT'?null:Promise.reject(e))){await fs.rename(dir,saved);moved=true;}
  await fs.rename(next,dir);installed=true;
  await fs.writeFile(receipt,JSON.stringify(record)+'\n',{encoding:'utf8',flag:'wx'});
  return files.map(x=>'release/'+x.name);
 }catch(error){
  if(installed)await fs.rm(dir,{recursive:true,force:true});
  if(moved)await fs.rename(saved,dir);
  throw error;
 }finally{await fs.rm(temp,{recursive:true,force:true});}
}
async function downloadVerifiedRelease({source,sourcePat,release,requiredAssets,staging,githubApi,notify}){
 if(typeof githubApi.downloadReleaseAsset!=='function')throw Error('Release download support is unavailable.');
 await notify('release','Downloading '+release.assets.length+' verified asset(s) from '+release.tag+'…');
 await fs.mkdir(staging,{recursive:true});
 const verified=[],seen=new Set();
 for(const asset of release.assets){
  githubApiDefault.safeReleaseComponent(asset.name);
  if(asset.name==='release.json'||seen.has(asset.name.toLowerCase()))throw Error('Reserved or duplicate release asset: '+asset.name);
  seen.add(asset.name.toLowerCase());
  const local=path.join(staging,asset.name);
  const item=await githubApi.downloadReleaseAsset(source,sourcePat,asset,local);
  if(!item||item.name!==asset.name||item.size!==asset.size||
     !/^sha256:[a-f0-9]{64}$/.test(String(item.digest||''))||(asset.digest&&asset.digest!==item.digest))
   throw Error('Downloaded release artifact did not match the reviewed asset: '+asset.name);
  const bytes=await fs.readFile(local);
  if(bytes.length!==asset.size||'sha256:'+crypto.createHash('sha256').update(bytes).digest('hex')!==item.digest)
   throw Error('Downloaded artifact bytes differ from verified metadata: '+asset.name);
  verified.push(item);
 }
 if(requiredAssets.length){
  const {verifyReleaseArtifact}=require('./repo-sync-release-publisher');
  for(const [asset,checksum] of requiredAssets)verifyReleaseArtifact(await fs.readFile(path.join(staging,asset)),checksum?await fs.readFile(path.join(staging,checksum)):null,asset,release.assets.find(a=>a.name===asset));
 }
 return verified;
}
// Permits only explicit deletions from A; modified or untracked source must be committed upstream first.
async function sourceDeletions(root,scope,runner=run){
 const status=await runner('git',['diff','--name-only','--diff-filter=ACMRTUXB','-z','HEAD','--'],{cwd:root});
 const untracked=await runner('git',['ls-files','--others','--exclude-standard','-z'],{cwd:root});
 const managed=await readManagedSourceRelease(root,runner);
 const actual=raw=>String(raw||'').split('\0').filter(Boolean).filter(rel=>!managed||!releasePath(rel));
 if(actual(status).length||actual(untracked).length)throw Error('Folder A contains modified or untracked files. Only tracked-file deletions are supported; commit other changes to Repo A first.');
 const removed=(await runner('git',['diff','--name-only','--diff-filter=D','-z','HEAD','--'],{cwd:root})).split('\0').filter(Boolean);
 return removed.filter(p=>(!managed||!releasePath(p))&&isAllowedPath(p)&&(scope==='.'||p===scope||p.startsWith(scope+'/'))).sort();
}
// Update only a clean checkout to a fetched, verified commit; never reset or clean.
async function fastForwardCleanCheckout({root,remote,label,runner=run,env}){
 const local=await runner('git',['rev-parse','HEAD'],{cwd:root});
 if(local===remote)return 0;
 if(await runner('git',['status','--porcelain','--untracked-files=all'],{cwd:root}))
  throw Error(label+' has local modifications, deletions or untracked files. Upstream changed; reconcile the checkout before Pull & Study again. All local files are retained.');
 const counts=String(await runner('git',['rev-list','--left-right','--count',local+'...'+remote],{cwd:root})).trim().match(/^(\d+)\s+(\d+)$/);
 if(!counts)throw Error(label+' commit relationship could not be verified. Checkout retained.');
 const ahead=Number(counts[1]),behind=Number(counts[2]);
 if(ahead||!behind)throw Error(label+' is '+ahead+' commit(s) ahead and '+behind+' behind upstream. Reconcile local commits before Pull & Study again; checkout retained.');
 await runner('git',['merge','--ff-only','--no-overwrite-ignore',remote],{cwd:root,timeout:180000,env});
 if(await runner('git',['rev-parse','HEAD'],{cwd:root})!==remote)
  throw Error(label+' is not at the verified remote revision. Checkout retained.');
 return behind;
}
// Opens or fast-forwards the persistent source checkout without undoing local deletions.
async function prepareSourceCheckout({root,source,branch,runner=run,env,previewOnly,approvedReview,allowBranchSwitch=false,onUpstreamAdvance=()=>{}}){
 const stat=await fs.lstat(root);
 if(!stat.isDirectory()||stat.isSymbolicLink()||await fs.realpath(root)!==root)throw Error('Folder A is not a regular directory.');
 if(!(await fs.readdir(root)).length){
  if(approvedReview)throw Error('Folder A is empty. Pull & Study again.');
  await runner('git',['clone','--quiet','--depth','1','--single-branch','--branch',branch,source.url,root],{timeout:180000,env});
 }else{
  const top=await runner('git',['rev-parse','--show-toplevel'],{cwd:root});
  if(await fs.realpath(top)!==root)throw Error('Folder A must be its own Git checkout.');
 }
 const origin=await runner('git',['remote','get-url','origin'],{cwd:root});
 if(!/^https:\/\/github\.com\//i.test(origin)||githubUrl(origin,{origin:true}).name.toLowerCase()!==source.name.toLowerCase())throw Error('Folder A origin differs from Repo A. Choose a different workspace folder.');
 if(await runner('git',['symbolic-ref','--quiet','--short','HEAD'],{cwd:root})!==branch){
  if(!allowBranchSwitch||!previewOnly||approvedReview)throw Error('Folder A is on a different branch. Choose another folder or switch A manually.');
  await restoreManagedSourceRelease(root,runner);
  if(await runner('git',['status','--porcelain','--untracked-files=all'],{cwd:root}))throw Error('Folder A has local changes; commit or restore them before changing branches.');
  await runner('git',['fetch','--no-tags','origin','refs/heads/'+branch],{cwd:root,timeout:180000,env});
  if(await runner('git',['branch','--list',branch],{cwd:root}))await runner('git',['switch',branch],{cwd:root});
  else await runner('git',['switch','-c',branch,'FETCH_HEAD'],{cwd:root});
 }
 await sourceDeletions(root,'.',runner);
 await runner('git',['fetch','--no-tags','origin','refs/heads/'+branch],{cwd:root,timeout:180000,env});
 const remote=await runner('git',['rev-parse','FETCH_HEAD'],{cwd:root});
 if(approvedReview){
  const local=await runner('git',['rev-parse','HEAD'],{cwd:root});
  if(!/^[a-f0-9]{40}$/.test(String(approvedReview.sourceSha||''))||local!==approvedReview.sourceSha)
   throw Error('Folder A HEAD changed since review. Pull & Study Again; checkout retained.');
  if(remote!==local){
   try{await runner('git',['merge-base','--is-ancestor',local,remote],{cwd:root});}
   catch{throw Error('Repo A history changed since review or ancestry cannot be verified. Pull & Study Again; checkout retained.');}
   await onUpstreamAdvance(remote);
  }
  await restoreManagedSourceRelease(root,runner);
  return 0;
 }
 await restoreManagedSourceRelease(root,runner);
 return fastForwardCleanCheckout({root,remote,label:'Folder A',runner,env});
}
const COPILOT_TRAILER='Co-authored-by: Copilot <copilot@github.com>';
function hasCopilotTrailer(message){return /(?:^|\n)Co-authored-by:\s*Copilot\s*<copilot@github\.com>\s*(?:\n|$)/i.test(String(message||''));}
function sourceCopyMessage(message,sourceName,sourceBranch,sha,copilotContributed=false){
 const body=String(message||'').trim().split(/\r?\n/).filter(line=>!/^Co-authored-by:\s*Copilot\s*<copilot@github\.com>\s*$/i.test(line)).join('\n').trim();
 return body+'\n\nReason: Synchronize reviewed source code from '+sourceName+'/'+sourceBranch+'.\nSource-commit: '+sha+(copilotContributed?'\n\n'+COPILOT_TRAILER:'');
}
function validateDistributionSource(distribution,sourceBranch,prBase,scope){
 if(distribution&&(sourceBranch!=='development'||prBase!=='main'||scope!=='.'))
  throw Error('ATGV distribution requires full development source and main as the PR target.');
}
async function sync({sourceUrl,destinationUrl='',destinationFolder,sourceFolder='',approveSourceDeletions=async()=>false,copyScope='.',sourceBranch='',sourcePrNumber='',baseBranch='',sourcePat,destPat,workspaceRoot='',onProgress=()=>{},runner=run,githubApi=githubApiDefault,describePr=async()=>'',planSync=async()=>null,previewOnly=false,approvedReview=null,branchOnly=false,fixedDevelopment=false,matchSourceBranch=false}){
 if(matchSourceBranch)fixedDevelopment=true;
 if(fixedDevelopment&&!previewOnly&&!approvedReview)throw Error('Pull & Study Source before pushing development.');
 if(branchOnly&&!approvedReview)throw Error('Review the source before pushing a branch.');
 const source=githubUrl(sourceUrl),scope=scopeName(copyScope);
 let chosenBranch=sourceBranch?baseName(sourceBranch):'';
 const sourceEnv=patEnvironment(sourcePat),destinationEnv=patEnvironment(destPat);
 const destRoot=await fs.realpath(String(destinationFolder||''));
 const stat=await fs.lstat(destRoot);
 if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('Choose a regular Repo B folder.');
 if(workspaceRoot){
  const workspace=await fs.realpath(workspaceRoot);
  const covers=(parent,child)=>child===parent||child.startsWith(parent+path.sep);
  if(covers(workspace,destRoot)||covers(destRoot,workspace))
   throw Error('Repo B must be a separate folder outside the current ATGV workspace (not its parent or child).');
 }
 const sourceRoot=sourceFolder?await fs.realpath(sourceFolder):'';
 if(sourceRoot){
  const covers=(parent,child)=>child===parent||child.startsWith(parent+path.sep);
  if(covers(sourceRoot,destRoot)||covers(destRoot,sourceRoot))throw Error('A and B must be separate Git checkouts.');
  if(workspaceRoot){const workspace=await fs.realpath(workspaceRoot);if(covers(workspace,sourceRoot)||covers(sourceRoot,workspace))throw Error('A must be outside the ATGV workspace.');}
 }
 const notify=(stage,message)=>Promise.resolve(onProgress({stage,message}));
 await runner('git',['--version']);
 // Repo B may be a clean checkout, or an EMPTY folder selected for first-run cloning.
 let alreadyCloned=true;
 try {
  const top=await runner('git',['rev-parse','--show-toplevel'],{cwd:destRoot});
  if(await fs.realpath(top)!==destRoot)throw Error('Select Repo B Git root, not a nested folder inside a different repository.');
 } catch(error) {
  if(!/not a git repository/i.test(String(error?.message||error)))throw error;
  alreadyCloned=false;
 }
 if(!alreadyCloned){
  if((await fs.readdir(destRoot)).length)throw Error('Selected Repo B folder is not a Git repository and is not empty. Choose an empty folder or an existing Repo B Git root; files will not be overwritten.');
  if(!destinationUrl)throw Error('Enter and test the Destination GitHub URL before selecting an empty Repo B folder.');
 }
 let destination;
 if(alreadyCloned){
  const currentOrigin=await runner('git',['remote','get-url','origin'],{cwd:destRoot});
  if(!/^https:\/\/github\.com\//i.test(currentOrigin))throw Error('Repo B origin must be an HTTPS GitHub URL to authenticate with the Destination PAT.');
  destination=githubUrl(currentOrigin,{origin:true});
 }else destination=githubUrl(destinationUrl);
 if(destinationUrl&&githubUrl(destinationUrl).name.toLowerCase()!==destination.name.toLowerCase())throw Error('Repo B URL differs from selected folder origin; refusing to push.');
 if(source.name.toLowerCase()===destination.name.toLowerCase())throw Error('Repo A and Repo B must be different repositories.');
 const remote=await githubApi.getRepository(destination,destPat);
 if(remote.nameWithOwner?.toLowerCase()!==destination.name.toLowerCase())throw Error('Repo B GitHub identity differs from local origin.');
 const prBase=baseName(baseBranch||remote.defaultBranch);
 // An explicit PR number selects its actual head branch and original PR metadata.
 let sourcePr=null;
 if(sourcePrNumber!==''&&sourcePrNumber!==null&&sourcePrNumber!==undefined){
  const number=Number(sourcePrNumber);
  if(!Number.isSafeInteger(number)||number<1)throw Error('Source PR number must be a positive integer.');
  if(typeof githubApi.getSourcePullRequest!=='function')throw Error('Source PR lookup is unavailable.');
  sourcePr=await githubApi.getSourcePullRequest(source,sourcePat,number);
  if(chosenBranch&&chosenBranch!==sourcePr.branch)throw Error('Selected source branch does not match source PR #'+number+'.');
  chosenBranch=baseName(sourcePr.branch);
 }
 // Otherwise prefer the selected source branch, then its GitHub default.
 if(!chosenBranch){
  const sourceInfo=await githubApi.getSourceRepository(source,sourcePat);
  if(sourceInfo.nameWithOwner?.toLowerCase()!==source.name.toLowerCase())throw Error('Repo A source identity differs from GitHub; refusing to clone.');
  chosenBranch=baseName(sourceInfo.defaultBranch);
 }
 const targetBranch=matchSourceBranch?chosenBranch:'development';
 if(fixedDevelopment&&!previewOnly&&!branchOnly&&prBase===targetBranch)throw Error('Cannot create a PR from a branch to itself. Use branch-only push, or choose another PR target and Pull & Study Again.');
 const developmentRef='refs/heads/'+targetBranch;
 const readDevelopment=async()=>{
  const refs=await runner('git',['ls-remote','--heads','--',destination.url,developmentRef],{cwd:destRoot,timeout:120000,env:destinationEnv});
  const line=String(refs||'').split(/\r?\n/).find(x=>x.endsWith('\t'+developmentRef));
  const value=line?.split('\t')[0]||'';
  if(value&&!/^[a-f0-9]{40}$/.test(value))throw Error('Invalid destination development revision.');
  return value;
 };
 const developmentSha=fixedDevelopment?await readDevelopment():'';
 const base=fixedDevelopment&&developmentSha?targetBranch:prBase;
 if(fixedDevelopment&&approvedReview&&(approvedReview.developmentSha!==developmentSha||approvedReview.prBase!==prBase))
  throw Error('Destination development changed after review. Pull & Study Again.');
 if(!alreadyCloned){
  // A new/empty GitHub repo can advertise 'main' without having any commits.
  // A PR requires a real destination base: never initialize or push main here.
  const baseRefs=await runner('git',['ls-remote','--heads','--',destination.url,'refs/heads/'+base],{
   cwd:destRoot,timeout:120000,env:destinationEnv
  });
  if(!String(baseRefs||'').split(/\r?\n/).some(line=>line.endsWith('\trefs/heads/'+base)))
   throw Error('Repo B has no branch "'+base+'". If this GitHub repository is empty, create its first commit on the intended default branch before running Repo Sync. No files were changed.');
  if(!previewOnly)await notify('destination','Cloning '+destination.name+' / '+base+' into the selected empty Repo B folder…');
  // Git refuses to clone into a nonempty directory. Do not delete or reset user files.
  if(!previewOnly){
   await runner('git',['clone','--quiet','--single-branch','--branch',base,'--',destination.url,'.'],{
    cwd:destRoot,timeout:180000,env:destinationEnv
   });
   await notify('destination','Repo B checkout prepared. Creating the review branch next.');
  }
 }
 let oldBranch='';
 if(!previewOnly||alreadyCloned){
 const top=await runner('git',['rev-parse','--show-toplevel'],{cwd:destRoot});
 if(await fs.realpath(top)!==destRoot)throw Error('Repo B checkout root changed during verification.');
 const origin=await runner('git',['remote','get-url','origin'],{cwd:destRoot});
 if(!/^https:\/\/github\.com\//i.test(origin)||githubUrl(origin,{origin:true}).name.toLowerCase()!==destination.name.toLowerCase())
  throw Error('Repo B origin does not match the selected Destination GitHub URL.');
 const dirty=await runner('git',['status','--porcelain','--untracked-files=all'],{cwd:destRoot});
 if(dirty)throw Error('Repo B has uncommitted or untracked changes. Commit or stash them first.');
 oldBranch=await runner('git',['symbolic-ref','--quiet','--short','HEAD'],{cwd:destRoot});
 if(!oldBranch)throw Error('Repo B cannot be in detached HEAD.');
 }
 // Derive the review branch only after inspecting Repo A's actual HEAD commit.
 let branch='';
 let aiPlan={};
 await notify('clone',sourceRoot?'Preparing persistent Repo A checkout: '+sourceRoot:'Cloning '+source.name+' / '+chosenBranch+' into a temporary folder…');
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-repo-sync-'));
 let files=[],switched=false,pushed=false;
 try{
  const cloned=sourceRoot||path.join(temp,'repo-a');
  let newerSourceHead='';
  try{
   if(sourceRoot){
    const behind=await prepareSourceCheckout({root:cloned,source,branch:chosenBranch,runner,env:sourceEnv,previewOnly,approvedReview,allowBranchSwitch:fixedDevelopment,onUpstreamAdvance:async remote=>{
     newerSourceHead=remote;
     await notify('source','Repo A advanced to '+remote.slice(0,12)+'. Publishing the unchanged reviewed Folder A snapshot '+approvedReview.sourceSha.slice(0,12)+'.');
    }});
    if(behind)await notify('source','Folder A fast-forwarded by '+behind+' commit(s); studying the latest source.');
   }
   else await runner('git',['clone','--quiet','--depth','1','--single-branch','--branch',chosenBranch,source.url,cloned],{timeout:180000,env:sourceEnv});
  }catch(error){
   if(/Remote branch .* not found in upstream origin/i.test(String(error?.message||error)))
    throw Error('Repo A has no source branch "'+chosenBranch+'". Select an existing branch or leave Source branch blank to use the GitHub default. No Repo B changes were published.');
   throw error;
  }
  const sha=await runner('git',['rev-parse','HEAD'],{cwd:cloned});
  if(!/^[a-f0-9]{40}$/.test(sha))throw Error('Could not verify Repo A source commit.');
  const sourceMessage=(await runner('git',['log','-1','--pretty=%B'],{cwd:cloned})).trim();
  if(!sourceMessage||sourceMessage.length>12000)throw Error('Repo A commit message is missing or too large.');
  const deletedSourceFiles=sourceRoot?await sourceDeletions(cloned,scope,runner):[];
  files=await trackedFiles(cloned,scope,deletedSourceFiles);
  // Resolve the latest published source GitHub release, excluding prereleases.
  // Source and release are pinned across review and publication.
  let release=null,releaseNotice='',releaseBlocked='';
  try{
   if(sourceRoot&&approvedReview){
    if(approvedReview.release){
     if(typeof githubApi.getReleaseByTag==='function')release=await githubApi.getReleaseByTag(source,sourcePat,approvedReview.release.tag);
     else if(typeof githubApi.getLatestRelease==='function')release=await githubApi.getLatestRelease(source,sourcePat);
     else throw Error('Reviewed release lookup is unavailable.');
     if(!release||JSON.stringify(release)!==JSON.stringify(approvedReview.release))throw Error('Reviewed release changed since review. Pull & Study Again.');
    }
   }else if(typeof githubApi.getLatestRelease==='function')release=await githubApi.getLatestRelease(source,sourcePat);
  }
  catch(error){releaseNotice='Release lookup failed: '+String(error.message||error).slice(0,200);releaseBlocked=releaseNotice;await notify('release',releaseNotice);}
  // Official distribution takes reviewed development source and preserves the release gate.
  const official={ 'aidilazharo/aiatech-assist':'aiamalaysia/my-fow-technology-app-techassists-dev-sdlc','aidilazharo/tech-stacks-skills':'aiamalaysia/my-fow-technology-app-techassists-enterprise-skills' };
  const distribution=official[source.name.toLowerCase()]===destination.name.toLowerCase();
  const mirror=!!sourceRoot,flatRelease=mirror&&distribution;
  const sourceEntries=mirror?parseTreeEntries(await runner('git',['ls-tree','-r','-z','HEAD'],{cwd:cloned})):new Map();
  if(flatRelease)files=files.filter(rel=>mirrorCodePath(rel,scope,true));
  if(mirror){
   const selected=new Set(files),deleted=new Set(deletedSourceFiles);
   for(const [rel,entry] of sourceEntries)if(mirrorCodePath(rel,scope,flatRelease)&&!deleted.has(rel)){
    if(!['100644','100755'].includes(entry.mode)||!selected.has(rel))
     throw Error('Unsupported or missing tracked source entry: '+rel+'. Mirror aborted.');
   }
  }
  validateDistributionSource(distribution,chosenBranch,prBase,scope);
  const commitPaths=await runner('git',['show','--format=','--name-only','HEAD'],{cwd:cloned}).catch(()=> '');
  const eligible=new Set(files);
  const sourceCommitPaths=[...new Set(String(commitPaths||'').split(/\r?\n/).map(x=>x.trim()).filter(Boolean))];
  const sourceCommitFiles=sourceCommitPaths.filter(x=>eligible.has(x));
  const excludedSourceCommitFiles=sourceCommitPaths.filter(x=>!eligible.has(x));
  if(sourcePr&&sourcePr.sha!==sha)throw Error('Repo A PR head changed since GitHub inspection. Retry to avoid publishing the wrong source revision.');
  if(!sourcePr&&typeof githubApi.getSourcePrForCommit==='function'){
   try{sourcePr=await githubApi.getSourcePrForCommit(source,sourcePat,{sha,branch:chosenBranch});}
   catch(error){await notify('source','Source PR lookup unavailable: '+String(error?.message||error).slice(0,160));}
  }
  // GitHub cannot create a pull request where the review branch equals the base.
  // Reuse the actual source branch in every other case.
  const facts=await readSourceFacts({cloned,source,chosenBranch,sha,sourceMessage,files,destination,base,sourceCommitFiles});
  const namingMetadata={release,codeVersion:facts.project.version||''};
  const namingFiles=sourceCommitFiles.length?sourceCommitFiles:files;
  const fallbackBranch=branchName(source.repo,sha,sourceMessage,namingFiles,namingMetadata);
  const cleanedSourceBranch=stripCommitHashSuffix(chosenBranch,sha);
  branch=chosenBranch===base||!cleanedSourceBranch||cleanedSourceBranch===base||cleanedSourceBranch.endsWith('/')||releaseBasedName(cleanedSourceBranch,{...namingMetadata,branch:true})
   ?fallbackBranch:baseName(cleanedSourceBranch);
  if(fixedDevelopment)branch=targetBranch;
  let requiredAssets=[];
  if(distribution&&!release)releaseBlocked=releaseBlocked||'No published source release available.';
  if(distribution&&release){
   try{
    const publisher=require('./repo-sync-release-publisher');
    const kind=publisher.pairFor(source,destination).kind;
    if(!release.assets?.length||release.skippedAssetCount)throw Error('Incomplete release asset inventory');
    // Require every distribution binary, including the extension source ZIP.
    const version=publisher.tagInfo(release.tag,kind).version;
    for(const [name] of publisher.required(kind,version)){
     if(!release.assets.some(asset=>asset.name===name))throw Error('Missing mandatory release artifact: '+name);
    }
    requiredAssets=publisher.requiredForRelease(kind,release.tag,release.assets,release.targetCommitish);
    if(flatRelease)for(const [,checksum] of publisher.required(kind,version)){
     if(!release.assets.some(asset=>asset.name===checksum))throw Error('Missing mandatory release checksum: '+checksum);
    }
    if(release.targetCommitish!==sha)releaseNotice='Release '+release.tag+' is independent of source '+facts.project.version+'; original provenance retained.';
   }catch(error){releaseBlocked=String(error.message||error).slice(0,250);release=null;}
  }
  if(distribution&&releaseBlocked){
   releaseNotice='Publication blocked: '+releaseBlocked+' Publish a complete verified source release first.';
   if(!previewOnly)throw Error(releaseNotice+' No destination branch or PR was published.');
  }
  let sourceReleasePaths=[],sourceReleaseVerified=[],sourceReleaseStaging='',sourceReleaseManifest=null;
  if(flatRelease&&release){
   try{
    sourceReleaseStaging=path.join(temp,'verified-release-a');
    sourceReleaseVerified=await downloadVerifiedRelease({source,sourcePat,release,requiredAssets,staging:sourceReleaseStaging,githubApi,notify});
    sourceReleaseManifest={
     schema:1,sourceRepository:source.name,sourceBranch:chosenBranch,
     sourceCommit:sha,codeVersion:facts.project.version||null,
     releaseTag:release.tag,releaseName:release.name,releaseUrl:release.url,
     releaseTargetCommitish:release.targetCommitish,releasePublishedAt:release.publishedAt,
     releaseVersion:require('./repo-sync-release-publisher').tagInfo(release.tag,require('./repo-sync-release-publisher').pairFor(source,destination).kind).version,
     matchesSourceCommit:release.targetCommitish===sha,assets:sourceReleaseVerified
    };
    sourceReleasePaths=await materializeSourceRelease({root:cloned,staging:sourceReleaseStaging,manifest:sourceReleaseManifest,runner});
    await notify('release','Folder A release/ contains '+sourceReleasePaths.length+' verified files (including manifest).');
   }catch(error){
    throw Error('Folder A release verification failed: '+String(error.message||error)+'. No destination branch or PR was published.');
   }
  }
  if(flatRelease&&releaseBlocked)throw Error(releaseNotice+' No destination branch or PR was published.');
  if(releaseNotice)await notify('release',releaseNotice);
  if(!sourcePr||previewOnly){
   await notify('ai','Studying verified source-code structure and commit history for the proposed branch, commit and PR details…');
   try{aiPlan=aiSyncPlan(await planSync(facts),source,sourceMessage,sha);}
   catch{await notify('ai','AI summary unavailable; using verified source metadata.');}
  }
  if(excludedSourceCommitFiles.length)
   await notify('source','Source commit has '+excludedSourceCommitFiles.length+' excluded or deleted path(s): '+excludedSourceCommitFiles.slice(0,3).join(', '));
  if(previewOnly){
   // Refresh B only on its clean base branch; leave retained feature branches alone.
   let baseSha='';
   if(sourceRoot&&alreadyCloned&&oldBranch===base){
    await runner('git',['fetch','origin','+refs/heads/'+base+':refs/remotes/origin/'+base],{cwd:destRoot,timeout:180000,env:destinationEnv});
    baseSha=await runner('git',['rev-parse','refs/remotes/origin/'+base],{cwd:destRoot});
    const behind=await fastForwardCleanCheckout({root:destRoot,remote:baseSha,label:'Folder B',runner,env:destinationEnv});
    if(behind)await notify('destination','Folder B fast-forwarded by '+behind+' commit(s) on '+base+'.');
   }else{
    const baseRefs=await runner('git',['ls-remote','--heads','--',destination.url,'refs/heads/'+base],{
     cwd:destRoot,timeout:120000,env:destinationEnv});
    const baseLine=String(baseRefs||'').split(/\r?\n/).find(x=>x.endsWith('\trefs/heads/'+base));
    baseSha=baseLine?.split('\t')[0]||'';
   }
   if(!/^[a-f0-9]{40}$/.test(baseSha))throw Error('Destination PR base branch is missing or inaccessible.');
   let mirrorDeletes=[];
   if(mirror&&alreadyCloned){
    await runner('git',['fetch','origin','+refs/heads/'+base+':refs/remotes/origin/'+base],{cwd:destRoot,timeout:180000,env:destinationEnv});
    if(await runner('git',['rev-parse','refs/remotes/origin/'+base],{cwd:destRoot})!==baseSha)
     throw Error('Repo B upstream base changed during study. Pull & Study Again.');
    const entries=parseTreeEntries(await runner('git',['ls-tree','-r','-z',baseSha],{cwd:destRoot}));
    mirrorDeletes=mirrorRemovalPlan([...entries.keys()],files,scope,flatRelease);
   }
   const proposedBranch=chosenBranch!==base?branch:(aiPlan.branch&&!releaseBasedName(aiPlan.branch,{...namingMetadata,branch:true})?aiPlan.branch:branch);
   const initialBranch=baseName(proposedBranch===base?fallbackBranch:proposedBranch);
   let availableBranch=fixedDevelopment?targetBranch:'';
   for(let index=1;!fixedDevelopment&&index<=100;index++){
    const suffix=index===1?'':'-'+index;
    const candidate=baseName(initialBranch.slice(0,110-suffix.length).replace(/-$/,'')+suffix);
    const refs=await runner('git',['ls-remote','--heads','--',destination.url,'refs/heads/'+candidate],{
     cwd:destRoot,timeout:120000,env:destinationEnv});
    const existsRemote=String(refs||'').split(/\r?\n/).some(line=>line.endsWith('\trefs/heads/'+candidate));
    const existsLocal=alreadyCloned?!!(await runner('git',['branch','--list',candidate],{cwd:destRoot})):false;
    if(!existsRemote&&!existsLocal){availableBranch=candidate;break;}
   }
   if(!availableBranch)throw Error('Could not find an unused destination branch name. Choose a different source branch.');
   const proposedCommit=sourcePr?sourceMessage:(aiPlan.commitMessage||sourceMessage);
   const proposedTitle=sourcePr?sourcePr.title:(aiPlan.prTitle||commitSubject(sourceMessage));
   const proposedBody=sourcePr?sourcePr.body:(aiPlan.prDescription||'- '+readableTitle(sourceMessage,sourceCommitFiles||files));
   const proposed={
    branch:availableBranch,
    commitMessage:sourceChangeCommit(proposedCommit,namingFiles,namingMetadata).slice(0,12000),
    prTitle:formatSubject(proposedTitle).slice(0,110),
    prDescription:formatPrDetails(proposedBody,readableTitle(sourceMessage,sourceCommitFiles.length?sourceCommitFiles:files))
   };
   return {preview:true,review:{
    ...proposed,sourceSha:sha,baseSha,sourceBranch:chosenBranch,sourceRepo:source.name,
    destinationRepo:destination.name,base,prBase,developmentSha,copyScope:scope,copilotContributed:hasCopilotTrailer(sourceMessage),
    sourcePrUrl:sourcePr?.url||'',fileCount:files.length,sourceCode:facts.codeOverview,
    codeVersion:facts.project.version||'',release,releaseNotice,sourceReleasePaths,
    sourceCommitFiles,excludedSourceCommitFiles,deletedSourceFiles,mirrorDeletes,mirrorMode:mirror,sourceFolder:sourceRoot,destinationFolder:destRoot,
    notice:'Suggestions use verified source code and latest source commit. Only a clean persistent base checkout may have been fast-forwarded; no source files were copied to Repo B.'
   }};
  }
  if(approvedReview){
   // A changed release or source version invalidates an earlier approval.
   if(JSON.stringify(approvedReview.release||null)!==JSON.stringify(release||null)||
    (approvedReview.codeVersion||'')!==(facts.project.version||''))
    throw Error('Source release or application version changed since review. Pull & Study Again.');
   if(approvedReview.sourceSha!==sha||approvedReview.base!==base||
    approvedReview.sourceBranch!==chosenBranch||
    approvedReview.sourceRepo?.toLowerCase()!==source.name.toLowerCase()||
    approvedReview.destinationRepo?.toLowerCase()!==destination.name.toLowerCase()||
    approvedReview.copyScope!==scope)
    throw Error('Source or destination changed since review. Pull and study Repo A again before publishing.');
   const value=String(approvedReview.branch||'').trim();
   branch=baseName(value);
   if(fixedDevelopment&&branch!==targetBranch)throw Error('ATGV: Workspace must push to '+targetBranch+'. Pull & Study Again.');
   if(!fixedDevelopment&&branch===base)throw Error('Destination branch must differ from base '+base+'.');
   if(!String(approvedReview.commitMessage||'').trim()||String(approvedReview.commitMessage).length>12000)throw Error('Enter a commit message up to 12000 characters.');
   if(!branchOnly){
    if(!String(approvedReview.prTitle||'').trim()||String(approvedReview.prTitle).length>110)throw Error('Enter a PR title up to 110 characters.');
    if(!String(approvedReview.prDescription||'').trim()||String(approvedReview.prDescription).length>4000)throw Error('Enter a short PR description (up to 4000 characters).');
   }
   validateReviewPresentation(approvedReview,sha,{branchOnly,...namingMetadata});
  }
  if(!mirror&&deletedSourceFiles.length){
   if(!await approveSourceDeletions(deletedSourceFiles))throw Error('Local source deletions were not approved. No changes published.');
  }
  const verifyLocalSelection=async()=>{if(sourceRoot&&(await runner('git',['rev-parse','HEAD'],{cwd:cloned})!==sha||JSON.stringify(await sourceDeletions(cloned,scope,runner))!==JSON.stringify(deletedSourceFiles)))throw Error('Folder A changed during publication. Review again.');};
  await verifyLocalSelection();
  await notify('source','Source HEAD verified. '+(approvedReview?'Using reviewed branch and commit details.':'Using source commit and PR metadata.'));
  await runner('git',['check-ref-format','--branch',branch],{cwd:destRoot});
  await notify('preflight',files.length+' tracked files; checking '+destination.name+' / '+base+'…');
  await runner('git',['fetch','origin','+refs/heads/'+base+':refs/remotes/origin/'+base],{cwd:destRoot,timeout:180000,env:destinationEnv});
  if(approvedReview?.baseSha||(sourceRoot&&oldBranch===base)){
   const baseSha=await runner('git',['rev-parse','refs/remotes/origin/'+base],{cwd:destRoot});
   if(approvedReview?.baseSha&&baseSha!==approvedReview.baseSha)throw Error('Repo B upstream base changed after review. Pull & Study Again before publishing.');
   if(sourceRoot&&oldBranch===base){
    const behind=await fastForwardCleanCheckout({root:destRoot,remote:baseSha,label:'Folder B',runner,env:destinationEnv});
    if(behind)await notify('destination','Folder B fast-forwarded by '+behind+' commit(s) on '+base+'.');
   }
  }
  let mirrorDeletes=[];
  if(mirror){
   const entries=parseTreeEntries(await runner('git',['ls-tree','-r','-z','refs/remotes/origin/'+base],{cwd:destRoot}));
   mirrorDeletes=mirrorRemovalPlan([...entries.keys()],files,scope,flatRelease);
   if(flatRelease){
    const publisher=require('./repo-sync-release-publisher'),kind=publisher.pairFor(source,destination).kind;
    for(const rel of mirrorDeletes.filter(x=>x==='release/release.json'||/^release-artifacts\/[^/]+\/release\.json$/.test(x))){
     const prior=JSON.parse(await runner('git',['show','refs/remotes/origin/'+base+':'+rel],{cwd:destRoot}));
     if(prior.sourceRepository===source.name&&publisher.compareTags(prior.releaseTag,release.tag,kind)>0)
      throw Error('Destination contains a newer managed release. No downgrade.');
    }
   }
   const deletions=[...new Set([...mirrorDeletes,...deletedSourceFiles])].sort();
   if(deletions.length&&!await approveSourceDeletions(deletions))throw Error('Mirror deletions were not approved. No changes published.');
  }
  const remoteBranch=(await runner('git',['ls-remote','--heads','origin','refs/heads/'+branch],{cwd:destRoot,env:destinationEnv})).trim();
  if(fixedDevelopment){
   const actualDevelopment=String(remoteBranch||'').split(/\r?\n/).find(line=>line.endsWith('\t'+developmentRef))?.split('\t')[0]||'';
   if(actualDevelopment!==developmentSha)throw Error('Destination development changed after review. Pull & Study Again.');
   const local=await runner('git',['branch','--list',targetBranch],{cwd:destRoot});
   if(local){
    if(!developmentSha)throw Error('Repo B has an unpublished development branch. Reconcile it before publishing; no local commits were overwritten.');
    if(oldBranch!==targetBranch)await runner('git',['switch',targetBranch],{cwd:destRoot});
    switched=true;
    await fastForwardCleanCheckout({root:destRoot,remote:developmentSha,label:'Folder B development',runner,env:destinationEnv});
   }else{
    await runner('git',['switch','-c',targetBranch,'refs/remotes/origin/'+base],{cwd:destRoot});
    switched=true;
   }
  }else if(remoteBranch){
   throw Error('Repo B branch '+branch+' already exists. Pull & Study Again to select an unused branch; no branch was overwritten.');
  }else{
   const local=await runner('git',['branch','--list',branch],{cwd:destRoot});
   if(local)throw Error('Repo B has an unpublished branch '+branch+'. Resolve or publish it before reusing the name.');
   await runner('git',['switch','-c',branch,'refs/remotes/origin/'+base],{cwd:destRoot});
   switched=true;
  }
  if(mirror){
   await notify('copy','Removing '+mirrorDeletes.length+' obsolete tracked paths from Folder B…');
   for(const rel of mirrorDeletes){
    await destinationFileSafe(destRoot,rel);
    await runner('git',['rm','--',rel],{cwd:destRoot});
   }
  }
  await notify('copy','Copying '+files.length+' eligible files into '+branch+'…');
  for(const rel of files){
   const dest=await destinationFileSafe(destRoot,rel);
   await fs.mkdir(path.dirname(dest),{recursive:true});
   await fs.copyFile(path.join(cloned,...rel.split('/')),dest);
  }
  // Apply only explicitly approved A deletions; preserve unrelated destination files.
  for(const rel of (mirror?[]:deletedSourceFiles)){
   await destinationFileSafe(destRoot,rel);
   await runner('git',['rm','--ignore-unmatch','--',rel],{cwd:destRoot});
  }
  await verifyLocalSelection();
  // Release assets are copied with the reviewed code in the same commit.
  const releaseFiles=[],removedReleaseFiles=[];
  let verified=[],staging;
  if(release?.assets?.length){
   try{
   if(flatRelease){
    // The bytes in A were verified before any B branch was created.
    await readManagedSourceRelease(cloned,runner);
    staging=path.join(cloned,'release');
    verified=sourceReleaseVerified;
   }else{
    staging=path.join(temp,'verified-release');
    verified=await downloadVerifiedRelease({source,sourcePat,release,requiredAssets,staging,githubApi,notify});
   }
   if(distribution){
    const publisher=require('./repo-sync-release-publisher');
    const kind=publisher.pairFor(source,destination).kind;
    const tracked=await runner('git',['ls-files','-z','--','release-artifacts'],{cwd:destRoot});
    for(const file of tracked.split('\0').filter(f=>/^release-artifacts\/[^/]+\/release\.json$/.test(f))){
     const prior=JSON.parse(await fs.readFile(await destinationFileSafe(destRoot,file),'utf8'));
     if(prior.sourceRepository===source.name&&publisher.compareTags(prior.releaseTag,release.tag,kind)>0)throw Error('Destination contains a newer managed release');
    }
   }
   }catch(error){
    if(distribution)throw Error('Required release verification failed: '+String(error.message||error).slice(0,350)+'. No destination branch or PR was published.');
    release=null;verified=[];releaseNotice='Optional release verification failed; source sync continues.';await notify('release',releaseNotice);
   }
  }
  if(release?.assets?.length){
   githubApiDefault.safeReleaseComponent(release.tag);
   for(const asset of verified){
    githubApiDefault.safeReleaseComponent(asset.name);
    const relative=(flatRelease?'release/':'release-artifacts/'+release.tag+'/')+asset.name;
    const target=await destinationFileSafe(destRoot,relative);
    await fs.mkdir(path.dirname(target),{recursive:true});
    await fs.copyFile(path.join(staging,asset.name),target);releaseFiles.push(relative);
   }
   const manifestRelative=(flatRelease?'release/':'release-artifacts/'+release.tag+'/')+'release.json';
   if(releaseFiles.includes(manifestRelative))throw Error('Release contains a reserved manifest filename.');
   const manifestTarget=await destinationFileSafe(destRoot,manifestRelative);
   await fs.mkdir(path.dirname(manifestTarget),{recursive:true});
   if(flatRelease)await fs.copyFile(path.join(cloned,'release','release.json'),manifestTarget);
   else await fs.writeFile(manifestTarget,JSON.stringify({
    schema:1,sourceRepository:source.name,sourceBranch:chosenBranch,
    sourceCommit:sha,codeVersion:facts.project.version||null,
    releaseTag:release.tag,releaseName:release.name,releaseUrl:release.url,
    releaseTargetCommitish:release.targetCommitish,releasePublishedAt:release.publishedAt,
    releaseVersion:distribution?require('./repo-sync-release-publisher').tagInfo(release.tag,require('./repo-sync-release-publisher').pairFor(source,destination).kind).version:null,
    matchesSourceCommit:release.targetCommitish===sha,
    assets:verified
   },null,2)+'\n','utf8');
   releaseFiles.push(manifestRelative);
   if(distribution){
    const tracked=await runner('git',['ls-files','-z','--','release-artifacts'],{cwd:destRoot});
    removedReleaseFiles.push(...await pruneManagedReleaseArtifacts({root:destRoot,tracked:tracked.split('\0').filter(Boolean),sourceName:source.name,keepTag:release.tag,runner}));
   }
  }
  if(distribution&&(!release||releaseFiles.length!==release.assets.length+1))throw Error('Required release files were not copied into Folder B. No PR was published.');
  // Stage as git add . would, then prevent any unexpected file from being committed.
  if(mirror){
   for(let i=0;i<files.length;i+=100)await runner('git',['add','-f','--',...files.slice(i,i+100)],{cwd:destRoot});
  }else await runner('git',['add','-A','--','.'],{cwd:destRoot});
  // Force-stage only exact verified release paths; ordinary ignore rules remain intact.
  if(releaseFiles.length){
   await notify('release','Staging '+releaseFiles.length+' verified release files (including manifest)…');
   try{
    await runner('git',['add','-f','--',...releaseFiles],{cwd:destRoot});
   }catch(error){
    throw Error('Could not explicitly stage verified release files; no PR was published. '+String(error.message||error).slice(0,500));
   }
   const tracked=await runner('git',['ls-files','--cached','-z','--',...releaseFiles],{cwd:destRoot});
   const indexed=new Set(tracked.split('\0').filter(Boolean));
   const missing=releaseFiles.filter(file=>!indexed.has(file));
   if(missing.length)
    throw Error('Verified release files are missing from Git staging: '+missing.slice(0,5).join(', ')+'. No PR was published.');
  }
  // Verify actual release bytes rather than accepting a filter-generated pointer.
  const releaseBlobs=new Map();
  for(const rel of releaseFiles){
   const expected=await runner('git',['hash-object','--no-filters','--',rel],{cwd:destRoot});
   const indexed=await runner('git',['rev-parse','--verify',':'+rel],{cwd:destRoot});
   if(expected!==indexed)throw Error('Git altered release artifact bytes during staging: '+rel+'. No PR was published.');
   releaseBlobs.set(rel,expected);
  }
  if(mirror){
   let index=parseTreeEntries(await runner('git',['ls-files','--stage','-z'],{cwd:destRoot}),true);
   for(const mode of ['100644','100755']){
    const fix=files.filter(rel=>sourceEntries.get(rel)?.mode===mode&&index.get(rel)?.mode!==mode);
    for(let i=0;i<fix.length;i+=100)await runner('git',['update-index','--chmod='+(mode==='100755'?'+x':'-x'),'--',...fix.slice(i,i+100)],{cwd:destRoot});
   }
   index=parseTreeEntries(await runner('git',['ls-files','--stage','-z'],{cwd:destRoot}),true);
   const altered=files.filter(rel=>sourceEntries.get(rel)?.sha!==index.get(rel)?.sha||sourceEntries.get(rel)?.mode!==index.get(rel)?.mode);
   if(altered.length){
    await notify('copy','Preserving '+altered.length+' exact reviewed Git blob(s) despite destination line-ending or filter differences…');
    for(const rel of altered)await stageExactSourceBlob({sourceRoot:cloned,destRoot,rel,entry:sourceEntries.get(rel),runner});
    index=parseTreeEntries(await runner('git',['ls-files','--stage','-z'],{cwd:destRoot}),true);
   }
   verifyMirrorEntries(files,sourceEntries,index);
   const extras=mirrorRemovalPlan([...index.keys()],[...files,...releaseFiles],scope,flatRelease);
   if(extras.length)throw Error('Folder B still contains obsolete tracked files: '+extras.slice(0,5).join(', ')+'. No commit or push was made.');
  }
  const staged=await runner('git',['diff','--cached','--name-only','-z'],{cwd:destRoot});
  const changedFiles=staged.split('\0').filter(Boolean);
  const allowed=new Set([...files,...releaseFiles,...removedReleaseFiles,...deletedSourceFiles,...mirrorDeletes]);
  await verifyLocalSelection();
  if(changedFiles.some(file=>!allowed.has(file)))
   throw Error('Unexpected files staged outside the approved copy scope. No commit or push was made.');
  if(!changedFiles.length){
   if(fixedDevelopment){
    if(await readDevelopment()!==developmentSha)throw Error('Destination development changed after review. Pull & Study Again.');
    if(!developmentSha){
     await require('./repo-sync-push-guard').publish({git:args=>runner('git',args,{cwd:destRoot,timeout:180000,env:destinationEnv}),args:['push','--force-with-lease='+developmentRef+':','--set-upstream','origin','HEAD:'+developmentRef]});
     pushed=true;
     if(await readDevelopment()!==await runner('git',['rev-parse','HEAD'],{cwd:destRoot}))throw Error('Cannot verify created development branch.');
    }
    const existingPr=!branchOnly&&developmentSha?await githubApi.findOpenPr(destination,destPat,{branch,base:prBase}):'';
    return {unchanged:true,prUrl:existingPr,message:'Destination '+targetBranch+' already contains the reviewed files.'+(!developmentSha?' Branch created.':''),sourceSha:sha,sourceBranch:chosenBranch,branch,base:prBase,fileCount:0};
   }
   if(!remoteBranch){
    await runner('git',['switch',oldBranch],{cwd:destRoot});
    await runner('git',['branch','-D',branch],{cwd:destRoot});
   }
   switched=false;
   const existingPr=remoteBranch?await githubApi.findOpenPr(destination,destPat,{branch,base}):'';
   return {unchanged:true,prUrl:existingPr,message:'Repo B already has the same eligible files from Repo A '+chosenBranch+'.'+(existingPr?' Existing PR: '+existingPr:''),sourceSha:sha,sourceBranch:chosenBranch,branch,fileCount:files.length};
  }
  let commitMessage=approvedReview?String(approvedReview.commitMessage).trim():sourceChangeCommit(sourceMessage,namingFiles,namingMetadata);
  if(matchSourceBranch)commitMessage=sourceCopyMessage(commitMessage,source.name,chosenBranch,sha,hasCopilotTrailer(sourceMessage)||approvedReview?.copilotContributed===true);
  else if(fixedDevelopment&&(hasCopilotTrailer(sourceMessage)||approvedReview?.copilotContributed===true)&&!hasCopilotTrailer(commitMessage))commitMessage+='\n\n'+COPILOT_TRAILER;
  await notify('commit','Committing the reviewed change…');
  await runner('git',['commit','-m',commitMessage],{cwd:destRoot,timeout:180000});
  if(fixedDevelopment&&String(await runner('git',['log','-1','--format=%B'],{cwd:destRoot})).trim()!==commitMessage)throw Error('Destination commit attribution or source provenance changed. No push made.');
  if(mirror){
   const committed=parseTreeEntries(await runner('git',['ls-tree','-r','-z','HEAD'],{cwd:destRoot}));
   verifyMirrorEntries(files,sourceEntries,committed);
   const extras=mirrorRemovalPlan([...committed.keys()],[...files,...releaseFiles],scope,flatRelease);
   if(extras.length)throw Error('Committed Folder B contains obsolete paths: '+extras.slice(0,5).join(', ')+'. No push was made.');
  }
  for(const [rel,expected] of releaseBlobs){
   const actual=await runner('git',['rev-parse','--verify','HEAD:'+rel],{cwd:destRoot});
   if(actual!==expected)throw Error('Committed release artifact differs from verified bytes: '+rel+'. No PR was published.');
  }
  await notify('push','Pushing '+branch+' using the destination PAT…');
  // An empty expected ref means the remote branch must still not exist at push
  // time, even if another actor creates it after the earlier preflight check.
  if(fixedDevelopment){
   const reviewedBase=await runner('git',['rev-parse','refs/remotes/origin/'+base],{cwd:destRoot});
   if(reviewedBase!==approvedReview.baseSha||await runner('git',['rev-parse','HEAD^'],{cwd:destRoot})!==reviewedBase)throw Error('Development commit is not based on the reviewed destination revision. No push made.');
   // Exact lease protects concurrent writers; verified parent ensures this is
   // strictly a fast-forward (or initial creation), never a history rewrite.
   await require('./repo-sync-push-guard').publish({git:args=>runner('git',args,{cwd:destRoot,timeout:180000,env:destinationEnv}),args:['push','--force-with-lease='+developmentRef+':'+developmentSha,'--set-upstream','origin','HEAD:'+developmentRef]});
  }else await require('./repo-sync-push-guard').publish({git:args=>runner('git',args,{cwd:destRoot,timeout:180000,env:destinationEnv}),args:['push','--force-with-lease=refs/heads/'+branch+':','--set-upstream','origin',branch]});
  pushed=true;
  if(releaseBlobs.size||fixedDevelopment){
   const local=await runner('git',['rev-parse','HEAD'],{cwd:destRoot});
   const refs=await runner('git',['ls-remote','--heads','origin','refs/heads/'+branch],{cwd:destRoot,env:destinationEnv});
   const remote=String(refs||'').split(/\r?\n/).find(line=>line.endsWith('\trefs/heads/'+branch))?.split('\t')[0];
   if(remote!==local)throw Error('Cannot verify pushed release commit. PR not published; inspect Folder B.');
   if(releaseBlobs.size)await notify('release','Verified '+releaseBlobs.size+' release files in pushed destination commit.');
  }
  const result={branch,sourceBranch:chosenBranch,sourceSha:sha,sourceRepo:source.name,destinationRepo:destination.name,
   base:prBase,fileCount:changedFiles.length,codeVersion:facts.project.version||'',releaseTag:release?.tag||'',
   releaseAssetCount:release?.assets?.length||0,releaseArtifactPaths:releaseFiles,removedReleaseFiles,releaseNotice,commitMessage,
   sourcePrUrl:sourcePr?.url||'',excludedSourceCommitFiles,deletedSourceFiles,mirrorDeletes,newerSourceHead};
  if(branchOnly)return result;
  const details=prDetails({source,destination,sha,scope,base:prBase,branch,count:changedFiles.length,changedFiles,sourceBranch:chosenBranch,sourceMessage,sourceCommitFiles});
  let body=details.body;
  if(approvedReview){
   body=String(approvedReview.prDescription).trim();
   if(release?.assets?.length&&body.split(/\r?\n/).filter(Boolean).length<10)
    body+='\n- Release artifacts: '+release.tag+' ('+release.assets.length+' assets, with SHA-256 manifest)';
   await notify('pr','Using the approved PR title and description…');
  }else if(sourcePr){
   body=formatPrDetails(sourcePr.body,readableTitle(sourceMessage,sourceCommitFiles));
   await notify('pr','Preparing source PR #'+sourcePr.number+' details as bullet points…');
  }else{
   await notify('pr','No matching source PR; preparing a factual destination description…');
   let summary='';
   try{summary=String(await describePr({sourceRepo:source.name,sourceBranch:chosenBranch,sourceSha:sha,destinationRepo:destination.name,base:prBase,branch,sourceMessage,sourceCommitFiles,changedFiles:changedFiles.slice(0,80)})||'').trim().slice(0,550);}
   catch{await notify('pr','AI PR summary unavailable; using verified source metadata.');}
   if(!summary)summary=String(aiPlan.prDescription||'').trim().slice(0,550);
   if(summary)body=summary+'\n'+details.body;
   if(excludedSourceCommitFiles.length)body+='\n- Excluded source-commit paths (not copied): '+excludedSourceCommitFiles.slice(0,12).map(x=>'\x60'+x+'\x60').join(', ');
   body=formatPrDetails(body,details.title);
  }
  await notify('pr','Creating or reusing the review PR via GitHub HTTPS API for '+branch+'…');
  const prTitle=approvedReview?String(approvedReview.prTitle).trim():formatSubject(sourcePr?sourcePr.title:commitSubject(sourceMessage));
  const prUrl=await githubApi.findOpenPr(destination,destPat,{branch,base:prBase})||
   await githubApi.createPr(destination,destPat,{branch,base:prBase,title:prTitle,body});
  return {...result,prUrl};
 }catch(e){
  const suffix=switched?' Repo B remains on branch '+branch+(pushed?' (already pushed)':'')+' for review.':'';
  throw Error(e.message+suffix);
 }finally{await fs.rm(temp,{recursive:true,force:true}).catch(()=>{});}
}
module.exports={assertSourceFileSize,sourceCopyMessage,hasCopilotTrailer,validateDistributionSource,stageExactSourceBlob,verifyMirrorEntries,releaseInventory,readManagedSourceRelease,restoreManagedSourceRelease,materializeSourceRelease,downloadVerifiedRelease,mirrorCodePath,mirrorRemovalPlan,parseTreeEntries,sourceDeletions,fastForwardCleanCheckout,prepareSourceCheckout,releaseBasedName,sourceChangeCommit,githubUrl,baseName,scopeName,isAllowedPath,commitSubject,genericMessage,meaningfulSubject,readableTitle,branchType,branchName,stripCommitHashSuffix,formatSubject,formatCommitMessage,formatPrDetails,validateReviewPresentation,prDetails,patEnvironment,aiSyncPlan,readSourceFacts,inspectSourceCode,sync,pruneManagedReleaseArtifacts};
