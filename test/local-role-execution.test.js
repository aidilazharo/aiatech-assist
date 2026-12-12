'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {acquire,BLOCKED}=require('../src/local-role-execution');
const {execute}=require('../src/developer-document-queue');
const input={brId:'BR-037',roleId:'ux-designer'},old={schema:1,runId:'11111111-1111-4111-8111-111111111111',pid:12345,host:'test-host',...input};
async function fixture(fn){const dir=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-lock-'));try{await fn(path.join(dir,'.atgv-local-role-execution.lock'));}finally{await fs.rm(dir,{recursive:true,force:true});}}
test('live lock blocks competing local output writers and release permits next BR',async()=>fixture(async file=>{
 const a=await acquire(file,input,{host:'test-host'});
 await assert.rejects(acquire(file,input,{host:'test-host'}),{code:BLOCKED});await a.assertHeld();await a.release();
 const b=await acquire(file,{...input,brId:'BR-038'},{host:'test-host'});await b.release();
}));
test('dead same-host owner is recovered without touching BR artifacts',async()=>fixture(async file=>{
 await fs.writeFile(file,JSON.stringify(old));let recovered=0;
 const a=await acquire(file,input,{host:'test-host',state:()=> 'dead',onRecovered:()=>recovered++});
 assert.equal(recovered,1);await a.assertHeld();await a.release();
}));
test('unknown, foreign and legacy locks are never removed automatically',async()=>fixture(async file=>{
 for(const [raw,opts] of [[JSON.stringify(old),{host:'test-host',state:()=> 'unknown'}],[JSON.stringify(old),{host:'different',state:()=> 'dead'}],['11111111-1111-4111-8111-111111111111',{host:'test-host',state:()=> 'dead'}]]){
  await fs.writeFile(file,raw);await assert.rejects(acquire(file,input,opts),{code:BLOCKED});assert.equal(await fs.readFile(file,'utf8'),raw);
 }
}));
test('concurrent recovery cannot grant two live leases',async()=>fixture(async file=>{
 await fs.writeFile(file,JSON.stringify(old));
 const options={host:'test-host',state:pid=>pid===old.pid?'dead':'alive'};
 const outcomes=await Promise.allSettled([acquire(file,input,options),acquire(file,input,options)]);
 const granted=outcomes.filter(x=>x.status==='fulfilled');assert.equal(granted.length,1);
 await granted[0].value.assertHeld();await granted[0].value.release();
}));
test('document queue pauses on first local lock instead of marking remaining BRs failed',async()=>{
 const rows=['BR-037','BR-038','BR-044'].map(brId=>({brId,status:'Ready'}));
 const queue={rows,phase:'Designing',stop:false};let attempted=0;
 await assert.rejects(execute(queue,{run:async()=>{attempted++;throw Object.assign(Error('Local lock blocked'),{code:BLOCKED});}}),{code:BLOCKED});
 assert.equal(attempted,1);assert.equal(queue.phase,'Paused');assert.ok(rows.every(row=>row.status==='Ready'));
});

async function age(file){const past=new Date(Date.now()-60000);await fs.utimes(file,past,past);}
test('confirmed legacy recovery preserves adjacent BR checkpoint',async()=>fixture(async file=>{
 const checkpoint=path.join(path.dirname(file),'BR-037.json');await fs.writeFile(checkpoint,'unchanged');await fs.writeFile(file,old.runId);await age(file);
 let confirmed=0,recovered=0;const lease=await acquire(file,input,{host:'test-host',confirmLegacyRecovery:async f=>{assert.equal(f,file);confirmed++;return true;},onRecovered:()=>recovered++});
 assert.equal(confirmed,1);assert.equal(recovered,1);await lease.assertHeld();await lease.release();assert.equal(await fs.readFile(checkpoint,'utf8'),'unchanged');assert.deepEqual(await fs.readdir(path.dirname(file)),['BR-037.json']);
}));
test('fresh incomplete, rejected legacy, and partial live or foreign owners stay protected',async()=>fixture(async file=>{
 for(const [raw,stale,expectedPrompts] of [['',false,0],[old.runId,true,1],[JSON.stringify({pid:old.pid,host:'test-host'}),true,0],[JSON.stringify({pid:old.pid,host:'other'}),true,0]]){
  await fs.writeFile(file,raw);if(stale)await age(file);let prompts=0;
  await assert.rejects(acquire(file,input,{host:'test-host',state:()=> 'alive',confirmLegacyRecovery:()=>{prompts++;return false;}}),{code:BLOCKED});assert.equal(prompts,expectedPrompts);assert.equal(await fs.readFile(file,'utf8'),raw);
 }
}));
test('a replacement live lock cannot be removed by a stale recovery confirmation',async()=>fixture(async file=>{
 await fs.writeFile(file,old.runId);await age(file);const replacement=JSON.stringify({...old,pid:process.pid});
 await assert.rejects(acquire(file,input,{host:'test-host',state:()=> 'alive',confirmLegacyRecovery:async()=>{await fs.writeFile(file,replacement);return true;}}),{code:BLOCKED});assert.equal(await fs.readFile(file,'utf8'),replacement);
}));
test('atomic publication grants only one lease and leaves no pending files',async()=>fixture(async file=>{
 const results=await Promise.allSettled(Array.from({length:8},()=>acquire(file,input,{host:'test-host'})));const granted=results.filter(x=>x.status==='fulfilled');assert.equal(granted.length,1);assert.equal(JSON.parse(await fs.readFile(file,'utf8')).pid,process.pid);await granted[0].value.release();assert.deepEqual(await fs.readdir(path.dirname(file)),[]);
}));
test('verified dead owner recovers automatically',async()=>fixture(async file=>{await fs.writeFile(file,JSON.stringify(old));const lease=await acquire(file,input,{host:'test-host',state:()=> 'dead',confirmLegacyRecovery:()=>{throw Error('unexpected prompt');}});await lease.release();}));
