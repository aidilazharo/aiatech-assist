'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {execFile}=require('node:child_process'),{promisify}=require('node:util');
const {advance}=require('../src/project-development-sync');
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
