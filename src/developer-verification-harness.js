'use strict';
// Verification is based on trusted runner records, not model claims.
// Static rules reject obvious test evasion; they are not a semantic coverage audit.
function testIssues(files){
 const issues=[];
 for(const f of files){
  const src=String(f.content||''),name=String(f.path||'');
  if(/\b(?:it|test|describe|suite)\s*(?:\.\s*(?:skip|only|todo|fails|concurrent\s*\.\s*only)|\[\s*['"](?:skip|only|todo|fails)['"]\s*\])(?=\s*(?:\(|\.|$))|\b(?:xit|xdescribe|xtest|fit|fdescribe)\s*\(|\b(?:pytest\.mark\.(?:skip|skipif|xfail)|@Disabled\b|@Ignore\b|Assert\.Inconclusive\s*\()/i.test(src))issues.push(name+': disabled, exclusive or expected-failure test');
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
  if(phase!=='build'&&/(?:^|\n)\s*(?:No test files found\b|No tests found\b|0 tests(?=\s|$)|Tests:\s+0 total\b)/i.test(String(row.logs||'')))throw Error(phase+' runner reported zero tests for '+target+'.');
 }
 return true;
}

// Validation retries only. Never retry a denied authorization, cancellation,
// model transport failure or filesystem write. Candidate validation happens
// before any generated test is written to the project.
async function validatedRed({cached,generate,validate,check=()=>{},onReject=async()=>{},maxAttempts=3}){
 if(!Number.isInteger(maxAttempts)||maxAttempts<1||maxAttempts>3)throw Error('Invalid RED repair attempt limit.');
 let feedback='';
 let attempts=0;
 const attempt=async(raw,fromCache)=>{
  check();
  try{return {manifest:await validate(raw),fromCache};}
  catch(error){
   check();
   // Do not echo arbitrary model text or credentials in prompts/logs. Only
   // known validation categories are fed back, never full generated source.
   const message=String(error?.message||'');
   const category=/integrity/i.test(message)?'Test integrity: remove skipped, exclusive, expected-failure or trivial assertions and execution bypasses.':
    /discovery/i.test(message)?'Use new test file paths recognized by the approved runner.':
    /immutable|existing test/i.test(message)?'Do not replace an existing test. Generate unique new test paths.':
    /credential|protected|unsafe|path/i.test(message)?'Use safe test paths and synthetic fixtures without credentials.':
    /number|count|empty/i.test(message)?'Return a nonempty bounded set of executable test files appropriate for this stage.':
    'Return the required JSON manifest with a summary and complete executable test files.';
   feedback=category;await onReject({fromCache,attempts,category});
   return null;
  }
 };
 if(cached){const result=await attempt(cached,true);if(result)return result.manifest;}
 while(attempts<maxAttempts){check();attempts++;const raw=await generate(feedback);check();const result=await attempt(raw,false);if(result)return result.manifest;}
 throw Error('RED test generation rejected after '+attempts+' repair attempts. '+feedback+' No rejected tests were written. Retry after reviewing the harness diagnostics.');
}

module.exports={testIssues,assertTestIntegrity,assertProof,validatedRed};
