'use strict';
// Use the project's own test script and configuration. Never widen test
// selection or trust a console tail as evidence of execution.
const path=require('node:path');
function supported(command){
 return /^vitest\s+run(?:\s+--project\s+[A-Za-z0-9_-]+)?$/.test(String(command||'').trim());
}
function focusArgs(file,report){
 if(typeof file!=='string'||! /^(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+\.(?:test|spec)\.[cm]?[jt]sx?$/.test(file)||file.split('/').some(x=>x==='.'||x==='..'||x.startsWith('-')))throw Error('Unsafe focused test path.');
 return ['--',file,'--reporter=json','--outputFile='+report,'--maxWorkers=1'];
}
function inspectReport(raw,cwd,file,result,platform=process.platform){
 const fail=(reason,extra={})=>({verified:false,reason,...extra});
 if(result.failureCode&&result.failureCode!=='TEST_FAILED')return fail('Runner infrastructure: '+result.failureCode);
 let report;try{report=JSON.parse(raw);}catch{return fail('Missing or invalid JSON execution report');}
 if(!Array.isArray(report?.testResults))return fail('Missing testResults array');
 const p=platform==='win32'?path.win32:path.posix;
 const normalize=value=>{const resolved=p.resolve(cwd,String(value||''));return platform==='win32'?resolved.toLowerCase():resolved;};
 const expected=normalize(file);
 const matches=report.testResults.filter(row=>typeof row?.name==='string'&&normalize(row.name)===expected);
 if(matches.length!==1||report.testResults.length!==1)return fail(matches.length?'Ambiguous targeted execution report':'Generated file not present in runner report');
 const suite=matches[0], assertions=suite.assertionResults;
 if(!Array.isArray(assertions)||!assertions.length)return fail('Discovered file did not execute behavioral tests');
 const passed=assertions.filter(x=>x.status==='passed').length,failed=assertions.filter(x=>x.status==='failed').length;
 const other=assertions.length-passed-failed;
 const counts={passed,failed,skippedOrUnknown:other};
 if(other||!(passed+failed))return fail('Skipped, pending or unknown test outcomes',counts);
 const failures=assertions.filter(x=>x.status==='failed');
 const messages=failures.map(x=>Array.isArray(x.failureMessages)?x.failureMessages.join('\n'):'');
 const details=messages.join('\n').slice(0,3500);
 if(failed){
  if(result.passed||result.exitCode!==1||suite.status!=='failed'||report.success!==false)return fail('Inconsistent failed runner report',counts);
  if(messages.some(m=>!/(?:AssertionError|TestingLibraryElementError|Unable to find (?:an? )?(?:element|role)|expected [^\r\n]{1,200} (?:to |not to ))/i.test(m)))return fail('Test failed without a verified behavioral assertion',{...counts,details});
 }else if(!result.passed||result.exitCode!==0||suite.status!=='passed'||report.success!==true)return fail('Inconsistent passing runner report',counts);
 return {verified:true,reason:failed?'Executed behavioral assertion failed':'Executed behavioral tests passed',...counts,details};
}
module.exports={supported,focusArgs,inspectReport};
