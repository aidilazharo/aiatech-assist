'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {supported,focusArgs,inspectReport}=require('../src/developer-focused-test');
const file='src/features/products/br-026-ac-01-product-details.test.tsx',cwd='C:\\repo\\ReactTS_Frontend';
const report=(status='passed',name=cwd+'\\'+file.replace(/\//g,'\\'),assertions=[{status,failureMessages:status==='failed'?['AssertionError: expected 1 to be 2']:[]}])=>JSON.stringify({success:status==='passed',testResults:[{name,status,assertionResults:assertions}]});
const pass={passed:true,exitCode:0},fail={passed:false,exitCode:1,failureCode:'TEST_FAILED'};
test('uses only a known Vitest script and exact path without changing config',()=>{
 assert.ok(supported('vitest run'));assert.ok(supported('vitest run --project unit'));
 assert.equal(supported('vitest run && npm run other'),false);
 assert.equal(supported('vitest run --exclude src'),false);
 assert.deepEqual(focusArgs(file,'C:\\temp\\result.json'),['--',file,'--reporter=json','--outputFile=C:\\temp\\result.json','--maxWorkers=1']);
 for(const invalid of ['../x.test.ts','--reporter.test.ts','src/*.test.ts','C:/x.test.ts'])assert.throws(()=>focusArgs(invalid,'report.json'));
});
test('real report matches Windows absolute paths and detects passing and failing assertions',()=>{
 assert.equal(inspectReport(report(),cwd,file,pass,'win32').verified,true);
 const red=inspectReport(report('failed'),cwd,file,fail,'win32');assert.equal(red.verified,true);assert.equal(red.failed,1);
});
test('missing, empty, skipped, wrong path, crash, or inconsistent outcomes never prove execution',()=>{
 for(const raw of ['',report('passed','C:\\other\\'+file),report('passed',undefined,[]),report('passed',undefined,[{status:'skipped'}]),report('failed',undefined,[{status:'failed',failureMessages:['TypeError: crash']}])])assert.equal(inspectReport(raw,cwd,file,pass,'win32').verified,false);
 assert.equal(inspectReport(report(),cwd,file,{passed:false,failureCode:'TEST_TIMEOUT'},'win32').verified,false);
 assert.equal(inspectReport(report('failed'),cwd,file,pass,'win32').verified,false);
 const extra=JSON.parse(report());extra.testResults.push(extra.testResults[0]);assert.equal(inspectReport(JSON.stringify(extra),cwd,file,pass,'win32').verified,false);
});
