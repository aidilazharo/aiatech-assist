'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const details=require('../src/jira-preview-details');
const store=require('../src/ba-independent-cycle-store');
const {QUESTIONS}=require('../src/ba-discovery');
test('automatic checks are specific and preserve explicit evidence',()=>{
 const item={kind:'Task',title:'Validate login',description:'Validate login',issueChecks:{acceptanceCriteria:'Reject invalid credentials'}};
 const result=details.generalize(item,{},undefined,true);
 assert.equal(result.acceptanceCriteria,'Reject invalid credentials');
 assert.match(result.definitionOfDone,/Validate login/);
 assert.equal(details.generalize(item).definitionOfDone,'');
});
test('mapping checkpoints survive and cannot overwrite completed sections',()=>{
 let s=store.blank('demo','actor');
 const sha='a'.repeat(64),sectionHash='b'.repeat(64);
 s=store.change(s,'actor','upload',{source:{checksum:sha,attachment:'source-'+sha+'.pdf',name:'source.pdf'}});
 const answers=Object.fromEntries(QUESTIONS.map(([key])=>[key,'Evidence']));
 const payload={sourceChecksum:sha,sectionHash,index:0,total:2,answers};
 s=store.change(s,'actor','mapping-checkpoint',payload);
 assert.equal(s.mappingCheckpoint.parts.length,1);
 assert.throws(()=>store.change(s,'actor','mapping-checkpoint',payload),/checkpoint changed/);
 s=store.change(s,'actor','mapping-checkpoint',{...payload,index:1});
 s=store.change(s,'actor','discovery',{answers});
 assert.equal(s.mappingCheckpoint,undefined);
});
