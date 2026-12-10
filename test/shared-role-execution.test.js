'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),execution=require('../src/shared-role-execution');
function store(){let documents={},version=0;return {read:async()=>({documents:structuredClone(documents),version}),save:async(state,next)=>{if(state.version!==version)throw Error('version conflict');documents=structuredClone(next);version++;}};}
const actor=(accountId,roleId='software-developer')=>({accountId,accountName:accountId,roleId,brId:'BR-035'});
test('project lock rejects concurrent runs, including different role and same account, and releases safely',async()=>{
 const s=store(),a=await execution.acquire(s,actor('a'));
 await assert.rejects(execution.acquire(s,actor('b','ux-designer')),/already active/);
 await assert.rejects(execution.acquire(s,actor('a')),/already active/);
 await a.release();const b=await execution.acquire(s,actor('b'));
 await assert.rejects(a.assertHeld(),/lock changed/);assert.equal(await a.release(),false);await b.assertHeld();await b.release();
});
test('simultaneous acquisitions cannot both win',async()=>{
 const s=store(),results=await Promise.allSettled([execution.acquire(s,actor('a')),execution.acquire(s,actor('b'))]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 await results.find(r=>r.status==='fulfilled').value.release();
});
test('completion assignment replaces old owner only for nonterminal verified tasks',async()=>{
 const issue={key:'TC-1',fields:{project:{key:'TC'},assignee:{accountId:'old'},updated:'1',status:{name:'In Progress',statusCategory:{key:'indeterminate'}}}};
 let writes=0;const args={entry:{key:'TC-1',roleId:'software-developer'},projectKey:'TC',accountId:'new',readIssue:async()=>structuredClone(issue),setAssignee:async(k,id)=>{writes++;issue.fields.assignee={accountId:id};},validate:()=>true,assertHeld:async()=>{}};
 assert.equal((await execution.assignCompleted(args)).changed,true);
 assert.equal(issue.fields.assignee.accountId,'new');assert.equal(writes,1);
 issue.fields.status={name:'Done',statusCategory:{key:'done'}};assert.equal((await execution.assignCompleted({...args,accountId:'other'})).preserved,true);assert.equal(writes,1);
});

test('busy lock waits without overwriting active owner and resumes only after release',async()=>{
 const s=store(),a=await execution.acquire(s,actor('a'));let busy;
 try{await execution.acquire(s,actor('b','ux-designer'));}catch(error){busy=error;}
 assert.equal(busy.code,execution.BUSY);let polls=0;
 await busy.wait({pollMs:1,onWaiting:async label=>{assert.match(label,/BR-035/);},sleep:async()=>{polls++;await a.release();}});
 assert.equal(polls,1);const b=await execution.acquire(s,actor('b','ux-designer'));await b.release();
});
test('waiting for a lock can be stopped without modifying its owner',async()=>{
 const s=store(),a=await execution.acquire(s,actor('a'));let busy;
 try{await execution.acquire(s,actor('b'));}catch(error){busy=error;}
 let stop=false;await assert.rejects(busy.wait({pollMs:1,check:()=>{if(stop)throw Error('stop');},sleep:async()=>{stop=true;}}),/stop/);await a.assertHeld();await a.release();
});
