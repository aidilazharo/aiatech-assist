'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {execFile}=require('node:child_process'),{promisify}=require('node:util');
const {advance,reconcile}=require('../src/project-development-sync');
const exec=promisify(execFile);
const git=async(root,...args)=>(await exec('git',args,{cwd:root,env:{...process.env,GIT_TERMINAL_PROMPT:'0',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:os.devNull}})).stdout.trim();
async function fixture(t){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-development-sync-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const repo=path.join(root,'repo'),app=path.join(root,'app');await fs.mkdir(repo);
 await git(repo,'init','-b','development');await git(repo,'config','user.name','ATGV Test');await git(repo,'config','user.email','atgv@example.invalid');
 await fs.writeFile(path.join(repo,'app.txt'),'base');await git(repo,'add','app.txt');await git(repo,'commit','-m','base');
 const approvedSha=await git(repo,'rev-parse','HEAD');await git(repo,'worktree','add','--detach',app,approvedSha);
 await fs.writeFile(path.join(repo,'app.txt'),'remote');await git(repo,'commit','-am','remote');const remoteSha=await git(repo,'rev-parse','HEAD');
 const records=[];return {repo,app,approvedSha,remoteSha,baseSha:approvedSha,git,records,record:async v=>{records.push(v);}};
}
test('clean detached output advances and records intent without changing the repository branch',async t=>{
 const f=await fixture(t);assert.deepEqual(await advance(f),{status:'advanced',baseSha:f.remoteSha});
 assert.equal(await fs.readFile(path.join(f.app,'app.txt'),'utf8'),'remote');assert.equal(await git(f.repo,'branch','--show-current'),'development');
 assert.deepEqual(f.records,[{pendingBaseSha:f.remoteSha},{baseSha:f.remoteSha,pendingBaseSha:null}]);
});
test('dirty and untracked output is preserved when upstream advances',async t=>{
 const f=await fixture(t);await fs.writeFile(path.join(f.app,'app.txt'),'unfinished');await fs.writeFile(path.join(f.app,'draft.txt'),'local');
 await assert.rejects(advance(f),/unfinished local changes/);assert.equal(await fs.readFile(path.join(f.app,'app.txt'),'utf8'),'unfinished');assert.equal(await fs.readFile(path.join(f.app,'draft.txt'),'utf8'),'local');assert.equal(await git(f.app,'rev-parse','HEAD'),f.approvedSha);assert.deepEqual(f.records,[]);
});
test('unchanged remote baseline allows existing unfinished local work',async t=>{
 const f=await fixture(t);await fs.writeFile(path.join(f.app,'app.txt'),'unfinished');assert.deepEqual(await advance({...f,remoteSha:f.approvedSha}),{status:'current',baseSha:f.approvedSha});assert.equal(await fs.readFile(path.join(f.app,'app.txt'),'utf8'),'unfinished');assert.deepEqual(f.records,[]);
});
test('remote branch rewind or divergence is rejected',async t=>{
 const f=await fixture(t);await advance(f);await assert.rejects(advance({...f,baseSha:f.remoteSha,remoteSha:f.approvedSha}),/diverged/);assert.equal(await git(f.app,'rev-parse','HEAD'),f.remoteSha);
});

test('missing and behind development refs are initialized or fast-forwarded',async t=>{
 const f=await fixture(t);
 for(const initial of ['',f.approvedSha]){
  let remote=initial,pushes=[];
  const result=await reconcile({root:f.repo,git,approvedSha:f.remoteSha,readRemote:async()=>remote,canWrite:true,publish:async sha=>{pushes.push(sha);remote=sha;}});
  assert.equal(result.status,initial?'fast-forwarded':'initialized');assert.equal(result.remoteSha,f.remoteSha);assert.deepEqual(pushes,[f.remoteSha]);
 }
});
test('current development requires no write; unavailable write permission blocks publication',async t=>{
 const f=await fixture(t);let pushes=0;
 const options={root:f.repo,git,approvedSha:f.approvedSha,readRemote:async()=>f.remoteSha,publish:async()=>{pushes++;}};
 assert.equal((await reconcile(options)).status,'current');
 await assert.rejects(reconcile({...options,readRemote:async()=>''}),/write access/);assert.equal(pushes,0);
});
test('concurrent development changes block publication',async t=>{
 const f=await fixture(t);let reads=0,pushes=0;
 await assert.rejects(reconcile({root:f.repo,git,approvedSha:f.remoteSha,canWrite:true,readRemote:async()=>++reads===1?'':f.approvedSha,publish:async()=>{pushes++;}}),/changed during reconciliation/);
 assert.equal(pushes,0);
});
test('diverged clean histories prepare an isolated candidate without publishing',async t=>{
 const f=await fixture(t);await git(f.repo,'checkout','-b','approved',f.approvedSha);
 await fs.writeFile(path.join(f.repo,'stack.txt'),'stack');await git(f.repo,'add','stack.txt');await git(f.repo,'commit','-m','stack');
 const approvedSha=await git(f.repo,'rev-parse','HEAD');let pushes=0;
 await assert.rejects(reconcile({root:f.repo,git,approvedSha,readRemote:async()=>f.remoteSha,canWrite:true,publish:async()=>{pushes++;}}),/Local merge candidate/);
 const branch='refs/heads/atgv-reconcile/development-'+f.remoteSha.slice(0,12)+'-'+approvedSha.slice(0,12);
 const candidate=await git(f.repo,'rev-parse',branch);
 assert.equal(await git(f.repo,'show',candidate+':app.txt'),'remote');assert.equal(await git(f.repo,'show',candidate+':stack.txt'),'stack');
 assert.equal(await git(f.repo,'branch','--show-current'),'approved');assert.equal(await git(f.app,'rev-parse','HEAD'),f.approvedSha);assert.equal(pushes,0);
});
test('merge conflicts do not mutate either checkout or publish',async t=>{
 const f=await fixture(t);await git(f.repo,'checkout','-b','approved',f.approvedSha);
 await fs.writeFile(path.join(f.repo,'app.txt'),'stack');await git(f.repo,'commit','-am','stack');const approvedSha=await git(f.repo,'rev-parse','HEAD');let pushes=0;
 await assert.rejects(reconcile({root:f.repo,git,approvedSha,readRemote:async()=>f.remoteSha,canWrite:true,publish:async()=>{pushes++;}}),/merge conflicts/);
 assert.equal(await fs.readFile(path.join(f.repo,'app.txt'),'utf8'),'stack');assert.equal(await fs.readFile(path.join(f.app,'app.txt'),'utf8'),'base');assert.equal(pushes,0);
});
test('an older remote cannot replace a previously synchronized output baseline',async t=>{
 const f=await fixture(t);let pushes=0;
 await assert.rejects(reconcile({root:f.repo,git,approvedSha:f.approvedSha,baseSha:f.remoteSha,readRemote:async()=>'',canWrite:true,publish:async()=>{pushes++;}}),/previously synchronized/);assert.equal(pushes,0);
});
