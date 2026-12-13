'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {presentation}=require('../src/developer-branch-presentation');
const pre='a'.repeat(40),initial='b'.repeat(40),full='c'.repeat(40);
const receipt={stage:'full',pr:1,testsRun:true,mergeSha:full,previewVersions:{pre,initial,full}};
test('globe opens only the last successful version, failure retries same stage',()=>{
 for(const [stage,expected,commit] of [['pre','',''],['initial','pre',pre],['full','initial',initial]]){
  const row=presentation(receipt,{stage,reason:'specific error'});
  assert.equal(row.previewStage,expected);assert.equal(row.previewCommit,commit);
  assert.equal(row.nextStage,stage);assert.equal(row.failureReason,'specific error');assert.equal(row.finished,false);
 }
});
test('successful stages advance and full opens exact integrated version',()=>{
 assert.equal(presentation(null,null).previewStage,'');
 assert.equal(presentation({stage:'pre',commit:pre},null).nextStage,'initial');
 assert.equal(presentation({stage:'initial',commit:initial,testsRun:true},null).nextStage,'full');
 assert.equal(presentation(receipt,null).previewCommit,full);
 assert.equal(presentation(receipt,null).finished,true);
 assert.equal(presentation({stage:'full',testsRun:true,previewVersions:{pre,initial}},null).previewStage,'initial');
});
test('legacy untested initial and changed source cannot become preview evidence',()=>{
 assert.equal(presentation({stage:'initial',commit:initial,testsRun:false,previewVersions:{pre}},null).previewStage,'pre');
 assert.equal(presentation({stage:'initial',commit:initial,testsRun:true,requiresRevalidation:true,previewVersions:{pre}},null).previewCommit,pre);
});
