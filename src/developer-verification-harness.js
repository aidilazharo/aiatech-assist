'use strict';
// Verification is based on trusted runner records, not model claims.
// Static rules reject obvious test evasion; they are not a semantic coverage audit.
function testIssues(files){
 const issues=[];
 for(const f of files){
  const src=String(f.content||''),name=String(f.path||'');
  if(/\b(?:it|test|describe|suite)\s*(?:\.\s*(?:skip|only|todo|fails|concurrent\s*\.\s*only)|\[\s*['"](?:skip|only|todo|fails)['"]\s*\])\b|\b(?:xit|xdescribe|xtest|fit|fdescribe)\s*\(|\b(?:pytest\.mark\.(?:skip|skipif|xfail)|@Disabled\b|@Ignore\b|Assert\.Inconclusive\s*\()/i.test(src))issues.push(name+': disabled, exclusive or expected-failure test');
  if(/\bexpect\s*\(\s*(?:true|false|null|undefined|\d+|['"][^'"\r\n]*['"])\s*\)\s*\.\s*(?:toBe|toEqual|toStrictEqual|toBeTruthy|toBeFalsy|toBeDefined)\s*\(/.test(src)||/\bassert(?:\.(?:ok|isTrue))?\s*\(\s*true\s*[,)]/.test(src)||/\bassert\s+True\b/.test(src))issues.push(name+': constant assertion does not exercise application behavior');
  if(/\b(?:process\.exit\s*\(\s*0\s*\)|jest\.setTimeout\s*\(\s*0\s*\))/.test(src))issues.push(name+': test execution bypass or unbounded test timeout');
  if(/\b(?:vi|jest)\.spyOn\s*\(\s*(?:globalThis|global|window)\s*,\s*['"]fetch['"]/.test(src)&&require('./developer-tdd-harness-guard').hasDirectFetchSelfDelegation(src))issues.push(name+': recursive fetch mock');
 }
 return issues;
}
function assertTestIntegrity(files){
 const issues=testIssues(files);
 if(issues.length)throw Error('Generated test integrity check failed: '+issues.join('; ').slice(0,1800));
}
function assertProof(rows,phase){
 if(!Array.isArray(rows)||!rows.length)throw Error('Missing '+phase+' runner evidence. No completion receipt may be created.');
 for(const row of rows){
  const target=String(row?.target||row?.relative||'application');
  if(row?.passed!==true||row.exitCode!==0||row.signal||row.failureCode)throw Error(phase+' proof failed for '+target+': requires a real successful exit code 0 with no termination signal or runner error.');
  if(typeof row.command!=='string'||!row.command.trim())throw Error(phase+' proof lacks an executed command for '+target+'.');
  if(phase!=='build'&&row.focusedExecution&&row.focusedExecution.verified!==true)throw Error(phase+' proof lacks verified focused test execution for '+target+'.');
  if(phase!=='build'&&/(?:^|\n)\s*(?:No test files found|No tests found|0 tests(?:\s|$)|Tests:\s+0 total)\b/i.test(String(row.logs||'')))throw Error(phase+' runner reported zero tests for '+target+'.');
 }
 return true;
}
module.exports={testIssues,assertTestIntegrity,assertProof};
