'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const g=require('../src/ba-independent-grill');
const {blank,change}=require('../src/ba-independent-cycle-store');
const checksum='a'.repeat(64),actor='owner';
test('Grill questions are bounded, source-bound and answers must be explicitly supplied',()=>{
 const questions=g.parse('{"questions":[{"key":"scope","question":"Which users are included?"}]}');
 assert.throws(()=>g.parse('{"questions":[{"key":"bad","question":"Test"}]}'),/Invalid Grill/);
 assert.throws(()=>g.answersFor(questions,[''],true),/Answer each/);
 assert.deepEqual(g.answersFor(questions,[''],false),['']);
 const record={sourceChecksum:checksum,questions,answers:['Staff only'],completed:true};
 assert.throws(()=>g.validate(record,'b'.repeat(64)),/source changed/);
 assert.match(g.merge({scope:'Original scope'},record).scope,/Original scope[\s\S]*Staff only/);
 assert.deepEqual(g.merge(g.merge({},record),record),g.merge({},record));
});
test('Grill state persists through draft saves and clears on source replacement',()=>{
 let s=blank('demo',actor);
 s=change(s,actor,'upload',{source:{checksum,name:'sample.pdf',attachment:'source-'+checksum+'.pdf'}});
 assert.equal(g.pending(s),true);
 s=change(s,actor,'grill-questions',{sourceChecksum:checksum,questions:[{key:'scope',question:'Which users?'}]});
 assert.throws(()=>change(s,'other','grill-save',{sourceChecksum:checksum,answers:['staff']}),/Read-only/);
 s=change(s,actor,'grill-save',{sourceChecksum:checksum,answers:['staff']});
 assert.equal(s.grill.completed,false);
 s=change(s,actor,'grill-complete',{sourceChecksum:checksum,answers:['staff']});
 assert.equal(g.pending(s),false);
 s=change(s,actor,'replace-source',{source:{checksum:'b'.repeat(64),name:'new.pdf',attachment:'source-'+'b'.repeat(64)+'.pdf'}});
 assert.equal(s.grill,undefined);assert.equal(g.pending(s),true);
});
test('empty question set needs explicit completion',()=>{
 const s=change(blank('demo',actor),actor,'upload',{source:{checksum,name:'sample.pdf',attachment:'source-'+checksum+'.pdf'}});
 const q=change(s,actor,'grill-questions',{sourceChecksum:checksum,questions:[]});
 assert.equal(g.pending(q),true);
 assert.equal(g.pending(change(q,actor,'grill-complete',{sourceChecksum:checksum,answers:[]})),false);
});

test('Saved incomplete Grill blocks discovery and decision generalization until completed',()=>{
 let s=change(blank('demo',actor),actor,'upload',{source:{checksum,name:'sample.pdf',attachment:'source-'+checksum+'.pdf'}});
 s=change(s,actor,'grill-questions',{sourceChecksum:checksum,questions:[{key:'scope',question:'Which users?'}]});
 assert.throws(()=>change(s,actor,'discovery',{answers:{}}),/Complete the Grill/);
 assert.throws(()=>change(s,actor,'generalize-decisions',{answers:{}}),/Complete the Grill/);
 s=change(s,actor,'grill-complete',{sourceChecksum:checksum,answers:['Staff only']});
 assert.doesNotThrow(()=>change(s,actor,'discovery',{answers:g.merge({},s.grill)}));
});

test('Model response normalization accepts exact discovery labels and common JSON shapes',()=>{
 assert.deepEqual(g.parse('{"questions":[{"category":"In scope and out of scope","text":"Who can approve?"},{"key":"SCOPE","question":"Who can approve?"}]}'),[{key:'scope',question:'Who can approve?'}]);
 assert.deepEqual(g.parse([{discoveryKey:'business_rules',question:'Which rule applies?'}]),[{key:'businessRules',question:'Which rule applies?'}]);
 assert.throws(()=>g.parse('{"questions":[{"key":"unknown","question":"Which rule?"}]}'),/unknown discovery key/);
 assert.throws(()=>g.parse('{"questions":[{"key":"scope","question":"Who?"},{"key":"data","question":"Who?"}]}'),/conflicting categories/);
 assert.throws(()=>g.parse('{"questions":null}'),/expected a questions array/);
 assert.throws(()=>g.normalizeQuestions([{key:'SCOPE',question:'Who?'}]),/Invalid Grill/);
});
test('Invalid AI JSON is repaired with bounded retry and model rotation',async()=>{
 const calls=[];
 const result=await g.generateQuestions({doc:'Example source',answers:{},ai:async(p,n,o)=>{calls.push({p,o});return calls.length===1?'{"questions":[{"key":"bad","question":"Who?"}]}':'{"questions":[{"key":"scope","question":"Who?"}]}';}});
 assert.deepEqual(result,[{key:'scope',question:'Who?'}]);assert.equal(calls.length,2);
 assert.equal(calls[1].o.modelOffset,1);assert.match(calls[1].p,/Previous response failed validation/);
});
test('Repeated malformed Grill response never creates an empty successful review',async()=>{
 let calls=0;
 await assert.rejects(g.generateQuestions({doc:'Source',answers:{},ai:async()=>{calls++;return '{}';}}),/after 3 attempts/);
 assert.equal(calls,3);
});
