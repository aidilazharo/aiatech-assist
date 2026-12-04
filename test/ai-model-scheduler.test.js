'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {ModelScheduler}=require('../src/ai-model-scheduler');
const c=(key,providerKey='p')=>({key,providerKey,target:key});
test('automatic work uses another available model without blocking the first',async()=>{
 const s=new ModelScheduler(),a=await s.acquire([c('a'),c('b')]),b=await s.acquire([c('a'),c('b')]);
 assert.equal(a.target,'a');assert.equal(b.target,'b');a.release();b.release();
});
test('explicit model waits and interactive requests take priority',async()=>{
 const s=new ModelScheduler(),a=await s.acquire([c('a')]);
 const low=s.acquire([c('a')],{priority:3}),high=s.acquire([c('a')],{priority:1});
 a.release();const h=await high;assert.equal(h.target,'a');h.release();(await low).release();
});
test('provider quota pauses sibling models but not other providers',async()=>{
 const s=new ModelScheduler({cooldownMs:20}),a=await s.acquire([c('a')]);
 a.release(Object.assign(Error('rate limit'),{status:429}));
 const b=await s.acquire([c('b'),c('c','other')]);assert.equal(b.target,'c');b.release();
 const resumed=await s.acquire([c('b')]);assert.equal(resumed.target,'b');resumed.release();
});
test('waiting jobs can be aborted without acquiring a model',async()=>{
 const s=new ModelScheduler(),a=await s.acquire([c('a')]),controller=new AbortController();
 const b=s.acquire([c('a')],{signal:controller.signal});controller.abort();await assert.rejects(b,{name:'AbortError'});a.release();assert.equal(s.active.size,0);
});
