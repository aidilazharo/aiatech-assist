'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const sync=require('../src/developer-br-jira-sync');
function fixture(){
 const issue={key:'TC-1',fields:{project:{key:'TC'},assignee:{accountId:'dev'},updated:'1',status:{name:'To Do',statusCategory:{key:'new'}}}};
 const moves=[],options=[{id:'1',to:'In Progress',statusCategory:'indeterminate'},{id:'2',to:'Done',statusCategory:'done'},{id:'3',to:'In Review',statusCategory:'indeterminate'},{id:'4',to:'Blocked',statusCategory:'indeterminate'}];
 const args={entry:{key:'TC-1',roleId:'software-developer'},projectKey:'TC',accountId:'dev',read:async()=>structuredClone(issue),validate:()=>true,transitions:async()=>options,completionTransition:t=>t.statusCategory==='done',verifyDelivery:async()=>{},move:async(key,id,updated)=>{assert.equal(updated,issue.fields.updated);moves.push(id);const t=options.find(t=>t.id===id);issue.fields.status={name:t.to,statusCategory:{key:t.statusCategory}};}};
 return {issue,moves,args};
}
test('start and error use only supported nonterminal transitions; completion requires verified delivery',async()=>{
 const f=fixture();assert.equal((await sync.sync({...f.args,phase:'start'})).status,'In Progress');
 await assert.rejects(sync.sync({...f.args,phase:'complete',verifyDelivery:async()=>{throw Error('not integrated');}}),/not integrated/);
 assert.deepEqual(f.moves,['1']);assert.equal((await sync.sync({...f.args,phase:'review'})).status,'In Review');
 assert.equal((await sync.sync({...f.args,phase:'complete'})).status,'Done');
 await sync.sync({...f.args,phase:'error'});assert.deepEqual(f.moves,['1','3','2']);
});
test('scope, assignment and readback are verified',async()=>{
 const f=fixture();await assert.rejects(sync.sync({...f.args,accountId:'other',phase:'start'}),/ownership changed/);
 await assert.rejects(sync.sync({...f.args,phase:'start',move:async()=>{}}),/could not be verified/);
});
test('only mapped tasks with all acceptance checks and final regression passed qualify',()=>{
 const criteria=[{jiraKey:'TC-1',status:'complete',regression:'passed'},{jiraKey:'TC-1',status:'already-implemented',regression:'passed'},{jiraKey:'TC-2',status:'complete',regression:'pending-final'},{jiraKey:'TC-3',status:'complete',regression:'passed'}];
 assert.deepEqual(sync.completedKeys(criteria,['TC-1','TC-2']),['TC-1']);
});
