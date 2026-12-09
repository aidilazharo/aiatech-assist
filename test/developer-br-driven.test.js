'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {migration,completed,implementationPrompt,acceptancePrompt}=require('../src/developer-br-driven');
test('legacy AC-01 and AC-02 checkpoint migration preserves exact historical evidence and tests',()=>{
 const record={checkpoint:{files:{a:'hash'}},criteria:[{id:'AC-01',status:'already-implemented',testFiles:['a.test.ts']},{id:'AC-02',status:'needs-attention',testFiles:['b.test.ts']}],testFiles:['a.test.ts','b.test.ts'],evidence:[{redVerified:true}],notes:[]};
 const old=JSON.stringify({checkpoint:record.checkpoint,criteria:record.criteria,testFiles:record.testFiles,evidence:record.evidence});
 assert.equal(migration(record),true);assert.equal(migration(record),false);
 assert.equal(JSON.stringify({checkpoint:record.checkpoint,criteria:record.criteria,testFiles:record.testFiles,evidence:record.evidence}),old);
 assert.equal(completed(record.criteria[0]),true);assert.equal(completed(record.criteria[1]),false);
});
test('implementation does not demand failing tests and empty changes require independent evidence',()=>{
 const p=implementationPrompt({brId:'BR-026',criterion:{id:'AC-02'},source:{previews:[]},lockedTestSources:[{relative:'b.test.ts',content:'expect(records).toHaveLength(1)'}]});
 assert.match(p,/No RED\/GREEN or test-first requirement/);
 assert.match(p,/independent acceptance tests must still execute and pass/);
 assert.match(p,/Never change, delete or weaken any test/);
 assert.match(p,/expect\(records\).toHaveLength\(1\)/);
});
test('post-implementation tests may pass immediately but cannot skip or weaken behavior',()=>{
 const p=acceptancePrompt({brId:'BR-026',criterion:{id:'AC-03'},source:{previews:[]},discovery:[]});
 assert.match(p,/AFTER inspecting the implemented application/);
 assert.match(p,/may pass immediately/);assert.match(p,/Never force failure/);assert.match(p,/at least one new test file/);
});
