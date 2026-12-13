'use strict';
// Branch-based Developer Workspace. Tests are enforced by stage; the globe action starts a selected preview.
const fs=require('node:fs/promises'),path=require('node:path');
const {execFile}=require('node:child_process'),exec=require('node:util').promisify(execFile);
const pipeline=require('./developer-br-pipeline'),tdd=require('./developer-tdd');
const auth=require('./github-handoff-auth'),driver=require('./developer-git'),testing=require('./developer-stage-testing');
const {checkPath}=require('./ux-ticket-designs');
const {samePath}=require('./project-development-sandbox');
const {requireAncestor}=require('./git-ancestry');
const {prepareStageBranch}=require('./developer-stage-branch');
const recovery=require('./developer-stage-recovery');
const concurrent=require('./developer-concurrent-br');
const stages=['pre','initial','full'],messages={pre:'pre development',initial:'initial development',full:'full development'};
const COAUTHOR='Co-authored-by: Copilot <copilot@github.com>';
const SHA=/^[a-f0-9]{40}$/;
function branch(id){if(!/^BR-\d{1,6}$/.test(id))throw Error('Invalid BR number.');return id;}
function marker(stage,scope,noChange=false,legacy=false){
 if(!stages.includes(stage)||!SHA.test(scope.approvalSha)||!/^\d{1,20}$/.test(String(scope.revision)))throw Error('Invalid stage identity.');
 return messages[stage]+'\n\n'+COAUTHOR+'\nATGV-BR: '+branch(scope.brId)+'\nATGV-Revision: '+scope.revision+'\nATGV-Stack: '+scope.approvalSha+'\nATGV-Tests: '+(legacy?'skipped':testing.policy(stage))+(noChange?'\nATGV-No-Change: existing source retained; stage recorded':'');
}
function stageOf(message,scope){
 return stages.find(s=>[marker(s,scope),marker(s,scope,true),marker(s,scope,false,true),marker(s,scope,true,true)].includes(String(message).trim()))||'';
}
function tested(message,stage,scope){return stage!=='pre'&&[marker(stage,scope),marker(stage,scope,true)].includes(String(message).trim());}
function next(stage){return stages[stages.indexOf(stage)+1]||'full';}
function previewSource(stage,root,repo,id){
 branch(id);
 if(stage==='pre')return path.join(root,'artifacts','output',id,'application');
 return path.join(path.dirname(repo),'.atgv-stage-worktrees',stage==='full'?'development':id);
}
const exists=p=>fs.lstat(p).catch(e=>e.code==='ENOENT'?null:Promise.reject(e));
async function transport(repo,owner,name,token,check){
 const url=auth.identity(owner,name),env=auth.authEnvironment(url,token),git=(cwd,...args)=>pipeline.runGit(cwd,...args);
 const [read,write,expanded]=await Promise.all([git(repo,'remote','get-url','--all','origin'),git(repo,'remote','get-url','--push','--all','origin'),git(repo,'ls-remote','--get-url',url)]);
 if(![read,write].every(v=>!v.includes('\n')&&driver.matchesGithubRepo(v,owner,name))||expanded!==url)throw Error('Project GitHub origin differs from settings.');
 const network=async(...args)=>{check();try{return String((await exec('git',args,{cwd:repo,env,timeout:120000,maxBuffer:4*1024*1024,windowsHide:true})).stdout||'').trim();}catch{throw Error('GitHub fetch/push failed; check access, branch rules or concurrent updates.');}};
 const ref=b=>'refs/heads/'+(b==='development'?b:branch(b));
 async function remote(b){const r=ref(b),out=await network('ls-remote','--heads',url,r);if(!out)return '';const [sha,key,...rest]=out.split(/\s+/);if(!SHA.test(sha)||key!==r||rest.length)throw Error('Unexpected remote ref.');return sha;}
 async function fetch(b){const before=await remote(b);if(!before)return '';const dest='refs/remotes/atgv-stage/'+b;const shallow=await git(repo,'rev-parse','--is-shallow-repository');await network('fetch',...(shallow==='true'?['--unshallow']:[]),'--no-tags','--no-recurse-submodules',url,'+'+ref(b)+':'+dest);const actual=await git(repo,'rev-parse',dest);if(actual!==before||await remote(b)!==before)throw Error('Remote branch changed during fetch. Retry.');return before;}
 async function push(b,sha,expected){if(!SHA.test(sha)||expected&&!SHA.test(expected))throw Error('Invalid publication SHA.');if(expected)await requireAncestor(git,repo,expected,sha,'BR branch publication');check();await network('push','--force-with-lease='+ref(b)+':'+expected,url,sha+':'+ref(b));if(await remote(b)!==sha)throw Error('Remote branch verification failed.');}
 return {remote,fetch,push,git};
}
async function checkout(root,repo,folder,sha,git,{branchName=''}={}){
 if(!SHA.test(sha))throw Error('Invalid checkout SHA.');
 await checkPath(root,path.join(folder,'.atgv-path-check'));await fs.mkdir(path.dirname(folder),{recursive:true});
 await checkPath(root,path.join(folder,'.atgv-path-check'));
 const common=async p=>fs.realpath(await git(p,'rev-parse','--path-format=absolute','--git-common-dir'));
 const expected=await common(repo);
 if(await exists(folder)){
  const st=await fs.lstat(folder);if(!st.isDirectory()||st.isSymbolicLink()||!samePath(await fs.realpath(folder),folder))throw Error('Unsafe development checkout path.');
  const actual=await driver.repository(folder);
  if(!samePath(actual.root,folder)||!samePath(await common(folder),expected)||actual.branch!==branchName||!actual.clean)throw Error('Development checkout contains local changes or has another identity. Existing files preserved: '+folder);
  if(actual.sha!==sha){
   await requireAncestor(git,repo,actual.sha,sha,'Existing development checkout');
   if(branchName)await git(folder,'merge','--ff-only',sha);
   else await git(folder,'checkout','--detach',sha);
  }
 }else if(branchName){
  const existing=await git(repo,'rev-parse','--verify','refs/heads/'+branchName).catch(()=> '');
  if(existing){await requireAncestor(git,repo,existing,sha,'Existing local BR branch');await git(repo,'worktree','add',folder,branchName);if(existing!==sha)await git(folder,'merge','--ff-only',sha);}
  else await git(repo,'worktree','add','-b',branchName,folder,sha);
 }else await git(repo,'worktree','add','--detach',folder,sha);
 const actual=await driver.repository(folder);
 if(actual.sha!==sha||actual.branch!==branchName||!samePath(await common(folder),expected))throw Error('Checkout verification failed.');
 return folder;
}
// Only BR-specific review artifacts are sent as references, not credentials,
// diagnostics, arbitrary uploads or unrelated BRs. Source remains untrusted.
async function references(root,id){
 const result=[];let budget=48000;
 const dir=path.join(root,'artifacts','output',branch(id),'prototype');
 async function walk(folder,depth){
  if(depth>6||budget<=0||result.length>=30)return;
  await checkPath(root,path.join(folder,'.atgv-path-check'));
  const entries=await fs.readdir(folder,{withFileTypes:true}).catch(e=>e.code==='ENOENT'?[]:Promise.reject(e));
  for(const e of entries.sort((a,b)=>a.name.localeCompare(b.name))){
   if(budget<=0||result.length>=30)break;
   const p=path.join(folder,e.name);
   if(e.isSymbolicLink()||e.name.startsWith('.')||/^(node_modules|logs?|secrets?|credentials?|private)$/i.test(e.name))continue;
   if(e.isDirectory()){await walk(p,depth+1);continue;}
   if(!e.isFile()||!/^(design-reference\.json|index\.html|manifest\.json)$/.test(e.name))continue;
   await checkPath(root,p);const st=await fs.lstat(p);if(st.size>80000||st.nlink!==1)continue;
   const body=await fs.readFile(p,'utf8');if(/PRIVATE KEY|github_pat_|gh[pousr]_[A-Za-z0-9]{10,}|password\s*[:=]|api[_ -]?key\s*[:=]/i.test(body))continue;
   const content=body.slice(0,Math.min(10000,budget));budget-=content.length;result.push({path:path.relative(root,p),content});
  }
 }
 await walk(dir,0);return result;
}
async function pullRequest({api,owner,name,id,sha,net,check}){
 const query=new URLSearchParams({state:'all',head:owner+':'+id,base:'development',per_page:'100'});
 const rows=await api('/pulls?'+query);
 if(!Array.isArray(rows)||rows.length>=100)throw Error('Ambiguous BR pull request inventory.');
 const matches=rows.filter(p=>p.head?.ref===id&&p.base?.ref==='development'&&p.head?.repo?.full_name?.toLowerCase()===(owner+'/'+name).toLowerCase()&&p.base?.repo?.full_name?.toLowerCase()===(owner+'/'+name).toLowerCase());
 const matching=matches.filter(p=>p.head.sha===sha);
 if(matching.length>1||matches.some(p=>p.state==='open'&&p.head.sha!==sha))throw Error('Conflicting BR pull request; review manually.');
 let pr=matching[0];
 if(!pr){check();pr=await api('/pulls','POST',{title:id+' full development',head:id,base:'development',body:'ATGV Developer Workspace — automated integration requested. Full configured TDD/regression and build gates passed before this commit; production readiness remains subject to review. GitHub branch protections remain in force.'});}
 if(!Number.isInteger(pr.number))throw Error('Invalid pull request response.');
 const detail=await api('/pulls/'+pr.number);
 if(detail.head?.sha!==sha||detail.head?.ref!==id||detail.base?.ref!=='development'||detail.base?.repo?.full_name?.toLowerCase()!==(owner+'/'+name).toLowerCase())throw Error('PR source changed.');
 if(!detail.merged){
  if(detail.state!=='open')throw Error('PR was closed without merging. Review manually.');
  check();if(await net.remote(id)!==sha)throw Error('BR branch changed before merge.');
  const base=await net.fetch('development');
  await requireAncestor(net.git,net.repo,base,sha,'Development advanced or could not be verified before PR merge')
  const merged=await api('/pulls/'+pr.number+'/merge','PUT',{sha,merge_method:'merge'});
  if(merged.merged!==true)throw Error('GitHub did not merge PR; review required checks and branch protection.');
 }
 const verified=await api('/pulls/'+pr.number);
 if(!verified.merged||verified.head?.sha!==sha||!SHA.test(verified.merge_commit_sha||''))throw Error('Merge not verified.');
 const development=await net.fetch('development');
 await requireAncestor(net.git,net.repo,verified.merge_commit_sha,development,'PR merge receipt');
 await requireAncestor(net.git,net.repo,sha,development,'Merged BR source verification');
 return {pr:pr.number,mergeSha:verified.merge_commit_sha,development};
}
// Inspect first-parent history in one bounded Git call. Ordinary commits do
// not erase a stage receipt. A different revision/stack is a hard boundary.
async function stageReceipt(git,repo,sha,scope,wanted=''){
 const raw=await git(repo,'log','--first-parent','-n','512','--format=%H%x00%B%x00',sha);
 const parts=raw.split('\0');
 for(let i=0;i+1<parts.length;i+=2){
  const cursor=parts[i].trim(),message=parts[i+1].trim();
  if(!SHA.test(cursor))throw Error('Invalid stage history response.');
  const stage=stageOf(message,scope);
  if(stage&&(!wanted||wanted===stage))return {stage,sha:cursor,message,changed:cursor!==sha};
  if(!stage&&message.split(/\r?\n/).includes('ATGV-BR: '+scope.brId))break;
 }
 return {stage:'',sha,message:'',changed:false};
}
async function executeStage({root,repo,owner,name,token,scope,stage,api,generate,check,progress=async()=>{},validateCandidate}){
 const id=branch(scope.brId),net=await transport(repo,owner,name,token,check);net.repo=repo;
 const folder=previewSource('initial',root,repo,id);
 // Recover a locally verified commit before changing the remote baseline.
 const remoteBefore=await net.fetch(id);
 if(remoteBefore){
  const pending=await recovery.open({git:net.git,repo,scope,stage,base:remoteBefore});
  const candidate=pending.state.commit;
  if(candidate&&SHA.test(candidate)&&await exists(folder)){
   const local=await driver.repository(folder);
   if(local.clean&&local.branch===id&&local.sha===candidate&&await net.git(folder,'rev-parse','HEAD^')===remoteBefore&&stageOf(await net.git(folder,'log','-1','--format=%B',candidate),scope)===stage){
    await progress('code','Resuming verified local commit '+candidate.slice(0,12)+'; no AI generation or tests repeated.');
    check();await net.push(id,candidate,remoteBefore);await pending.clear();
   }
  }
 }
 // A previously merged, exact full receipt needs no new baseline or AI work.
 if(stage==='full'&&remoteBefore){
  const completed=await remoteStage({root,repo,owner,name,token,scope,check,api});
  if(completed?.stage==='full'&&completed.pr&&completed.commit===await net.remote(id))return {...completed,worktree:folder};
 }
 const {development,remote}=await prepareStageBranch({net,repo,id,approvalSha:scope.approvalSha,stage,check,progress,validateCandidate});
 await progress('analyze','Pulling and checking out '+id+' at '+remote.slice(0,12));
 await checkout(root,repo,folder,remote,net.git,{branchName:id});
 const prior=await stageReceipt(net.git,folder,remote,scope),previous=prior.stage,verified=!!previous&&!prior.changed&&tested(prior.message,previous,scope);
 const historicalTests=!!previous&&tested(prior.message,previous,scope);
 if(previous==='initial'&&!tested(prior.message,'initial',scope)&&stage==='full')throw Error('Run Initial Development again to establish a minimal TDD receipt before Full Development.');
 if(previous==='full'&&!verified&&!prior.changed)throw Error('Legacy untested Full Development receipt cannot be merged or certified. Review the BR branch and rerun tested development from its initial baseline.');
 if(previous==='full'&&stage==='full'&&verified){
  const merged=await pullRequest({api,owner,name,id,sha:remote,net,check});
  return {stage,commit:remote,branch:id,worktree:folder,...merged,testsRun:true,testPolicy:testing.policy(stage),buildPassed:true};
 }
 if(previous===stage&&(stage==='pre'||verified)){
  if(stage==='pre')await checkout(root,repo,previewSource('pre',root,repo,id),remote,net.git);
  return {stage,commit:remote,branch:id,worktree:stage==='pre'?previewSource('pre',root,repo,id):folder,testsRun:verified,testPolicy:verified?testing.policy(stage):'skipped',buildPassed:false};
 }
 if(next(previous)!==stage&&!(previous==='initial'&&stage==='initial'&&!verified)&&!(previous==='full'&&stage==='full'&&prior.changed))throw Error('Previous stage or BR revision differs from remote branch. Review existing branch before continuing.');
 if(stage==='pre')await requireAncestor(net.git,repo,development,remote,'Pre-development baseline');
 if(previous==='initial'&&stage==='full'&&historicalTests&&prior.changed)await progress('analyze','Recovered Initial Development receipt; changed BR files will be revalidated by Full TDD.');
 let reference=await references(root,id);
 if(stage!=='pre'){
  const output=previewSource('pre',root,repo,id);
  // Restore the pre-stage output on a new workstation from its exact commit.
  const preReceipt=await stageReceipt(net.git,folder,remote,scope,'pre');
  if(!preReceipt.stage)throw Error('Pre-development source receipt is missing.');
  const preSha=preReceipt.sha;
  await checkout(root,repo,output,preSha,net.git);
  reference=[...reference,...(await pipeline.snapshotSource(output,12)).previews.map(x=>({...x,path:'artifacts/output/'+id+'/application/'+x.path}))];
 }
 const snapshots=[];let committed=false;
 const checkpoint=await recovery.open({git:net.git,repo,scope,stage,base:remote});
 try{
 const suite=await testing.prepare({stage,folder,repo,generate:args=>generate({...args,reference}),check,progress,snapshots,checkpoint});
 const source=await pipeline.snapshotSource(folder,30);
 await progress('plan','Analyzing '+id+' · '+testing.summary(stage));
 let written=[],proof,repairFeedback='';
 for(let attempt=0;attempt<(suite?3:1);attempt++){
 const generationKey=recovery.digest(JSON.stringify({stage,source,reference,repairFeedback,lockedTests:suite?.locked?.map(x=>({path:x.relative,content:x.content}))||[]}));
 const cached=checkpoint.state.green?.key===generationKey?checkpoint.state.green.raw:null;
 if(cached)await progress('plan','Resuming saved implementation candidate; validating against latest BR checkout.');
 const raw=cached||await generate({stage,source,reference,worktree:folder,testPhase:suite?'green':'',testEvidence:suite?.red?.map(x=>({passed:x.passed,logs:String(x.logs||'').slice(-3500)})),lockedTests:suite?.locked?.map(x=>({path:x.relative,content:x.content}))||[],repairFeedback});
 check();const manifest=tdd.guardManifest(raw,{kind:'code',allowEmpty:stage!=='pre'});
 const known=new Set(source.files),supplied=new Set(source.previews.filter(x=>!x.content.includes('source preview truncated')).map(x=>x.path));
 for(const file of manifest.files){
  if(/^design\//i.test(file.path)||!require('./project-predevelopment-output').allowedSource(file.path)||/(?:^|\/)(?:\.gitconfig|\.gitmodules|\.npmrc|\.netrc|\.ssh|\.aws|\.azure|artifacts|dist|coverage)(?:\/|$)/i.test(file.path))throw Error('Protected source path.');
  if(/-----BEGIN [^-]*PRIVATE KEY-----|(?:github_pat_|gh[pousr]_)[A-Za-z0-9_]{20,}/.test(file.content))throw Error('Potential credential in generated code.');
  if((known.has(file.path)||await exists(path.join(folder,...file.path.split('/'))))&&!supplied.has(file.path))throw Error('Existing file not supplied in full; narrow the BR before retrying.');
  await checkPath(folder,path.join(folder,...file.path.split('/')));
  const st=await exists(path.join(folder,...file.path.split('/')));if(st&&(st.nlink!==1||!st.isFile()))throw Error('Unsafe generated target.');
 }
 if((await driver.repository(folder)).sha!==remote)throw Error('BR checkout changed during generation.');
 const currentChanges=(await net.git(folder,'status','--porcelain','--untracked-files=all')).split('\n').filter(Boolean).map(line=>line.slice(3));
 if(currentChanges.some(name=>!suite?.written.includes(name)))throw Error('Unexpected checkout changes before implementation.');
 await checkpoint.save({green:{key:generationKey,raw:JSON.stringify(manifest)},phase:'implementation-generated'});
 const before=await tdd.snapshotBeforeChanges(folder,manifest.files);snapshots.push(...before);
 written=await pipeline.writeGenerated(folder,manifest.files);
 try{proof=suite?await suite.finish():{testsRun:false,testPolicy:'skipped',buildPassed:false};break;}
 catch(error){check();if(!suite||attempt===2)throw error;await tdd.assertLockedTests(suite.locked);await tdd.restoreChanges(before);snapshots.splice(snapshots.length-before.length,before.length);repairFeedback=String(error.message||error).slice(0,5000);await progress('green','Repairing failed test/build candidate '+(attempt+1)+'/2. Locked tests unchanged.');}
 }
 if(!proof)throw Error('Development test gate did not verify.');
 await checkpoint.save({phase:'tests-verified'});
 written.push(...(suite?.written||[]));
 check();if(await net.git(folder,'rev-parse','HEAD')!==remote)throw Error('BR checkout changed during tests.');
 const remaining=(await net.git(folder,'status','--porcelain','--untracked-files=all')).split('\n').filter(Boolean).map(line=>line.slice(3));
 if(remaining.some(name=>!written.includes(name)))throw Error('Unexpected source changes during tests or build; no commit made.');
 if(written.length)await net.git(folder,'add','--',...written);
 const staged=(await net.git(folder,'diff','--cached','--name-only','-z')).split('\0').filter(Boolean);
 if(staged.some(x=>!written.includes(x)))throw Error('Unexpected staged files.');
 if(stage==='pre'&&!staged.length)throw Error('Pre-development must implement an actual source change.');
 check();await progress('code','Committing '+messages[stage]+' · '+testing.summary(stage));
 // Empty initial/full manifests are explicit stage receipts, not fabricated code changes.
 const hooks=await fs.mkdtemp(path.join(root,'artifacts','.atgv-empty-hooks-'));
 try{await net.git(folder,'-c','core.hooksPath='+hooks,'-c','commit.gpgsign=false','commit','--allow-empty','-m',marker(stage,scope,!staged.length));}finally{await fs.rmdir(hooks).catch(()=>{});}
 committed=true;const commit=await net.git(folder,'rev-parse','HEAD');
 if(await net.git(folder,'rev-parse','HEAD^')!==remote)throw Error('Commit parent changed.');
 await checkpoint.save({commit,phase:'commit-pending-push'});
 check();const published=await concurrent.publish({net,repo,id,base:remote,commit,stage,check,progress,validateCandidate,message:marker(stage,scope,!staged.length),testFiles:suite?.written||[]});
 await checkpoint.clear();
 // A concurrent merge keeps the original commit as a parent; advance the clean worktree.
 if(published!==commit)await checkout(root,repo,folder,published,net.git,{branchName:id});
 let result={stage,commit:published,branch:id,worktree:folder,...proof,files:written};
 if(stage==='pre'){result.worktree=await checkout(root,repo,previewSource('pre',root,repo,id),published,net.git);}
 if(stage==='full'){await progress('verify','Creating and merging BR pull request; GitHub required checks remain enforced.');result={...result,...await pullRequest({api,owner,name,id,sha:published,net,check})};}
 return result;
 }catch(error){if(!committed&&await net.git(folder,'rev-parse','HEAD').catch(()=>null)===remote){await net.git(folder,'reset','--mixed',remote).catch(()=>{});await tdd.restoreChanges(snapshots.reverse());}throw error;}
}
async function remoteStage({root,repo,owner,name,token,scope,check,api}){
 const net=await transport(repo,owner,name,token,check),id=branch(scope.brId);
 const sha=await net.fetch(id);if(!sha)return null;
 const prior=await stageReceipt(net.git,repo,sha,scope),stage=prior.changed&&prior.stage==='full'?'initial':prior.stage,verified=!!stage&&!prior.changed&&tested(prior.message,stage,scope);
 const historicalInitial=prior.changed&&['initial','full'].includes(prior.stage)&&tested(prior.message,prior.stage,scope);
 if(!stage)return null;
 const previewVersions={};
 for(const name of ['pre','initial']){
  const receipt=await stageReceipt(net.git,repo,sha,scope,name);
  if(receipt.stage&&(name==='pre'||tested(receipt.message,name,scope)))previewVersions[name]=receipt.sha;
 }
 let result={stage,commit:sha,branch:id,worktree:previewSource(stage,root,repo,id),testsRun:verified||historicalInitial,testPolicy:verified||historicalInitial?testing.policy(stage):'skipped',requiresRevalidation:prior.changed,receiptCommit:prior.sha,previewVersions,buildPassed:stage==='full'&&verified};
 if(stage==='full'&&verified){
  const rows=await api('/pulls?'+new URLSearchParams({state:'all',head:owner+':'+id,base:'development',per_page:'100'}));
  if(!Array.isArray(rows)||rows.length>=100)throw Error('Ambiguous BR pull request inventory.');
  const matches=rows.filter(p=>p.head?.sha===sha&&p.head?.ref===id&&p.base?.ref==='development'&&p.head?.repo?.full_name?.toLowerCase()===(owner+'/'+name).toLowerCase()&&p.base?.repo?.full_name?.toLowerCase()===(owner+'/'+name).toLowerCase());
  if(matches.length>1)throw Error('Ambiguous BR pull request.');
  if(matches.length){const pr=await api('/pulls/'+matches[0].number);if(pr.merged&&pr.head?.sha===sha){const dev=await net.fetch('development');await requireAncestor(net.git,repo,sha,dev,'Remote BR completion verification');if(!SHA.test(pr.merge_commit_sha||''))throw Error('Full Development merge commit unavailable.');await requireAncestor(net.git,repo,pr.merge_commit_sha,dev,'Full Development preview merge verification');previewVersions.full=pr.merge_commit_sha;result={...result,pr:pr.number,mergeSha:pr.merge_commit_sha,development:dev};}}
 }
 return result;
}
// Preview only immutable successful stage commits. Never use the mutable BR
// worktree, which may contain a failed or unpublished later stage.
async function openSource({root,repo,owner,name,token,scope,stage,previewCommit,check}){
 const net=await transport(repo,owner,name,token,check),id=branch(scope.brId);
 if(!stages.includes(stage)||!SHA.test(previewCommit||''))throw Error('No verified development preview version is available.');
 const remote=await net.fetch(id);if(!remote)throw Error('BR branch not published.');
 if(stage==='full'){
  const development=await net.fetch('development');
  await requireAncestor(net.git,repo,previewCommit,development,'Full Development preview verification');
 }else{
  const historical=await stageReceipt(net.git,repo,remote,scope,stage);
  if(!historical.stage||historical.sha!==previewCommit||stage==='initial'&&!tested(historical.message,stage,scope))throw Error('Requested successful stage changed; refresh its preview.');
 }
 // Each successful version has an independent detached checkout.
 const folder=path.join(root,'artifacts','output',id,'stage-previews',stage+'-'+previewCommit);
 return checkout(root,repo,folder,previewCommit,net.git);
}
async function readCommittedDesign({repo,brId,worktree,expected}){
 const id=branch(brId),file='design/'+id+'/handoff.json';
 const text=await pipeline.runGit(worktree,'show','HEAD:'+file);
 if(Buffer.byteLength(text)>512*1024)throw Error('Committed design exceeds safe context limit.');
 const value=JSON.parse(text);
 if(JSON.stringify(value)!==JSON.stringify(expected))throw Error('Committed BR design changed before AI generation.');
 return value;
}
module.exports={branch,marker,stageOf,stageReceipt,next,previewSource,executeStage,remoteStage,openSource,readCommittedDesign};
