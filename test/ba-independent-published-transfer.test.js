'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {accept,transferNow}=require('../src/ba-independent-published-transfer');
function fixture(direct=false){
 const roots=[1,2].map(i=>({path:'root'+i,key:'DEMO-'+i,parent:null,marker:'atgv-test'+i,issueTypeId:'100',status:'confirmed'}));
 const row={pageId:'1',revision:1,state:{ownerId:'a',transfer:{from:'a',to:'b'},publicationJournal:{projectId:'101',projectKey:'DEMO',fingerprint:'test',items:roots,assignments:roots.map(r=>({root:r.path}))}}};
 if(direct)row.state.transfer=null;
 let current=structuredClone(row),owners=new Map(roots.map(r=>[r.key,'a'])),writes=[];
 const store={read:async()=>structuredClone(current),save:async(_id,revision,action,payload)=>{
  assert.equal(revision,current.revision);
  if(action==='begin-transfer-acceptance')current.state.transfer.acceptedAt='now';
  if(action==='begin-direct-transfer')current.state.transfer={from:'a',to:payload.to,direct:true,acceptedAt:'now'};
  if(action==='finish-direct-transfer'){assert.equal(payload.reportersVerified,true);current.state.ownerId=payload.to;current.state.transfer=null;}
  if(action==='accept'){assert.equal(payload.reportersVerified,true);current.state.ownerId='b';current.state.transfer=null;}
  current.revision++;return structuredClone(current);
 }};
 let fail=false;
 const request=async(url,options)=>{
  if(url.includes('mypermissions'))return {permissions:{BROWSE_PROJECTS:{havePermission:true},MODIFY_REPORTER:{havePermission:true}}};
  const key=/issue\/(DEMO-\d+)/.exec(url)[1],root=roots.find(r=>r.key===key);
  if(options.method==='PUT'){writes.push(key);if(fail&&key==='DEMO-2')throw Error('network failure');owners.set(key,options.data.fields.reporter.accountId);return {};}
  return {key,fields:{project:{id:'101',key:'DEMO'},issuetype:{id:'100'},labels:[root.marker],reporter:{accountId:owners.get(key)}}};
 };
 return {options:()=>({row:structuredClone(current),store,actor:direct?'a':'b',target:direct?'b':undefined,eligible:true,projectId:'101',projectKey:'DEMO',site:'https://example.test',auth:{},request,guard:async()=>{},verify:()=>{}}),owners,writes,fail:()=>fail=true,recover:()=>fail=false};
}
test('transfers every verified root, preserving original publication evidence',async()=>{
 const f=fixture(),before=f.options().row.state.publicationJournal;
 const result=await accept(f.options());assert.equal(result.state.ownerId,'b');
 assert.deepEqual(result.state.publicationJournal,before);assert.deepEqual(f.writes,['DEMO-1','DEMO-2']);
});
test('interrupted acceptance resumes already-transferred roots without recreating issues',async()=>{
 const f=fixture();f.fail();await assert.rejects(accept(f.options()),/network failure/);
 assert.equal(f.options().row.state.transfer.acceptedAt,'now');assert.equal(f.options().row.state.ownerId,'a');
 f.recover();assert.equal((await accept(f.options())).state.ownerId,'b');assert.deepEqual(f.writes,['DEMO-1','DEMO-2','DEMO-2']);
});
test('third-party Jira owner blocks the entire transfer before any writes',async()=>{
 const f=fixture();f.owners.set('DEMO-2','other');
 await assert.rejects(accept(f.options()),/owner changed/);assert.deepEqual(f.writes,[]);
});

test('current owner transfers immediately with no recipient acceptance',async()=>{
 const f=fixture(true),before=f.options().row.state.publicationJournal;
 const result=await transferNow(f.options());
 assert.equal(result.state.ownerId,'b');assert.equal(result.state.transfer,null);
 assert.deepEqual(f.writes,['DEMO-1','DEMO-2']);assert.deepEqual(result.state.publicationJournal,before);
});
test('direct transfer resumes from partial Jira updates without recipient action',async()=>{
 const f=fixture(true);f.fail();await assert.rejects(transferNow(f.options()),/network failure/);
 assert.equal(f.options().row.state.transfer.direct,true);assert.equal(f.options().row.state.ownerId,'a');
 f.recover();assert.equal((await transferNow(f.options())).state.ownerId,'b');
 assert.deepEqual(f.writes,['DEMO-1','DEMO-2','DEMO-2']);
});
test('direct transfer rejects an unrelated actor before writing',async()=>{
 const f=fixture(true);await assert.rejects(transferNow({...f.options(),actor:'other'}),/verified published BR transfer/);assert.deepEqual(f.writes,[]);
});
