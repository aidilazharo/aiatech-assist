'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const adapter=require('../src/developer-design-handoff'),shared=require('../src/shared-ux-handoff');
const br={id:'BR-012',status:'approved',approvedRevision:100,livePublishedSnapshot:true,publishedFingerprint:'a'.repeat(64),approvedContent:{title:'Person names',objective:'CRUD',scope:'names',acceptanceCriteria:'persist',features:[]}};
const register={brs:[br],synced:{'BR-012':{key:'TC-712',issueId:'12345'}}};
test('BR scoped design identity is stable across workstations and unrelated changes',()=>{
 const a=adapter.scopedInputs(register,'BR-012');
 const b={...register,brs:[{...br,approvedRevision:999},{...br,id:'BR-999',approvedContent:{...br.approvedContent,title:'Other'}}]};
 assert.equal(adapter.scopedInputs(b,'BR-012').hash,a.hash);
 assert.notEqual(adapter.scopedInputs({...register,brs:[{...br,publishedFingerprint:'b'.repeat(64)}]},'BR-012').hash,a.hash);
 const record={key:'TC-712',sourceBrId:'BR-012',status:'approved',reviewedBy:'Designer',reviewedAt:'2026-11-29T00:00:00Z',revisionNumber:2,sourceBRHash:a.hash,sourceBRHashScope:'br-v1',prototype:{screens:[{name:'Person names',components:['Name field'],interactions:['Save']}]},handoff:{summary:'CRUD'}};
 const value=shared.payload(record,register,'BR-012','designer-id');
 assert.equal(value.status,'approved');
 assert.equal(adapter.matchesSnapshot(value,b,'BR-012'),true);
 assert.throws(()=>shared.payload({...record,status:'review'},register,'BR-012','designer-id','approved'),/Review and approve/);
 assert.throws(()=>shared.validate(value,{...shared.binding(register,'BR-012'),issueId:'999'}),/identity/);
 assert.equal(shared.payload(record,register,'BR-012','designer-id','rejected').prototype,null);
});
test('shared approval is available without any local designer directory and disapproval hides it',async()=>{
 const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-ux-shared-'));
 try{
  const approvedHash=require('../src/design-proposals').approvedInputs(register).hash;
  const sharedRecord={key:'TC-712',sourceBrId:'BR-012',sourceStoryKey:'TC-712',status:'approved',exists:true,revisionNumber:1,sourceBRHash:adapter.scopedInputs(register,'BR-012').hash,sourceBRHashScope:'br-v1',prototype:{screens:[{name:'Person names',components:['Name field'],interactions:['Save']}]}};
  const result=await adapter.ticketDesignsForBr(root,register,'BR-012',{approvedHash,sharedRecord});
  assert.equal(result.length,1);assert.equal(result[0].sharedVerified,true);
  assert.deepEqual(await adapter.ticketDesignsForBr(root,register,'BR-012',{approvedHash,sharedRecord:{...sharedRecord,status:'rejected'}}),[]);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});

test('shared handoff writes use new attachment versions and reject stale revocations',async()=>{
 const scope=shared.binding(register,'BR-012');
 const store=Object.create(shared.Store.prototype);
 const record={key:scope.key,sourceBrId:scope.brId,status:'approved',reviewedBy:'Designer',reviewedAt:'2026-11-29T00:00:00Z',generatedAt:'2026-11-28T23:00:00Z',revisionNumber:2,sourceBRHash:adapter.scopedInputs(register,scope.brId).hash,sourceBRHashScope:'br-v1',prototype:{screens:[{name:'Person names',components:['Name field'],interactions:['Save']}]}};
 let remote=shared.payload(record,register,scope.brId,'designer-id'),writes=0;
 store.location=async()=>({pageId:'123',name:'handoff.json',entry:{id:'att123',version:{number:1}}});
 store.read=async()=>remote;
 store.vault={base:'https://example.atlassian.net/wiki',requestBinary:async(url,options)=>{
  assert.match(url,/attachment\/att123\/data$/);
  assert.equal(options.method,'POST');
  remote=JSON.parse(await options.body.get('file').text());writes++;
 }};
 const revoked=shared.payload(record,register,scope.brId,'designer-id','rejected');
 await assert.rejects(()=>store.write(scope,revoked,{expectedReview:{...record,revisionNumber:1}}),/different shared design/);
 assert.equal(writes,0);
 assert.equal((await store.write(scope,revoked,{expectedReview:record})).status,'rejected');
 assert.equal(writes,1);
});

test('live Jira BR cannot inherit an archived BA Jira design association',()=>{
 const {linkedJiraKeys}=require('../src/developer-design-handoff');
 const register={brs:[{id:'BR-012',livePublishedSnapshot:true,jiraKey:'TC-111',jiraIssues:[{key:'TC-112'}]}],synced:{'BR-012':{key:'TC-712'},'BR-012/F-1':{key:'TC-713'},'BR-013':{key:'TC-111'}}};
 assert.deepEqual([...linkedJiraKeys(register,'BR-012')],['TC-712','TC-713']);
});
