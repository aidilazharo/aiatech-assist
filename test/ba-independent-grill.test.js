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
