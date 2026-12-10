'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{approved,selectable}=require('../src/developer-ux-eligibility');
const scope={brId:'BR-026',key:'TC-26',issueId:'123',hash:'a'.repeat(64)};
const record={status:'approved',sourceBrId:scope.brId,brId:scope.brId,key:scope.key,issueId:scope.issueId,sourceBRHashScope:'br-v1',sourceBRHash:scope.hash,reviewerId:'designer',reviewedAt:'2026-12-10T00:00:00Z',prototype:{screens:[{name:'Product'}]}};
test('only exact current human-approved handoff qualifies',()=>{assert.equal(approved(record,scope),true);for(const bad of [null,{...record,status:'review'},{...record,status:'rejected'},{...record,sourceBRHash:'b'.repeat(64)},{...record,issueId:'124'},{...record,reviewerId:''},{...record,prototype:{screens:[]}}])assert.equal(approved(bad,scope),false);});
test('eligibility cannot carry forward across BR revisions',()=>{assert.equal(selectable({uxApproved:true,revision:1},1),true);assert.equal(selectable({uxApproved:true,revision:1},2),false);assert.equal(selectable({uxApproved:false,revision:1},1),false);});
