'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const exec=require('node:util').promisify(require('node:child_process').execFile);
const {publish}=require('../src/developer-concurrent-br');
const git=async(root,...args)=>(await exec('git',['-C',root,...args])).stdout.trim();
test('concurrent BR keeps latest conflicting hunk, local independent file and both histories',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-concurrent-test-'));
 try{
  await git(root,'init','-q');await git(root,'config','user.name','Tester');await git(root,'config','user.email','tester@example.invalid');
  await fs.writeFile(path.join(root,'shared.txt'),'base\n');await git(root,'add','.');await git(root,'commit','-qm','base');const base=await git(root,'rev-parse','HEAD');
  await fs.writeFile(path.join(root,'shared.txt'),'local\n');await fs.writeFile(path.join(root,'local.txt'),'local contribution\n');await git(root,'add','.');await git(root,'commit','-qm','local');const commit=await git(root,'rev-parse','HEAD');
  await git(root,'checkout','--detach',base);await fs.writeFile(path.join(root,'shared.txt'),'remote\n');await git(root,'commit','-qam','remote');let tip=await git(root,'rev-parse','HEAD');const latest=tip;
  const net={git,fetch:async()=>tip,remote:async()=>tip,push:async(_id,sha,expected)=>{assert.equal(tip,expected);tip=sha;}};
  const result=await publish({net,repo:root,id:'BR-001',base,commit,stage:'pre',message:'pre development'});
  assert.equal(await git(root,'show',result+':shared.txt'),'remote');assert.equal(await git(root,'show',result+':local.txt'),'local contribution');assert.equal(await git(root,'show','-s','--format=%P',result),latest+' '+commit);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
