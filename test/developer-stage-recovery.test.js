'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {stageReceipt,marker}=require('../src/developer-branch-stages');
const recovery=require('../src/developer-stage-recovery');
const scope={brId:'BR-002',revision:1,approvalSha:'a'.repeat(40)},sha='b'.repeat(40),older='c'.repeat(40),pre='d'.repeat(40);
test('stage receipt is recovered through ordinary developer commits',async()=>{
 const history=sha+'\0manual change\0\n'+older+'\0'+marker('initial',scope)+'\0\n'+pre+'\0'+marker('pre',scope)+'\0';
 const git=async()=>history;
 const row=await stageReceipt(git,'repo',sha,scope);
 assert.equal(row.stage,'initial');assert.equal(row.changed,true);assert.equal(row.sha,older);
 assert.equal((await stageReceipt(git,'repo',sha,scope,'pre')).sha,pre);
});
test('revision and stack boundaries cannot certify older stages',async()=>{
 const git=async()=>sha+'\0'+marker('pre',{...scope,revision:2})+'\0\n'+older+'\0'+marker('initial',scope)+'\0';
 assert.equal((await stageReceipt(git,'repo',sha,scope)).stage,'');
});
test('local checkpoint persists and is bound to exact remote base',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-stage-recovery-'));
 try{
  const options={git:async()=>dir,repo:dir,scope,stage:'full',base:sha};
  const first=await recovery.open(options);
  await first.save({phase:'red-generated',red:{key:'test',raw:'{}'}});
  const second=await recovery.open(options);assert.equal(second.state.phase,'red-generated');
  assert.equal((await recovery.open({...options,base:older})).state.phase,undefined);
  await second.clear();assert.equal((await recovery.open(options)).state.phase,undefined);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
