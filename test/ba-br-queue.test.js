'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {run,sourceFiles,TIMEOUTS}=require('../src/ba-br-queue');
const tasks=['BR-001','BR-002','BR-003','BR-004'].map(id=>({id,input:id}));
async function rootFor(t){const root=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-br-queue-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));return root;}
test('BR queue defers failures and rotates after the 2/4/8 minute budgets',async t=>{
 const root=await rootFor(t),calls=[];
 assert.deepEqual(TIMEOUTS,[120000,240000,480000,240000]);
 const options={root,stage:'generation',identity:'source-a',tasks,timeouts:[100,100,100,100],work:async(task,ctx)=>{
  calls.push([task.id,ctx.attempt,ctx.modelOffset,ctx.generalize]);
  if(task.id==='BR-002'&&ctx.attempt===1||task.id==='BR-004'&&ctx.attempt<4)throw Error('retry');
  return {id:task.id};
 }};
 const results=await run(options);
 assert.deepEqual(results,tasks.map(({id})=>({id})));
 assert.deepEqual(calls,[['BR-001',1,0,false],['BR-002',1,0,false],['BR-003',1,0,false],['BR-004',1,0,false],['BR-002',2,0,false],['BR-004',2,0,false],['BR-004',3,1,false],['BR-004',4,2,true]]);
 assert.deepEqual(await run({...options,work:()=>assert.fail('Completed work must not rerun')}),results);
});
test('timeouts cancel only the current BR and a later attempt resumes',async t=>{
 const root=await rootFor(t),calls=[],aborted=[];
 await run({root,stage:'generation',identity:'source-a',tasks:tasks.slice(0,2),timeouts:[10,100,100,100],work:async(task,ctx)=>{
  calls.push(task.id+':'+ctx.attempt);
  if(task.id==='BR-001'&&ctx.attempt===1){
   ctx.signal.addEventListener('abort',()=>aborted.push(task.id),{once:true});
   return new Promise(()=>{});
  }
  return {id:task.id};
 }});
 assert.deepEqual(calls,['BR-001:1','BR-002:1','BR-001:2']);
 assert.deepEqual(aborted,['BR-001']);
});
test('failed queue preserves successful outputs for the next invocation',async t=>{
 const root=await rootFor(t),options={root,stage:'source-discovery',identity:'source-b',tasks:tasks.slice(0,2),timeouts:[100,100,100,100]};
 await assert.rejects(run({...options,work:async task=>{if(task.id==='BR-002')throw Error('offline');return task.id;}}),/Completed BR checkpoints retained/);
 const calls=[];
 assert.deepEqual(await run({...options,work:async task=>{calls.push(task.id);return task.id;}}),['BR-001','BR-002']);
 assert.deepEqual(calls,['BR-002']);
});
test('source files preserve every character and receive an artifact manifest',async t=>{
 const root=await rootFor(t),text='BR-001: Create product\n  Preserve spaces.\n',digest=require('node:crypto').createHash('sha256').update(text).digest('hex');
 const files=await sourceFiles(root,digest,[{brIndex:1,partIndex:1,digest,text}]);
 const dir=path.join(root,'artifacts','business-requirements');
 assert.equal(await fs.readFile(path.join(dir,files[0].file),'utf8'),text);
 assert.equal((await fs.readdir(dir)).filter(name=>name.endsWith('.json')).length,1);
});
