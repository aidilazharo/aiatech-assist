'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const rerun=require('../src/ba-independent-rerun');
const bytes=Buffer.from('Original verified source document');
const checksum=crypto.createHash('sha256').update(bytes).digest('hex');
const original={pageId:'123',revision:7,state:{id:'BR-DRAFT-original',ownerId:'owner',source:{name:'source.pdf',checksum},publicationJournal:{items:[{status:'confirmed',key:'TC-1'}]}}};
function fixture(){
 let result=structuredClone(original);const calls=[];
 const store={read:async id=>{calls.push(['read',id]);return result;},original:async()=>bytes,
  create:async options=>{calls.push(['create',options]);return {pageId:'456',revision:1,state:{}};},
  attach:async(...args)=>{calls.push(['attach',...args]);return {pageId:'456',revision:2,state:{source:{checksum}}};}};
 return {store,calls,set:row=>{result=row;}};
}
test('rerun creates a linked revision from exactly the saved bytes without changing Jira or the original',async()=>{
 const {store,calls}=fixture(),created=[],saved=[];
 const draft=await rerun.start({store,row:original,actor:'owner',onCreated:async row=>created.push(row.pageId),saveSource:async(row,source,actual)=>saved.push([row.pageId,source.checksum,actual])});
 assert.equal(draft.pageId,'456');assert.deepEqual(created,['456']);
 assert.deepEqual(calls.find(x=>x[0]==='create')[1],{revisionOf:{id:original.state.id,pageId:'123',revision:7},expectedActor:'owner'});
 assert.equal(calls.find(x=>x[0]==='attach')[4],bytes);assert.equal(saved[0][1],checksum);
 assert.equal(original.state.publicationJournal.items[0].key,'TC-1');
});
test('rerun rejects changed ownership, revisions and corrupt source before creating a draft',async()=>{
 for(const altered of [{...original,revision:8},{...original,state:{...original.state,ownerId:'other'}},{...original,state:{...original.state,publicationJournal:{items:[{status:'uncertain'}]}}}]){
  const f=fixture();f.set(altered);await assert.rejects(rerun.start({store:f.store,row:original,actor:'owner'}),/ownership or publication changed/);
  assert.ok(!f.calls.some(x=>x[0]==='create'));
 }
 const f=fixture();f.store.original=async()=>Buffer.from('not the same source');
 await assert.rejects(rerun.start({store:f.store,row:original,actor:'owner'}),/source could not be verified/);
 assert.ok(!f.calls.some(x=>x[0]==='create'));
});
