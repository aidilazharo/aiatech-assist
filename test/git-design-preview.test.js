'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {read}=require('../src/git-design-preview');
const scope={brId:'BR-026',key:'TC-26',issueId:'123'},sha='a'.repeat(40),hash='b'.repeat(64);
const value={schema:1,...scope,status:'approved',sourceBRHash:hash,revisionNumber:1,reviewedAt:'2026-12-12',prototype:{screens:[{name:'Products',purpose:'Create products',components:['Name'],interactions:['Save']}]},flow:{nodes:[],edges:[]},handoff:{screenNames:['Products']}};
test('preview loads BR commit before development without writes or AI',async()=>{
 const calls=[];const manager={read:async branch=>{calls.push(branch);return sha;},readDesign:async(id,commit)=>({revision:commit,value})};
 const result=await read({manager,scope,hash});assert.deepEqual(calls,['BR-026']);assert.equal(result.record.gitSha,sha);assert.equal(result.record.branchReadOnly,true);assert.equal(result.previews.mockup.previews.length,1);
});
test('missing branch falls back to development and stale handoff fails closed',async()=>{
 const manager={read:async branch=>branch==='development'?sha:'',readDesign:async()=>({revision:sha,value})};
 assert.equal((await read({manager,scope,hash})).record.gitBranch,'development');
 await assert.rejects(read({manager,scope,hash:'other'}),/does not match/);
});
test('missing saved designs return null',async()=>assert.equal(await read({manager:{read:async()=>'',readDesign:async()=>{throw Error('unexpected');}},scope,hash}),null));
