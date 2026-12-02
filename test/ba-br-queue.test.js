'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {run,sourceFiles,benchmarkStore,nextBudget,INITIAL_BENCHMARK_MS,MIN_BENCHMARK_MS,MAX_BENCHMARK_MS}=require('../src/ba-br-queue');
const tasks=['BR-001','BR-002','BR-003','BR-004'].map(id=>({id,input:id}));
async function rootFor(t){const root=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-br-queue-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));return root;}
test('BR queue defers failures and rotates models in successive rounds',async t=>{
 const root=await rootFor(t),calls=[];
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

test('last successful completion determines next benchmark; failed attempts double their budget',async t=>{
 const root=await rootFor(t),store=await benchmarkStore(root,'generation');
 assert.equal(store.value,INITIAL_BENCHMARK_MS);
 await store.record(70000);
 assert.equal((await benchmarkStore(root,'generation')).value,70000);
 assert.equal(nextBudget(store.value),70000);
 assert.equal(nextBudget(30000,70000),140000);
 assert.equal(nextBudget(30000,140000),280000);
 assert.equal(nextBudget(1),MIN_BENCHMARK_MS);
 assert.equal(nextBudget(MAX_BENCHMARK_MS,MAX_BENCHMARK_MS),MAX_BENCHMARK_MS);
 const calls=[];
 await run({root,stage:'generation',identity:'adaptive',tasks:tasks.slice(0,2),work:async(task,ctx)=>{
  calls.push([task.id,ctx.timeoutMs,ctx.attempt]);
  if(task.id==='BR-001'&&ctx.attempt===1)throw Error('retry');
  return task.id;
 }});
 assert.deepEqual(calls,[['BR-001',70000,1],['BR-002',70000,1],['BR-001',140000,2]]);
});
test('stop preserves completed output and interrupted attempt budget and model offset',async t=>{
 const root=await rootFor(t),controller=new AbortController(),calls=[];
 const options={root,stage:'generation',identity:'paused',tasks:tasks.slice(0,3)};
 await assert.rejects(run({...options,signal:controller.signal,work:async(task,ctx)=>{
  calls.push([task.id,ctx.attempt,ctx.timeoutMs]);
  if(task.id==='BR-002'){controller.abort();return new Promise(()=>{});}
  return task.id;
 }}),{name:'AbortError'});
 const resumed=[];
 const results=await run({...options,work:async(task,ctx)=>{resumed.push([task.id,ctx.attempt,ctx.timeoutMs]);return task.id;}});
 assert.deepEqual(results,['BR-001','BR-002','BR-003']);
 assert.deepEqual(resumed[0],calls[1]);
 assert.deepEqual(resumed.map(x=>x[0]),['BR-002','BR-003']);
});

test('independent BR queues cannot reuse another owner or cycle checkpoint',async t=>{
 const root=await rootFor(t),calls=[];
 const options={root,stage:'independent-generation',identity:'same-source',tasks:tasks.slice(0,1)};
 const a=['private','owner-a','business-requirements','cycle-a'];
 const b=['private','owner-b','business-requirements','cycle-a'];
 await run({...options,scope:a,work:async task=>{calls.push('a');return task.id;}});
 await run({...options,scope:a,work:async()=>assert.fail('Completed BR must not regenerate')});
 await run({...options,scope:b,work:async task=>{calls.push('b');return task.id;}});
 assert.deepEqual(calls,['a','b']);
 await assert.rejects(run({...options,scope:['..'],work:async()=>assert.fail('Unsafe scope')}),/Invalid BR artifact scope/);
});
test('independent workspace uses the adaptive queue for discovery and generation, not the 600000-character batch request',async()=>{
 const source=await fs.readFile(path.join(__dirname,'../src/ba-independent-cycle-workspace.js'),'utf8');
 assert.match(source,/stage:'independent-discovery'/);
 assert.match(source,/stage:'independent-generation'/);
 assert.match(source,/brQueue\.sourceFiles\(queueRoot,row\.state\.source\.checksum,units,queueScope\(row\)\)/);
 assert.match(source,/scoped&&result\.length!==1/);
 assert.doesNotMatch(source,/maxChars:600000/);
 assert.match(source,/workflow\.validateProposal\(outputs\.flat\(\)\)/);
});
