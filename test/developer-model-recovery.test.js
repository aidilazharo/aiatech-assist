'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const recovery=require('../src/developer-model-recovery');
const tdd=require('../src/developer-tdd');
function fixture(){
 const make=(id,vendor='copilot')=>({id,name:id,vendor,sendRequest(){}});
 const first=make('GPT-6.1 Terra'),second=make('GPT-6.2 Astra'),third=make('GPT-6.2 Sol'),external=make('External','other');
 const primary={kind:'vscode',model:first,vendor:first.vendor,label:first.name,allowModelFallback:false};
 return {primary,vscodeApi:{lm:{selectChatModels:async()=>[first,second,third,external,second]}}};
}
const valid=JSON.stringify({summary:'test',files:[{path:'test/person.test.js',content:"test('person empty state',()=>assert.equal(1,1));"}]});
test('rejected manifest rotates to a different authorized model and provides sanitized diagnostic context',async()=>{
 const f=fixture(),calls=[],events=[];
 const result=await recovery.run({...f,prompt:'Generate executable RED test.',request:async(target,prompt)=>{calls.push({id:target.model.id,prompt});return calls.length===1?'{"files":[]}':valid;},validate:raw=>tdd.guardManifest(raw,{kind:'test'}),onAttempt:async e=>events.push(e)});
 assert.equal(result.raw,valid);assert.equal(calls.length,2);assert.notEqual(calls[0].id,calls[1].id);
 assert.match(calls[1].prompt,/files count: 0/);assert.ok(events.some(e=>e.status==='failed'));assert.ok(events.some(e=>e.status==='verified'));
 assert.equal(f.primary.allowModelFallback,false);
});
test('three attempts remain bounded and only eligible same-provider models are used',async()=>{
 const f=fixture(),calls=[];
 await assert.rejects(recovery.run({...f,prompt:'test',request:async target=>{calls.push(target.model.id);return '{"reason":"do not log this private content"}';},validate:raw=>tdd.guardManifest(raw,{kind:'test'})}),{code:'AI_MODEL_RECOVERY_EXHAUSTED'});
 assert.equal(calls.length,3);assert.equal(new Set(calls).size,3);assert.ok(!calls.includes('External'));
 assert.equal(recovery.shape('{"files":[]}'),'files count: 0');
 assert.equal(recovery.shape('{"private":"secret"}'),'missing or invalid files array');
 assert.doesNotMatch(recovery.classification(Error('secret value'),'{"private":"secret"}'),/secret/);
});
test('terminal permission and quota errors never rotate to bypass provider policy',async()=>{
 for(const status of [401,403,429]){
  let count=0;const events=[];
  await assert.rejects(recovery.run({...fixture(),prompt:'test',request:async()=>{count++;throw Object.assign(Error('denied'),{status});},onAttempt:async e=>events.push(e)}),{status});
  assert.equal(count,1);assert.ok(events.some(e=>e.status==='failed'));
 }
});
test('outer retry offset rotates models without expanding the existing attempt budget',async()=>{
 const f=fixture(),calls=[];
 for(let offset=0;offset<3;offset++)await recovery.run({...f,prompt:'test',offset,maxAttempts:1,request:async t=>{calls.push(t.model.id);return valid;}});
 assert.equal(new Set(calls).size,3);
 const controller=new AbortController();controller.abort();
 await assert.rejects(recovery.run({...f,prompt:'test',signal:controller.signal,request:async()=>{throw Error('must not execute');}}),{name:'AbortError'});
});

test('single-model retries report no rotation and record only safe response metadata',async()=>{
 const f=fixture(),events=[],calls=[];
 f.vscodeApi.lm.selectChatModels=async()=>[f.primary.model];
 await assert.rejects(recovery.run({...f,prompt:'test',offset:1,maxAttempts:1,request:async t=>{calls.push(t);return '{"summary":"private response","files":[]}';},validate:raw=>tdd.guardManifest(raw,{kind:'test'}),onAttempt:async e=>events.push(e)}),{code:'AI_MODEL_RECOVERY_EXHAUSTED'});
 assert.equal(calls[0].allowModelFallback,false);
 assert.match(events[0].reason,/no model change/);
 assert.equal(events[1].fileCount,0);assert.ok(events[1].responseChars>0);
 assert.doesNotMatch(JSON.stringify(events),/private response/);
});
test('explicit recovery model cannot be silently reselected by downstream scheduler',async()=>{
 const f=fixture();f.primary.allowModelFallback=true;
 await recovery.run({...f,prompt:'test',maxAttempts:1,request:async t=>{assert.equal(t.allowModelFallback,false);return valid;}});
 assert.equal(f.primary.allowModelFallback,true);
});
