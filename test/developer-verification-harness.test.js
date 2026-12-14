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
