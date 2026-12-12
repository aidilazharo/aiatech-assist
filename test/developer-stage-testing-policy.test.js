'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const testing=require('../src/developer-stage-testing'),stages=require('../src/developer-branch-stages');
const scope={brId:'BR-026',revision:1,approvalSha:'a'.repeat(40)};
test('pre skips tests and initial/full require separate receipts',async()=>{
 assert.equal(await testing.prepare({stage:'pre'}),null);
 for(const [stage,marker] of [['pre','skipped'],['initial','minimal-tdd-passed'],['full','full-tdd-passed']]){
  assert.ok(stages.marker(stage,scope).includes('ATGV-Tests: '+marker));
  assert.equal(stages.stageOf(stages.marker(stage,scope),scope),stage);
 }
 assert.equal(stages.stageOf(stages.marker('full',scope,false,true),scope),'full');
});
