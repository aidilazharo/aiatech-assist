'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{advance,completed}=require('../src/developer-document-stages');
test('document runs pre then initial then full, with no skipped stage',async()=>{
 let state='pre';const events=[];
 const result=await advance({next:async()=>state,update:async s=>events.push(s),preview:async s=>{state=s==='pre'?'initial':'full';return {status:'complete'};},full:async()=>({status:'complete'})});
 assert.deepEqual(events,['pre','initial','full']);assert.equal(result.status,'complete');
});
test('failed smoke test never starts full development',async()=>{
 let state='initial',full=false;
 const result=await advance({next:async()=>state,preview:async()=>({status:'failed'}),full:async()=>{full=true;}});
 assert.equal(full,false);assert.equal(result.status,'failed');
});
test('resume full only with verified stage checkpoint and lock only all done',async()=>{
 let called=false;
 await advance({next:async()=>'full',preview:async()=>{throw Error('unexpected');},full:async()=>{called=true;}});
 assert.equal(called,true);
 const scope={entries:[{key:'TC-1'},{key:'TC-2'}]},done=r=>r.status==='Done';
 assert.equal(completed(scope,[{key:'TC-1',status:'Done'}],done),false);
 assert.equal(completed(scope,[{key:'TC-1',status:'Done'},{key:'TC-2',status:'Done'}],done),true);
});
