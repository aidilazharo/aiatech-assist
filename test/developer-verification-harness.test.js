'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {assertTestIntegrity,assertProof}=require('../src/developer-verification-harness');
const valid={passed:true,exitCode:0,command:'npm test',signal:null,failureCode:'',logs:'Tests 3 passed'};
test('requires trusted command and actual zero exit',()=>{
 assert.equal(assertProof([valid],'green'),true);
 for(const row of [{...valid,exitCode:undefined},{...valid,exitCode:1},{...valid,signal:'SIGTERM'},{...valid,command:''},{...valid,logs:'No tests found'}])assert.throws(()=>assertProof([row],'green'));
 assert.throws(()=>assertProof([],'regression'),/Missing/);
});
test('rejects obvious test evasion and allows behavioral test',()=>{
 for(const content of ['test.skip("x",()=>{})','test.only("x",()=>{})','expect(true).toBe(true)','assert.ok(true)','process.exit(0)'])assert.throws(()=>assertTestIntegrity([{path:'app.test.js',content}]),/integrity/);
 assert.doesNotThrow(()=>assertTestIntegrity([{path:'app.test.js',content:'test("creates record",()=>{expect(createRecord("A").name).toBe("A")})'}]));
});
test('build proof cannot be fabricated',()=>{
 assert.throws(()=>assertProof([{...valid,exitCode:null}],'build'));
 assert.equal(assertProof([{...valid,command:'npm run build'}],'build'),true);
});

test('rejects bracket notation and explicit zero-test count',()=>{
 assert.throws(()=>assertTestIntegrity([{path:'app.test.js',content:'test["skip"]("x",()=>{})'}]),/integrity/);
 assert.throws(()=>assertProof([{...valid,logs:'0 tests\n'}],'green'),/zero tests/);
});
test('invalid cached RED candidate is discarded and repaired without writes',async()=>{
 const {validatedRed}=require('../src/developer-verification-harness');
 const events=[],feedback=[];
 const result=await validatedRed({cached:'bad-cache',validate:async raw=>{if(raw!=='good')throw Error('Generated test integrity failed');return {files:['good']};},generate:async message=>{feedback.push(message);return feedback.length===1?'bad':'good';},onReject:async e=>events.push(e)});
 assert.deepEqual(result,{files:['good']});assert.equal(events.length,2);assert.equal(events[0].fromCache,true);assert.match(feedback[0],/integrity/);
});
test('repair is bounded and provider failure is not retried',async()=>{
 const {validatedRed}=require('../src/developer-verification-harness');
 let calls=0;
 await assert.rejects(validatedRed({generate:async()=>{calls++;return 'bad';},validate:async()=>{throw Error('Invalid manifest');}}),/3 repair attempts/);
 assert.equal(calls,3);calls=0;
 await assert.rejects(validatedRed({generate:async()=>{calls++;throw Error('Provider denied');},validate:async()=>{}}),/Provider denied/);
 assert.equal(calls,1);
});
