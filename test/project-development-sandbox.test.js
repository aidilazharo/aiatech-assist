'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const sandbox=require('../src/project-development-sandbox');
test('release source excludes runtime, credentials and dependencies',()=>{
 for(const file of ['frontend/src/App.tsx','backend/src/server.ts','atgv-preview/mock-services.mjs','package-lock.json'])assert.equal(sandbox.releaseSource(file),true);
 for(const file of ['.git/config','.env.local','node_modules/foo','logs/run.log','backend/data.sqlite','frontend/dist/app.js','../outside'])assert.equal(sandbox.releaseSource(file),false);
});

const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
test('stack runtime copy includes root and nested node_modules and preserves local edits',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-stack-runtime-'));
 try{
  const source=path.join(root,'stack'),target=path.join(root,'output');
  await fs.mkdir(target);
  for(const [name,body] of Object.entries({
   'package.json':'approved','node_modules/demo/index.js':'module',
   'frontend/node_modules/vite/bin/vite.js':'vite','backend/node_modules/demo/index.js':'backend',
   'frontend/dist/index.html':'built','backend/vendor/autoload.php':'vendor',
   'atgv-preview/mock.json':'{}','.git/config':'git','.env':'synthetic','.env.local':'synthetic',
   'backend/.ENV.production.local':'synthetic','backend/.env.test/settings':'synthetic',
   'artifacts/output/recursive.txt':'do not copy'
  })){
   const file=path.join(source,name);await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,body);
  }
  await fs.writeFile(path.join(target,'package.json'),'local changes');
  await fs.mkdir(path.join(target,'node_modules','demo'),{recursive:true});
  await fs.writeFile(path.join(target,'node_modules','demo','index.js'),'existing');
  if(process.platform!=='win32'){
   await fs.mkdir(path.join(source,'frontend/node_modules/.bin'));
   await fs.symlink('../vite/bin/vite.js',path.join(source,'frontend/node_modules/.bin/vite'));
  }
  await sandbox.copyStackRuntime(source,target,new Set(['package.json']));
  for(const [name,body] of Object.entries({
   'package.json':'local changes','node_modules/demo/index.js':'existing',
   'frontend/node_modules/vite/bin/vite.js':'vite','backend/node_modules/demo/index.js':'backend',
   'frontend/dist/index.html':'built','backend/vendor/autoload.php':'vendor','atgv-preview/mock.json':'{}'
  }))assert.equal(await fs.readFile(path.join(target,name),'utf8'),body);
  if(process.platform!=='win32')assert.equal(await fs.readFile(path.join(target,'frontend/node_modules/.bin/vite'),'utf8'),'vite');
  for(const name of ['.git','.env','.env.local','backend/.ENV.production.local','backend/.env.test','artifacts'])
   await assert.rejects(fs.lstat(path.join(target,name)),{code:'ENOENT'});
  assert.equal(sandbox.releaseSource('frontend/node_modules/vite/bin/vite.js'),false);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
test('stack runtime copy rejects external dependency links', {skip:process.platform==='win32'}, async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-stack-external-'));
 try{
  const source=path.join(root,'stack'),target=path.join(root,'output');
  await fs.mkdir(path.join(source,'node_modules'),{recursive:true});await fs.mkdir(target);
  await fs.writeFile(path.join(root,'external'),'outside');
  await fs.symlink('../../external',path.join(source,'node_modules','unsafe'));
  await assert.rejects(sandbox.copyStackRuntime(source,target),/outside the application/);
  await assert.rejects(fs.lstat(path.join(target,'node_modules','unsafe')),{code:'ENOENT'});
 }finally{await fs.rm(root,{recursive:true,force:true});}
});

test('initial startup audit repairs once and retries; successful startup never repairs',async()=>{
 const calls=[];
 const launch=async()=>{calls.push('launch');if(calls.length===1)throw Error('missing module');return {url:'http://localhost:5173/'};};
 const proof=await sandbox.auditApplication({launch,stop:async()=>calls.push('stop'),repair:async()=>{calls.push('repair');return {restored:1,runtime:true};}});
 assert.equal(proof.url,'http://localhost:5173/');
 assert.deepEqual(calls,['launch','stop','repair','launch']);
 const result=await sandbox.auditApplication({launch:async()=>42,stop:async()=>assert.fail('stop'),repair:async()=>assert.fail('repair')});
 assert.equal(result,42);
});
test('audit reports failure after the bounded retry and does not claim success',async()=>{
 let launches=0,stops=0,repairs=0;
 await assert.rejects(sandbox.auditApplication({launch:async()=>{launches++;throw Error('server failed');},stop:async()=>{stops++;},repair:async()=>{repairs++;return {restored:0,runtime:false};}}),/audit failed after automatic recovery/);
 assert.deepEqual([launches,stops,repairs],[2,2,1]);
});
test('recovery restores missing approved source and ignored dependencies without replacing edits or Git metadata',async()=>{
 const base=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'atgv-stack-audit-')));
 const repo=path.join(base,'repo'),root=path.join(base,'project');
 const git=(cwd,...args)=>require('node:child_process').execFileSync('git',['-C',cwd,...args],{
  encoding:'utf8',stdio:['ignore','pipe','pipe']
 }).trim();
 try{
  await fs.mkdir(repo);await fs.mkdir(root);git(repo,'init','-q');
  await fs.writeFile(path.join(repo,'.gitignore'),'node_modules/\n.env.local\n');
  await fs.writeFile(path.join(repo,'app.js'),'approved');
  await fs.writeFile(path.join(repo,'config.js'),'approved config');
  git(repo,'add','.');git(repo,'-c','user.name=ATGV Test','-c','user.email=test@example.invalid','commit','-qm','baseline');
  const approval={root:repo,sha:git(repo,'rev-parse','HEAD'),stackId:'custom'};
  await fs.mkdir(path.join(repo,'node_modules','demo'),{recursive:true});
  await fs.writeFile(path.join(repo,'node_modules','demo','index.js'),'dependency');
  await fs.writeFile(path.join(repo,'.env.local'),'private');
  const {worktree}=await sandbox.prepare(root,repo,approval);
  const gitMetadata=await fs.readFile(path.join(worktree,'.git'),'utf8');
  await fs.writeFile(path.join(worktree,'app.js'),'developer edits');
  await fs.rm(path.join(worktree,'config.js'));
  await fs.rm(path.join(worktree,'node_modules'),{recursive:true,force:true});
  const result=await sandbox.recoverMissingStackFiles(root,repo,approval);
  assert.equal(result.restored,1);assert.equal(result.runtime,true);
  assert.equal(await fs.readFile(path.join(worktree,'config.js'),'utf8'),'approved config');
  assert.equal(await fs.readFile(path.join(worktree,'app.js'),'utf8'),'developer edits');
  assert.equal(await fs.readFile(path.join(worktree,'node_modules','demo','index.js'),'utf8'),'dependency');
  assert.equal(await fs.readFile(path.join(worktree,'.git'),'utf8'),gitMetadata);
  await assert.rejects(fs.lstat(path.join(worktree,'.env.local')),{code:'ENOENT'});
  assert.equal(git(worktree,'rev-parse','HEAD'),approval.sha);
 }finally{await fs.rm(base,{recursive:true,force:true});}
});
test('Initial Development audits output before source scan and automatically launches after generation',()=>{
 const host=require('node:fs').readFileSync(path.join(__dirname,'../src/lib/runtime/extension-runtime.js'),'utf8');
 const flow=host.slice(host.indexOf('async function runDeveloperDraftPreview('),host.indexOf('async function runDeveloperBrAutomation('));
 assert.ok(flow.indexOf('await auditOutput(true)')>=0);
 assert.ok(flow.indexOf('await auditOutput(true)')<flow.indexOf('const scanner=require'));
 assert.match(flow,/if\(initial\)await auditOutput\(false\)/);
 assert.doesNotMatch(flow,/Run Application before Full Development/);
});

test('output identity accepts Windows drive casing and separators, not different directories',()=>{
 assert.equal(sandbox.samePath('C:\\ATGV\\projects\\demo','c:/atgv/projects/demo','win32'),true);
 assert.equal(sandbox.samePath('C:\\ATGV\\projects\\demo','D:\\ATGV\\projects\\demo','win32'),false);
 assert.equal(sandbox.samePath('C:\\ATGV\\projects\\demo','C:\\ATGV\\projects\\demo-other','win32'),false);
 assert.equal(sandbox.samePath('/tmp/Demo','/tmp/demo','linux'),false);
});
test('missing output baseline is recovered only from verified detached worktree; edits and dependencies survive',async()=>{
 const base=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'atgv-baseline-recovery-')));
 const repo=path.join(base,'repo'),root=path.join(base,'project');
 const git=(cwd,...args)=>require('node:child_process').execFileSync('git',['-C',cwd,...args],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
 try{
  await fs.mkdir(repo);await fs.mkdir(root);git(repo,'init','-q');
  await fs.writeFile(path.join(repo,'app.js'),'approved');
  git(repo,'add','.');git(repo,'-c','user.name=ATGV Test','-c','user.email=test@example.invalid','commit','-qm','baseline');
  const approval={root:repo,sha:git(repo,'rev-parse','HEAD'),stackId:'custom'};
  const {worktree}=await sandbox.prepare(root,repo,approval);
  const baseline=path.join(root,'artifacts','output','baseline.json');
  await fs.writeFile(path.join(worktree,'app.js'),'developer edits');
  await fs.rm(baseline);
  await sandbox.prepare(root,repo,approval);
  assert.equal(JSON.parse(await fs.readFile(baseline,'utf8')).sha,approval.sha);
  assert.equal(await fs.readFile(path.join(worktree,'app.js'),'utf8'),'developer edits');
  await fs.rm(baseline);
  git(worktree,'switch','-c','wrong-branch');
  await assert.rejects(sandbox.prepare(root,repo,approval),/pinned detached/);
  await assert.rejects(fs.lstat(baseline),{code:'ENOENT'});
  assert.equal(await fs.readFile(path.join(worktree,'app.js'),'utf8'),'developer edits');
 }finally{await fs.rm(base,{recursive:true,force:true});}
});
test('output preparation rejects a junction or symbolic link without touching its target',async()=>{
 const base=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'atgv-output-link-')));
 const repo=path.join(base,'repo'),root=path.join(base,'project'),outside=path.join(base,'outside');
 const git=(cwd,...args)=>require('node:child_process').execFileSync('git',['-C',cwd,...args],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
 try{
  await fs.mkdir(repo);await fs.mkdir(outside);
  await fs.mkdir(path.dirname(sandbox.appPath(root)),{recursive:true});
  git(repo,'init','-q');await fs.writeFile(path.join(repo,'app.js'),'approved');
  git(repo,'add','.');git(repo,'-c','user.name=ATGV Test','-c','user.email=test@example.invalid','commit','-qm','baseline');
  await fs.writeFile(path.join(outside,'keep.txt'),'preserve');
  await fs.symlink(outside,sandbox.appPath(root),process.platform==='win32'?'junction':'dir');
  await assert.rejects(sandbox.prepare(root,repo,{root:repo,sha:git(repo,'rev-parse','HEAD'),stackId:'custom'}),/Unsafe output application folder/);
  assert.equal(await fs.readFile(path.join(outside,'keep.txt'),'utf8'),'preserve');
 }finally{await fs.rm(base,{recursive:true,force:true});}
});


test('dirty shared output can remain untouched while a different BR uses an independent verified worktree',async()=>{
 const base=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'atgv-br-isolation-')));
 const repo=path.join(base,'repo'),root=path.join(base,'project');
 const git=(cwd,...args)=>require('node:child_process').execFileSync('git',['-C',cwd,...args],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
 try{
  await fs.mkdir(repo);await fs.mkdir(root);git(repo,'init','-q');
  await fs.writeFile(path.join(repo,'app.js'),'approved');
  git(repo,'add','.');git(repo,'-c','user.name=ATGV Test','-c','user.email=test@example.invalid','commit','-qm','baseline');
  const approval={root:repo,sha:git(repo,'rev-parse','HEAD'),stackId:'custom'};
  const shared=await sandbox.prepare(root,repo,approval);
  await fs.writeFile(path.join(shared.worktree,'app.js'),'unfinished BR-026');
  const first=await sandbox.isolatedRoot(root,'BR-027',1,approval);
  const second=await sandbox.isolatedRoot(root,'BR-028',1,approval);
  const a=await sandbox.prepare(first,repo,approval),b=await sandbox.prepare(second,repo,approval);
  await fs.writeFile(path.join(a.worktree,'app.js'),'BR-027 only');
  assert.equal(await fs.readFile(path.join(shared.worktree,'app.js'),'utf8'),'unfinished BR-026');
  assert.equal(await fs.readFile(path.join(b.worktree,'app.js'),'utf8'),'approved');
  assert.equal((await sandbox.prepare(first,repo,approval)).worktree,a.worktree);
  await sandbox.assertOutput(first,a.worktree,repo,approval);
  await assert.rejects(sandbox.assertOutput(second,a.worktree,repo,approval),/not in the shared project output/);
  assert.throws(()=>sandbox.isolatedRootPath(root,'../outside',1,approval),/Invalid independent/);
 }finally{await fs.rm(base,{recursive:true,force:true});}
});


test('compact isolated paths shorten Windows checkout names and preserve legacy checkpoint identity',()=>{
 const approval={sha:'47e79854a7a9eea7a41560f80288e30af751399c'},revision=1796516508744;
 const root=path.resolve('repo','atgv-a','projects','tech-cockpit-confluence');
 const old=path.join(root,'artifacts','private','br-development','BR-035','revision-'+revision+'-'+approval.sha);
 const compact=sandbox.isolatedRootPath(root,'BR-035',revision,approval);
 assert.ok(sandbox.appPath(old).length-sandbox.appPath(compact).length>=40);
 assert.notEqual(compact,sandbox.isolatedRootPath(root,'BR-035',revision+1,approval));
 assert.notEqual(compact,sandbox.isolatedRootPath(root,'BR-035',revision,{sha:'a'.repeat(40)}));
 assert.equal(sandbox.savedIsolatedRoot(root,'BR-035',revision,approval,sandbox.appPath(old)),old);
 assert.equal(sandbox.savedIsolatedRoot(root,'BR-035',revision,approval,sandbox.appPath(compact)),compact);
 assert.equal(sandbox.savedIsolatedRoot(root,'BR-036',revision,approval,sandbox.appPath(compact)),null);
});
test('partial isolated checkout is retained and a retry selects another compact slot',async()=>{
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'atgv-short-scope-')));
 try{
  const approval={sha:'a'.repeat(40)};
  const first=await sandbox.isolatedRoot(root,'BR-035',1,approval);
  const app=sandbox.appPath(first);
  await fs.mkdir(app,{recursive:true});
  await fs.writeFile(path.join(app,'partial.ts'),'preserve');
  const retry=await sandbox.isolatedRoot(root,'BR-035',1,approval);
  assert.notEqual(retry,first);
  assert.equal(retry,sandbox.isolatedRootPath(root,'BR-035',1,approval,1));
  assert.equal(await fs.readFile(path.join(app,'partial.ts'),'utf8'),'preserve');
  assert.equal(sandbox.savedIsolatedRoot(root,'BR-035',1,approval,sandbox.appPath(retry)),retry);
  await assert.rejects(sandbox.isolatedRoot(root,'BR-035',1,approval,{savedWorktree:app}),/no baseline evidence/);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});

test('missing linked worktree pointer is restored without overwriting developer edits',async()=>{
 const base=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'atgv-output-git-repair-')));
 const repo=path.join(base,'repo'),root=path.join(base,'project');
 const git=(cwd,...args)=>require('node:child_process').execFileSync('git',['-C',cwd,...args],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
 try{
  await fs.mkdir(repo);await fs.mkdir(root);git(repo,'init','-q');
  await fs.writeFile(path.join(repo,'app.js'),'approved source');
  git(repo,'add','.');git(repo,'-c','user.name=ATGV Test','-c','user.email=test@example.invalid','commit','-qm','baseline');
  const approval={root:repo,sha:git(repo,'rev-parse','HEAD'),stackId:'custom'};
  const {worktree}=await sandbox.prepare(root,repo,approval);
  await fs.writeFile(path.join(worktree,'app.js'),'existing developer edits');
  await fs.writeFile(path.join(worktree,'extra.js'),'untracked source');
  await fs.unlink(path.join(worktree,'.git'));
  const repaired=await sandbox.prepare(root,repo,approval);
  assert.equal(repaired.baseSha,approval.sha);
  assert.equal(git(worktree,'rev-parse','HEAD'),approval.sha);
  assert.equal(await fs.readFile(path.join(worktree,'app.js'),'utf8'),'existing developer edits');
  assert.equal(await fs.readFile(path.join(worktree,'extra.js'),'utf8'),'untracked source');
 }finally{await fs.rm(base,{recursive:true,force:true});}
});
test('unregistered plain output directory is not initialized or overwritten',async()=>{
 const base=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'atgv-output-no-git-')));
 const repo=path.join(base,'repo'),root=path.join(base,'project'),app=sandbox.appPath(root);
 const git=(cwd,...args)=>require('node:child_process').execFileSync('git',['-C',cwd,...args],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
 try{
  await fs.mkdir(repo);await fs.mkdir(app,{recursive:true});git(repo,'init','-q');
  git(repo,'-c','user.name=ATGV Test','-c','user.email=test@example.invalid','commit','--allow-empty','-qm','baseline');
  await fs.writeFile(path.join(app,'app.js'),'unregistered edits');
  const approval={root:repo,sha:git(repo,'rev-parse','HEAD'),stackId:'custom'};
  await assert.rejects(sandbox.prepare(root,repo,approval),{code:'ATGV_OUTPUT_GIT_MISSING'});
  assert.equal(await fs.readFile(path.join(app,'app.js'),'utf8'),'unregistered edits');
  await assert.rejects(fs.lstat(path.join(app,'.git')),{code:'ENOENT'});
 }finally{await fs.rm(base,{recursive:true,force:true});}
});
