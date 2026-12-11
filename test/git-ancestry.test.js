'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {requireAncestor}=require('../src/git-ancestry');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const exec=require('node:util').promisify(require('node:child_process').execFile);
const git=async(root,...args)=>(await exec('git',['-C',root,...args])).stdout.trim();
test('real Git ancestry: equal, ancestor, reversed, missing, invalid',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-ancestry-'));
 try{
  await git(root,'init','-q');
  await git(root,'-c','user.name=ATGV','-c','user.email=atgv@example.invalid','commit','--allow-empty','-qm','base');
  const base=await git(root,'rev-parse','HEAD');
  await git(root,'-c','user.name=ATGV','-c','user.email=atgv@example.invalid','commit','--allow-empty','-qm','next');
  const head=await git(root,'rev-parse','HEAD');
  await requireAncestor(git,root,base,head);await requireAncestor(git,root,head,head);
  await assert.rejects(requireAncestor(git,root,head,base),{code:'ATGV_NOT_ANCESTOR'});
  await assert.rejects(requireAncestor(git,root,'0'.repeat(40),head),{code:'ATGV_COMMIT_UNAVAILABLE'});
  await assert.rejects(requireAncestor(git,root,'asz3ddfdfdcdccscssr4s345',head),{code:'ATGV_INVALID_REVISION'});
  await assert.rejects(requireAncestor(git,root,head,''),{code:'ATGV_INVALID_REVISION'});
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
test('fatal ancestry failure is not a negative ancestry result',async()=>{
 const git=async(_root,cmd)=>{if(cmd==='merge-base')throw Object.assign(new Error('fatal'),{code:128});};
 await assert.rejects(requireAncestor(git,'repo','a'.repeat(40),'b'.repeat(40)),{code:'ATGV_ANCESTRY_FAILED'});
});
