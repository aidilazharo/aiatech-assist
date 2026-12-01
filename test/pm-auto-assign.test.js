'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const pm=require('../src/pm-jira-assignment');
test('Auto Assign balances open workload and keeps existing owners',()=>{
 const targets=[{key:'TC-1',roleId:'software-developer',owner:''},{key:'TC-2',roleId:'software-developer',owner:''},{key:'TC-3',roleId:'software-developer',owner:'dev-A'},{key:'TC-4',roleId:'qa-engineer',owner:''},{key:'TC-5',roleId:'qa-engineer',owner:'',status:'Done'}];
 const users=[{accountId:'dev-A',name:'A'},{accountId:'dev-B',name:'B'}];
 const result=pm.autoPlan({targets,items:[{assigneeId:'dev-A',status:'In Progress'},{assigneeId:'dev-B',status:'Done'}],eligibleByKey:new Map([['TC-1',users],['TC-2',users]])});
 assert.deepEqual(result.targets.map(x=>[x.key,x.accountId]),[['TC-1','dev-B'],['TC-2','dev-A']]);
 assert.deepEqual(result.skipped,['TC-4']);
});
test('Auto Assign rejects owned tasks before any write',async()=>{
 await assert.rejects(pm.change({auto:true,targets:[{key:'TC-1',roleId:'software-developer',owner:'dev-A',accountId:'dev-B'}],projectKey:'TC',readIssue:async()=>{throw Error('must not read');},setAssignee:async()=>{throw Error('must not write');}}),/unassigned/);
});
