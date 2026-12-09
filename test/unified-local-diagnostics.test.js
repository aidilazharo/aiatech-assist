'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const diag=require('../src/unified-local-diagnostics');
const sample={projectId:'demo',brId:'BR-026',runId:'run-1',phase:'baseline',status:'needs-attention',evidence:[{phase:'PLAN',target:'ReactTS_Frontend',operation:'test',passed:false,exitCode:1,durationMs:136000,timeoutMs:900000,failureCode:'TEST_FAILED',failureDetails:'AssertionError: expected 201 received 400',logs:'FAIL src/App.test.tsx\nAuthorization: Bearer fake-token\npassword="secret with spaces"\nCookie: session=private-session\n'}]};
test('local export contains exact failed test details and excludes secrets and foreign data',async()=>{
 const report=await diag.createReport({base:'/fixture',projectId:'demo',project:{techStackId:'custom'},live:{...sample,projectId:'foreign'},server:{owned:false,logs:'FOREIGN SERVER'},ledger:'EVENT LEDGER',readRecords:async()=>({items:[sample,{...sample,projectId:'foreign',lastError:'FOREIGN RECORD'}],note:'fixture records'}),readBA:async()=>[{details:'BA failure'}],readStack:async()=>({content:'STACK ACTIVITY'}),readArchitect:()=>({content:'ARCHITECT ERROR'})});
 for(const text of ['ReactTS_Frontend','exitCode: 1','durationMs: 136000','AssertionError: expected 201 received 400','FAIL src/App.test.tsx','BA failure','STACK ACTIVITY','ARCHITECT ERROR','EVENT LEDGER'])assert.ok(report.includes(text),text);
 for(const text of ['fake-token','secret with spaces','private-session','FOREIGN SERVER','FOREIGN RECORD'])assert.ok(!report.includes(text),text);
});
test('historical and latest duplicate records are scoped and deduplicated',async()=>{
 const base=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-unified-'));
 try{
  const dir=path.join(base,'developer-tdd-evidence','demo'),runs=path.join(dir,'runs');await fs.mkdir(runs,{recursive:true});
  await fs.writeFile(path.join(dir,'BR-026.json'),JSON.stringify(sample));
  await fs.writeFile(path.join(runs,'BR-026-run-1.json'),JSON.stringify(sample));
  await fs.writeFile(path.join(runs,'BR-026-run-2.json'),JSON.stringify({...sample,projectId:'foreign'}));
  await fs.writeFile(path.join(runs,'BR-026-run-3.json'),JSON.stringify({...sample,runId:'run-3'}));
  const found=await diag.records(base,'demo');
  assert.equal(found.items.length,2);assert.ok(found.items.every(row=>row.projectId==='demo'));
 }finally{await fs.rm(base,{recursive:true,force:true});}
});
test('public issue export never uses local detailed report',async()=>{
 const host=await fs.readFile(path.join(__dirname,'../src/lib/runtime/extension-runtime.js'),'utf8');
 const start=host.indexOf('async function sendStartupDiagnostics()'),end=host.indexOf('async function publishStartupConnectionDiagnostics()',start);
 assert.match(host.slice(start,end),/startupDiagnostics\.report/);
 assert.doesNotMatch(host.slice(start,end),/unified-local-diagnostics/);
});
test('redaction happens before truncation and baseline failure is retained',()=>{
 const result=diag.clean('password="secret with spaces"\n'+ 'a'.repeat(20000)+'\nCookie: session=private-session',100);
 assert.ok(!result.includes('private-session'));assert.ok(!result.includes('secret with spaces'));
 const rows=[sample.evidence[0],...Array.from({length:30},()=>({passed:true,target:'other'}))];
 assert.match(diag.evidence({evidence:rows}),/AssertionError: expected 201 received 400/);
});
