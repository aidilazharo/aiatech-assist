'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {transition,keyFor}=require('../src/ba-cycle-transfer');
const document=keyFor({sourceDocuments:[{sourceId:'DOC-test'}]});
const input={document,initialOwner:'a',actor:'a',target:'b',expectedRevision:0,scope:['ba-br-BR-1'],action:'offer'};
test('offer locks cycle without changing owner; accept atomically transfers children',()=>{
 const original={'ba-br-BR-1':{ownerId:'a',revision:2}};
 const offered=transition(original,input);
 assert.equal(offered.record.ownerId,'a');assert.equal(offered.record.pending.to,'b');
 assert.throws(()=>transition(offered.documents,{...input,action:'accept',actor:'c',expectedRevision:1}));
 const accepted=transition(offered.documents,{...input,action:'accept',actor:'b',expectedRevision:1});
 assert.equal(accepted.record.ownerId,'b');assert.equal(accepted.documents['ba-br-BR-1'].ownerId,'b');
 assert.equal(accepted.record.pending,null);assert.equal(original['ba-br-BR-1'].ownerId,'a');
});
test('reject and cancel preserve owner and clear pending; stale decisions fail',()=>{
 const offered=transition({},input);
 for(const [action,actor] of [['reject','b'],['cancel','a']]){
  const result=transition(offered.documents,{...input,action,actor,expectedRevision:1});
  assert.equal(result.record.ownerId,'a');assert.equal(result.record.pending,null);assert.equal(result.record.outcome.action,action);
 }
 assert.throws(()=>transition(offered.documents,{...input,action:'accept',actor:'b'}),/changed/);
 assert.throws(()=>transition({'ba-br-BR-1':{ownerId:'c',revision:1}},input),/differs/);
});

test('claim is restricted to an unowned cycle and rejects stale or foreign child ownership',()=>{
 const claim={document,actor:'a',actorName:'Analyst A',expectedRevision:0,scope:['ba-br-BR-1'],action:'claim'};
 const result=transition({},claim);
 assert.equal(result.record.ownerId,'a');assert.equal(result.record.revision,1);
 assert.equal(result.documents['ba-br-BR-1'],undefined);
 assert.throws(()=>transition(result.documents,{...claim,expectedRevision:1,actor:'b'}),/already has an owner/);
 assert.throws(()=>transition(result.documents,claim),/changed/);
 assert.throws(()=>transition({'ba-br-BR-1':{ownerId:'b',revision:1}},claim),/differs/);
 assert.throws(()=>transition({'ba-br-BR-1':{ownerId:'a',pending:{to:'b'},revision:1}},claim),/differs/);
});
