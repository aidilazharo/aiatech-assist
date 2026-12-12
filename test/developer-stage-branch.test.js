'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const exec=require('node:util').promisify(require('node:child_process').execFile);
const {prepareStageBranch}=require('../src/developer-stage-branch');
const git=async(root,...args)=>(await exec('git',['-C',root,...args])).stdout.trim();
async function fixture(fn){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-br-'));
 const repo=path.join(dir,'repo'),remote=path.join(dir,'remote');
 try{
  await fs.mkdir(repo);await fs.mkdir(remote);await git(repo,'init','-q','-b','development');await git(remote,'init','--bare','-q');
  await git(repo,'-c','user.name=ATGV','-c','user.email=atgv@example.invalid','commit','--allow-empty','-qm','base');
  const approvalSha=await git(repo,'rev-parse','HEAD');await git(repo,'push',remote,'development');
  let pushes=0;const messages=[];
  const ref=id=>'refs/heads/'+id;
  const net={git,remote:async id=>(await git(repo,'ls-remote','--heads',remote,ref(id))).split(/\s+/)[0],fetch:async id=>{const sha=await net.remote(id);if(sha)await git(repo,'fetch','--no-tags',remote,ref(id));return sha;},push:async(id,sha,expected)=>{pushes++;await git(repo,'push','--force-with-lease='+ref(id)+':'+expected,remote,sha+':'+ref(id));}};
  const options={net,repo,id:'BR-0111',approvalSha,stage:'pre',progress:async(_phase,message)=>messages.push(message)};
  await fn({options,net,approvalSha,messages,pushes:()=>pushes});
 }finally{await fs.rm(dir,{recursive:true,force:true});}
}
test('creates exact remote BR branch before AI, reuses on retry after AI fails',()=>fixture(async({options,net,approvalSha,messages,pushes})=>{
 const first=await prepareStageBranch(options);assert.equal(first.remote,approvalSha);assert.equal(await net.remote('BR-0111'),approvalSha);assert.equal(pushes(),1);
 await assert.rejects(async()=>{throw Error('AI unavailable');},/AI unavailable/);
 const retry=await prepareStageBranch(options);assert.equal(retry.remote,first.remote);assert.equal(pushes(),1);assert.ok(messages.some(m=>m.includes('GitHub branch BR-0111 verified')));
}));
test('initial stage cannot create a missing BR branch',()=>fixture(async({options,net,pushes})=>{
 await assert.rejects(prepareStageBranch({...options,stage:'initial'}),/Complete Pre-development first/);assert.equal(await net.remote('BR-0111'),'');assert.equal(pushes(),0);
}));
test('invalid and unavailable approvals never create a branch',()=>fixture(async({options,net,pushes})=>{
 await assert.rejects(prepareStageBranch({...options,approvalSha:'invalid'}),{code:'ATGV_INVALID_REVISION'});
 await assert.rejects(prepareStageBranch({...options,approvalSha:'0'.repeat(40)}),{code:'ATGV_COMMIT_UNAVAILABLE'});
 assert.equal(await net.remote('BR-0111'),'');assert.equal(pushes(),0);
}));
test('concurrent branch movement is rejected without overwriting',()=>fixture(async({options,net,approvalSha,pushes})=>{
 const actual=net.remote;let reads=0;
 net.remote=async id=>{const sha=await actual(id);if(id==='BR-0111'&&++reads===3)return 'f'.repeat(40);return sha;};
 await assert.rejects(prepareStageBranch(options),/BR branch changed before checkout/);assert.equal(await actual('BR-0111'),approvalSha);assert.equal(pushes(),1);
}));

test('BR created before SA approval advances to the newer development baseline',()=>fixture(async({options,net,approvalSha,pushes})=>{
 await prepareStageBranch(options);
 await git(options.repo,'-c','user.name=ATGV','-c','user.email=atgv@example.invalid','commit','--allow-empty','-qm','approved SA baseline');
 const next=await git(options.repo,'rev-parse','HEAD');
 await net.push('development',next,approvalSha);
 const result=await prepareStageBranch({...options,approvalSha:next});
 assert.equal(result.remote,next);assert.equal(await net.remote('BR-0111'),next);assert.equal(pushes(),3);
}));

test('development behind approved stack is fast-forwarded without rewriting existing BR history',()=>fixture(async({options,net,approvalSha})=>{
 await prepareStageBranch(options);
 await git(options.repo,'-c','user.name=ATGV','-c','user.email=atgv@example.invalid','commit','--allow-empty','-qm','approved stack');
 const next=await git(options.repo,'rev-parse','HEAD');
 const result=await prepareStageBranch({...options,approvalSha:next});
 assert.equal(result.development,next);assert.equal(result.remote,next);
 await git(options.repo,'merge-base','--is-ancestor',approvalSha,result.remote);
}));
test('diverged BR and development merge only after isolated validation',()=>fixture(async({options,net,approvalSha})=>{
 await prepareStageBranch(options);
 const commit=async(message)=>{await git(options.repo,'-c','user.name=ATGV','-c','user.email=atgv@example.invalid','commit','--allow-empty','-qm',message);return git(options.repo,'rev-parse','HEAD');};
 const dev=await commit('new development');await net.push('development',dev,approvalSha);
 await git(options.repo,'checkout','--detach',approvalSha);const br=await commit('published design');await net.push(options.id,br,approvalSha);
 await assert.rejects(prepareStageBranch({...options,approvalSha:dev,validateCandidate:async()=>({passed:false})}),/failed validation/);
 assert.equal(await net.remote(options.id),br);
 const result=await prepareStageBranch({...options,approvalSha:dev,validateCandidate:async candidate=>({passed:(await git(options.repo,'show','-s','--format=%P',candidate.sha))===br+' '+dev})});
 await git(options.repo,'merge-base','--is-ancestor',br,result.remote);await git(options.repo,'merge-base','--is-ancestor',dev,result.remote);
 assert.equal(await net.remote(options.id),result.remote);
}));
