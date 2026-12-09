'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const diag=require('../src/unified-local-diagnostics');
const now=new Date().toISOString();
const sample={updatedAt:now,projectId:'demo',brId:'BR-026',runId:'run-1',phase:'baseline',status:'needs-attention',evidence:[{at:now,phase:'PLAN',target:'ReactTS_Frontend',operation:'test',passed:false,exitCode:1,durationMs:136000,timeoutMs:900000,failureCode:'TEST_FAILED',failureDetails:'AssertionError: expected 201 received 400',logs:'FAIL src/App.test.tsx\nAuthorization: Bearer fake-token\npassword="secret with spaces"\nCookie: session=private-session\n'}]};
test('local export contains exact failed test details and excludes secrets and foreign data',async()=>{
 const report=await diag.createReport({base:'/fixture',projectId:'demo',project:{techStackId:'custom'},live:{...sample,projectId:'foreign'},server:{owned:false,logs:'FOREIGN SERVER'},ledger:'EVENT LEDGER',readRecords:async()=>({items:[sample,{...sample,projectId:'foreign',lastError:'FOREIGN RECORD'}],note:'fixture records'}),readBA:async()=>[{at:now,details:'BA failure'}],readStack:async()=>({content:now+' | STACK ACTIVITY'}),readArchitect:()=>({content:'ARCHITECT ERROR'})});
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

test('current day excludes old test, repair, BA and stack events while leaving evidence unchanged',async()=>{
 const policy=require('../src/diagnostic-local-day'),day=policy.localDay(new Date(2026,11,9,12));
 const today=new Date(day.start+60000).toISOString(),old=new Date(day.start-1).toISOString();
 const row={...sample,updatedAt:today,evidence:[{...sample.evidence[0],at:today},{at:old,logs:'OLD TEST'}],repairHistory:[{at:old,message:'OLD REPAIR'},{at:today,message:'TODAY REPAIR'}]};
 const report=await diag.createReport({projectId:'demo',day,readRecords:async()=>({items:[row],note:'fixture'}),readBA:async()=>[{at:old,details:'OLD BA'},{at:today,details:'TODAY BA'}],readStack:async()=>({content:old+' | OLD STACK\n'+today+' | TODAY STACK'}),readArchitect:(_id,filter)=>({content:[old,today].filter(filter).join('\n')})});
 for(const x of ['OLD TEST','OLD REPAIR','OLD BA','OLD STACK'])assert.ok(!report.includes(x),x);
 for(const x of ['TODAY REPAIR','TODAY BA','TODAY STACK','ReactTS_Frontend'])assert.ok(report.includes(x),x);
 assert.equal(row.evidence.length,2);
 assert.equal(policy.includes(day,new Date(day.end).toISOString()),false);
});