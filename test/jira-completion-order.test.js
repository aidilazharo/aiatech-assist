'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),order=require('../src/jira-completion-order');
const rows=()=>[{key:'P-1',type:'Epic',labels:['A1'],statusCategory:'done'},{key:'P-2',type:'Task',labels:['B1'],statusCategory:'done'},{key:'P-3',type:'Task',labels:['B2'],statusCategory:'new'},{key:'P-4',type:'Task',labels:['B3']}];
test('B3 requires ALL A1 B1 B2; reopened prerequisites relock it',()=>{const r=rows();assert.equal(order.project(r)[3].completionBlocked,true);r[2].statusCategory='done';assert.equal(order.project(r)[3].completionBlocked,false);for(const i of [0,1,2]){r[i].statusCategory='new';assert.equal(order.project(r)[3].completionBlocked,true);r[i].statusCategory='done';}});
test('missing, duplicate and incomplete inventory fail closed',()=>{const r=rows();r[2].labels=['B1'];assert.equal(order.project(r)[3].completionBlocked,true);assert.equal(order.project(r,{complete:false})[0].completionBlocked,true);r[0].labels=[];assert.equal(order.project(r)[0].completionBlocked,true);});
test('AI plan preserves existing labels and validates exact coverage and dependency order',()=>{const r=[{key:'P-1',type:'Epic',labels:['A1']},{key:'P-2',type:'Task',labels:[],dependsOn:['P-1']}];assert.deepEqual(order.validatePlan(r,[{key:'P-2',label:'A2'}]),[{key:'P-2',label:'A2'}]);assert.throws(()=>order.validatePlan(r,[{key:'P-2',label:'A1'}]));assert.throws(()=>order.validatePlan(r,[{key:'P-2',label:'A3'}]));assert.throws(()=>order.validatePlan(r,[]));});

test('all earlier phases must be complete, including A2 and A3 before B1, and B before C',()=>{
 const r=['A1','A2','A3','B1','B2','C1'].map((label,i)=>({key:'P-'+(i+1),type:'Task',labels:[label],statusCategory:'done'}));
 r[2].statusCategory='new';
 let p=order.project(r);assert.equal(p[3].completionBlocked,true);assert.equal(p[5].completionBlocked,true);assert.match(p[3].completionBlockers.join(' '),/A3/);
 r[2].statusCategory='done';r[4].statusCategory='new';
 p=order.project(r);assert.equal(p[3].completionBlocked,false);assert.equal(p[5].completionBlocked,true);
 r[4].statusCategory='done';assert.equal(order.project(r)[5].completionBlocked,false);
});
test('missing phase letters and missing numbers fail closed',()=>{
 const r=[{key:'P-1',type:'Task',labels:['A1'],statusCategory:'done'},{key:'P-2',type:'Task',labels:['A3'],statusCategory:'done'},{key:'P-3',type:'Task',labels:['C1']}];
 const p=order.project(r);assert.match(p[2].completionBlockers.join(' '),/A2/);assert.match(p[2].completionBlockers.join(' '),/Missing phase B/);
 assert.throws(()=>order.validatePlan(r,[]),/Missing/);
});
test('final verification and deployment must be later phases than implementation',()=>{
 const r=[{key:'P-1',type:'Task',summary:'Implement account API',labels:[]},{key:'P-2',type:'Task',summary:'Regression testing',labels:[]},{key:'P-3',type:'Task',summary:'Deploy production release',labels:[]}];
 assert.deepEqual(order.validatePlan(r,[{key:'P-1',label:'A1'},{key:'P-2',label:'B1'},{key:'P-3',label:'C1'}]).map(x=>x.label),['A1','B1','C1']);
 assert.throws(()=>order.validatePlan(r,[{key:'P-1',label:'B1'},{key:'P-2',label:'A1'},{key:'P-3',label:'C1'}]),/phase order/);
 assert.throws(()=>order.validatePlan(r,[{key:'P-1',label:'A1'},{key:'P-2',label:'A2'},{key:'P-3',label:'B1'}]),/phase order/);
 assert.equal(order.lifecycleRank({summary:'Prepare UAT test plan'}),null);
 assert.equal(order.lifecycleRank({summary:'Deployment planning'}),null);
 assert.equal(order.lifecycleRank({summary:'Unit tests for API'}),null);
});
