'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const api=require('../src/ba-new-requirement');
test('unchecked document and Jira markers are excluded from host AI payload',()=>{
 for(const sourceType of ['documents','jira']){
  const rows=[{id:'one',sourceType,status:'ready',text:'selected evidence'},{id:'two',sourceType,status:'ready',text:'UNCHECKED_MARKER'}];
  const req=api.grillingRequest(sourceType,rows,['one']);
  assert.ok(req.prompt.includes('selected evidence'));assert.ok(!req.prompt.includes('UNCHECKED_MARKER'));
  assert.throws(()=>api.grillingRequest(sourceType,rows,[]));
  assert.throws(()=>api.grillingRequest(sourceType,rows,['missing']));
 }
});
test('validates Jira site, key and Epic type',()=>{
 assert.equal(api.epicKey('https://example.atlassian.net/browse/BR-12','https://example.atlassian.net'),'BR-12');
 assert.throws(()=>api.epicKey('https://other.atlassian.net/browse/BR-12','https://example.atlassian.net'));
 assert.throws(()=>api.confirmEpic({key:'BR-12',fields:{issuetype:{name:'Task'}}},'BR-12'));
});
function plan(){return api.createEvidencePlan({sourceType:'documents',version:'1',snapshot:{name:'requirement.md',bytes:Buffer.from('draft')},reviewedIds:['one','two'],evidenceIds:['one'],documents:[{id:'one',status:'ready',name:'source.docx',bytes:Buffer.from('evidence')},{id:'two',status:'ready',name:'other.docx',bytes:Buffer.from('excluded')}],epic:{key:'BR-12',summary:'Test'},canAttach:true});}
test('confirmation and permission checked; partial failure retries failed evidence only',async()=>{
 const p=plan(),calls=[];let journal;
 const options={plan:p,confirmedId:p.confirmationId,validateDestination:async()=>({key:'BR-12',canAttach:true}),persist:async s=>{journal=s;},upload:async(key,name)=>{calls.push(name);if(name==='source.docx'&&calls.length===2)throw Object.assign(Error('known rejection'),{definitelyNotUploaded:true});return {id:String(calls.length)};}};
 assert.deepEqual(p.manifest.map(f=>f.name),['requirement.md','source.docx']);
 await assert.rejects(api.publishEvidence({...options,confirmedId:''}));
 await assert.rejects(api.publishEvidence({...options,validateDestination:async()=>({key:'BR-12',canAttach:false})}));
 assert.deepEqual(calls,[]);
 assert.equal((await api.publishEvidence(options)).complete,false);
 assert.equal((await api.publishEvidence({...options,journal})).complete,true);
 assert.deepEqual(calls,['requirement.md','source.docx','source.docx']);
});
test('ambiguous network failure is not blindly retried',async()=>{
 const p=plan();let journal,count=0;
 const options={plan:p,confirmedId:p.confirmationId,validateDestination:async()=>({key:'BR-12',canAttach:true}),persist:async s=>{journal=s;},upload:async()=>{count++;throw Error('timeout');}};
 await api.publishEvidence(options);await api.publishEvidence({...options,journal});assert.equal(count,2);
});
