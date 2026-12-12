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
