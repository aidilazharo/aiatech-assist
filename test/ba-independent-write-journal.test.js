'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const journal=require('../src/ba-independent-write-journal');
const root='draft/R-001',child=root+'/story';
const intent={status:'prepared-only',fingerprint:'a'.repeat(64),binding:'b'.repeat(64),actor:'a',projectId:'101',projectKey:'DEMO',
 items:[{path:root,kind:'Epic',parent:null,marker:'atgv-'+'a'.repeat(24),issueTypeId:'1'},
 {path:child,kind:'Story',parent:root,marker:'atgv-'+'b'.repeat(24),issueTypeId:'2'}]};
const initial=()=>journal.start(intent,[{root,brId:'BR-021'}]);
const change=(j,action,path=root,attemptId='attempt-0000000001',extra={})=>journal.transition(j,{action,path,attemptId,actor:'a',...extra});
const evidence={verified:true,attemptId:'attempt-0000000001',projectId:'101',reporterId:'a',issueTypeId:'1',key:'DEMO-1',markers:[intent.items[0].marker],parentKey:''};
test('parent must be confirmed before child; uncertain writes cannot be replayed',()=>{
 const j=initial();
 assert.throws(()=>change(j,'begin',child),/parent/);
 const begun=change(j,'begin'),uncertain=change(begun,'uncertain');
 assert.equal(j.items[0].status,'pending');
 assert.throws(()=>change(uncertain,'begin'),/already attempted/);
 assert.throws(()=>change(uncertain,'reset'),/cannot be reset/);
 assert.throws(()=>change(uncertain,'confirm',root,undefined,{evidence:{...evidence,verified:false}}),/not been independently verified/);
 const confirmed=change(uncertain,'confirm',root,undefined,{evidence});
 assert.equal(confirmed.items[0].key,'DEMO-1');
 assert.equal(change(confirmed,'begin',child,'attempt-0000000002').items[1].status,'in-flight');
});
test('wrong account, project, reporter, marker or type cannot confirm a write',()=>{
 const begun=change(initial(),'begin');
 for(const override of [{projectId:'102'},{reporterId:'b'},{issueTypeId:'2'},{markers:['wrong']},{key:'OTHER-1'}]){
  assert.throws(()=>change(begun,'confirm',root,undefined,{evidence:{...evidence,...override}}),/not been independently verified/);
 }
 assert.throws(()=>change(begun,'confirm',root,undefined,{actor:'b',evidence}),/actor/);
 assert.throws(()=>journal.start(intent,[]),/reservations/);
});

 test('acknowledged create key survives verification interruption and rejects mismatched recovery',()=>{const begun=change(initial(),'begin');const recorded=change(begun,'record-response',root,undefined,{observedKey:'DEMO-1'});const uncertain=change(recorded,'uncertain');assert.equal(journal.validate(intent,uncertain).items[0].observedKey,'DEMO-1');assert.throws(()=>change(uncertain,'confirm',root,undefined,{evidence:{...evidence,key:'DEMO-2'}}),/independently verified/);assert.equal(change(uncertain,'confirm',root,undefined,{evidence}).items[0].key,'DEMO-1');assert.throws(()=>change(uncertain,'rejected',root,undefined,{observedStatus:400}),/explicit create rejection/);});
 test('definite create rejection is retryable while an uncertain write cannot be reset',()=>{const begun=change(initial(),'begin');const pending=change(begun,'rejected',root,undefined,{observedStatus:400});assert.equal(journal.validate(intent,pending).items[0].status,'pending');assert.throws(()=>change(begun,'rejected',root,undefined,{observedStatus:503}),/explicit create rejection/);});
