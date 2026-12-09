'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
test('baseline failure reports execution details without permitting RED',()=>{
 const source=read('src/developer-tdd.js'),start=source.indexOf('function verifyBaseline('),end=source.indexOf('function redTestsUnexpectedlyPassed(',start);
 assert.ok(start>=0&&end>start);
 const verify=vm.runInNewContext(source.slice(start,end)+'\nverifyBaseline');
 assert.throws(()=>verify([{target:'ReactTS_Frontend',passed:false,failureCode:'TEST_FAILED',exitCode:1,durationMs:135517}]),error=>error.code==='ATGV_BASELINE_FAILED'&&/exit 1.*136s.*Troubleshooting Log/.test(error.message));
 assert.equal(verify([{target:'ReactTS_Frontend',passed:true}]),true);
});
test('recovery lookup is bounded and setup failures are not criterion retries',()=>{
 const ui=read('media/start.js'),source=read('src/lib/runtime/extension-runtime.js');
 assert.match(ui,/Recovery lookup exceeded 60 seconds\.[\s\S]{0,420}\},60000\)/);
 assert.match(ui,/if\(info\?\.baselineBlocked\)/);
 const start=source.indexOf("case 'developerBrRecoveryInfo'"),end=source.indexOf("case 'developerBrPreviewDraft'",start),body=source.slice(start,end);
 assert.match(body,/activeProject\?\.id!==projectId\)break/);
 assert.match(body,/baselineBlocked=.*record\?\.preflightCheckpoint===true&&record\.setupComplete!==true&&!failed/);
 assert.match(body,/available:!!failed&&validRevision&&!!record\?\.checkpoint/);
});
