'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const recovery=require('../src/architect-startup-recovery');
test('SA retries once after recovery, but never retries cancellation or authorization errors',async()=>{
 const events=[];
 const result=await recovery.retryOnce({launch:async retry=>{events.push(retry?'retry':'launch');if(!retry)throw Error('HTTP startup failed');return 'ready';},recover:async()=>events.push('recover')});
 assert.equal(result,'ready');assert.deepEqual(events,['launch','recover','retry']);
 for(const message of ['Startup cancelled','Permission denied','Project changed']){
  await assert.rejects(recovery.retryOnce({launch:async()=>{throw Error(message);},recover:async()=>assert.fail('Must not recover')}),new RegExp(message));
 }
 let attempts=0;
 await assert.rejects(recovery.retryOnce({launch:async()=>{attempts++;throw Error('server failed');},recover:async()=>{}}),/after recovery/);
 assert.equal(attempts,2);
});
test('wrong project repository is moved to private backup and configured repository cloned; correct repository is pulled',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-sa-recovery-'));
 try{
  const selected=path.join(root,'repository','wrong'),correct=path.join(root,'repository','correct');
  await fs.mkdir(selected,{recursive:true});await fs.writeFile(path.join(selected,'local.txt'),'preserve me');
  let cloned=0,pulled=0;
  const driver={localLogs:()=>({running:false}),repository:async folder=>{
   await fs.access(path.join(folder,'local.txt'));
   return {root:folder,remote:folder===correct?'owner/correct':'owner/wrong',sha:'a'.repeat(40),branch:'main'};
  },matchesGithubRepo:(remote,owner,name)=>remote===owner+'/'+name};
  const opts={projectRoot:root,selected,owner:'owner',name:'correct',branch:'main',driver,clone:async(parent,owner,name)=>{
   cloned++;await fs.mkdir(path.join(parent,name));await fs.writeFile(path.join(parent,name,'local.txt'),'fresh');
  },pull:async()=>{pulled++;}};
  const first=await recovery.recoverRepository(opts);
  assert.equal(first.root,correct);assert.equal(cloned,1);assert.equal(await fs.readFile(path.join(first.backups[0],'local.txt'),'utf8'),'preserve me');
  await assert.rejects(fs.stat(selected),{code:'ENOENT'});
  await recovery.recoverRepository({...opts,selected:correct,refresh:true});
  assert.equal(pulled,1);assert.equal(cloned,1);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
test('unsafe repository destinations and active processes block replacement',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-sa-safe-'));
 try{
  const opts={projectRoot:root,selected:path.join(root,'outside'),owner:'owner',name:'correct',driver:{localLogs:()=>({running:false})},clone:async()=>assert.fail('unexpected clone')};
  await assert.rejects(recovery.recoverRepository(opts),/Unsafe recovery target/);
  await assert.rejects(recovery.recoverRepository({...opts,selected:undefined,driver:{localLogs:()=>({running:true})}}),/Stop the currently managed application/);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
