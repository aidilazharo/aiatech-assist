'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {request}=require('../src/ba-ai-recovery');
const options={prompt:'verified source',maxChars:1000,parse:JSON.parse,timeoutMs:100};
test('automatically retries missing choices and malformed JSON without requesting input',async()=>{
 let calls=0;const progress=[];
 const result=await request({...options,progress:x=>progress.push(x),ai:async(prompt)=>{calls++;if(calls===1)throw Error('Response contained no choices.');assert.match(prompt,/Do not ask the user questions/);if(calls===2)return 'invalid';return '{"requirements":[1]}';}});
 assert.deepEqual(result,{requirements:[1]});assert.equal(calls,3);assert.equal(progress.length,2);
});
test('bounds ignored cancellation and retries timed-out provider requests',async()=>{
 let calls=0;let child;
 const result=await request({...options,timeoutMs:15,ai:async(_p,_m,{signal})=>{calls++;if(calls===1){child=signal;return new Promise(()=>{});}return '{}';}});
 assert.deepEqual(result,{});assert.equal(child.aborted,true);assert.equal(calls,2);
});
test('cancellation and authorization failures do not trigger retries',async()=>{
 let calls=0;const controller=new AbortController();
 await assert.rejects(request({...options,signal:controller.signal,ai:async()=>{calls++;controller.abort();return new Promise(()=>{});}}),{name:'AbortError'});assert.equal(calls,1);
 await assert.rejects(request({...options,ai:async()=>{calls++;throw Error('403 Forbidden');}}),/403/);assert.equal(calls,2);
});
test('exhaustion fails closed without returning or saving fabricated requirements',async()=>{
 let calls=0;await assert.rejects(request({...options,ai:async()=>{calls++;return '';}}),{code:'ATGV_BA_AI_RECOVERY_EXHAUSTED'});assert.equal(calls,3);
});
