'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const runner=require('../src/developer-test-runner');
const tdd=require('../src/developer-tdd');

test('project test budgets are phase-specific and bounded',()=>{
 const env={};
 assert.equal(runner.timeoutFor('test','plan',env),900000);
 assert.equal(runner.timeoutFor('test','red',env),600000);
 assert.equal(runner.timeoutFor('test','regression',env),1800000);
 assert.equal(runner.timeoutFor('build','red',env),900000);
 assert.equal(runner.timeoutFor('test','plan',{ATGV_PLAN_TIMEOUT_MINUTES:'25'}),1500000);
 assert.equal(runner.timeoutFor('test','plan',{ATGV_PLAN_TIMEOUT_MINUTES:'0'}),900000);
 assert.equal(runner.timeoutFor('test','plan',{ATGV_PLAN_TIMEOUT_MINUTES:'999'}),900000);
});

test('runner forwards the extended timeout and preserves real exit evidence',async()=>{
 let now=100;
 const result=await runner.runCommand('test-bin',[],{phase:'plan',env:{},clock:()=>now,runner:async(_bin,_args,options)=>{
  assert.equal(options.timeout,900000);
  assert.equal(options.shell,false);
  now+=123700;
  return {stdout:'all tests passed',stderr:''};
 }});
 assert.equal(result.passed,true);
 assert.equal(result.durationMs,123700);
 assert.equal(result.exitCode,0);
 const failed=await runner.runCommand('test-bin',[],{env:{},runner:async()=>{throw Object.assign(Error('failed assertion'),{code:23,stdout:'assertion output',stderr:'test failure'});}});
 assert.equal(failed.passed,false);
 assert.equal(failed.exitCode,23);
 assert.equal(failed.failureCode,'TEST_FAILED');
 assert.equal(failed.stdout,'assertion output');
});

test('timed-out runner cannot pass baseline or qualify as expected RED',async()=>{
 let now=0;
 const result=await runner.runCommand('test-bin',[],{phase:'red',env:{},clock:()=>now,runner:async()=>{now=600000;throw Object.assign(Error('Command failed'),{killed:true,signal:'SIGTERM',code:null,stdout:'partial output'});}});
 assert.equal(result.failureCode,'TEST_TIMEOUT');
 assert.equal(result.timeoutMs,600000);
 assert.equal(result.durationMs,600000);
 const evidence=[{...result,target:'ReactTS_Frontend'}];
 assert.throws(()=>tdd.verifyBaseline(evidence),/ReactTS_Frontend timed out after 600 seconds/);
 assert.throws(()=>tdd.verifyRed(evidence),/invalid test or environment error/);
 assert.equal(tdd.verifyBaseline([{passed:true,target:'ReactTS_Frontend'}]),true);
 assert.equal(tdd.verifyRed([{passed:false,target:'ReactTS_Frontend',failureCode:'TEST_FAILED',logs:'AssertionError: expected true'}])[0].redVerified,true);
 assert.equal(runner.classifyFailure({code:'ERR_CHILD_PROCESS_STDIO_MAXBUFFER',killed:true,signal:'SIGTERM'},600000,600000),'PROCESS_OUTPUT_LIMIT');
 assert.equal(runner.classifyFailure({code:'ENOENT'},1,600000),'PROCESS_START_FAILED');
 assert.equal(runner.classifyFailure({signal:'SIGTERM'},1,600000),'PROCESS_TERMINATED');
});

test('only resource failures can trigger a single lower-worker retry',async()=>{
 let count=0;
 const opts={env:{},runner:async(_bin,args)=>{
  count++;
  if(count===1)throw Object.assign(Error('resource limit'),{code:1,stderr:'JavaScript heap out of memory'});
  assert.deepEqual(args,['run','test','--','--maxWorkers=2']);
  return {stdout:'all passed',stderr:''};
 }};
 const result=await runner.runWithRetry('npm',['run','test'],opts,['run','test','--','--maxWorkers=2']);
 assert.equal(count,2);assert.equal(result.passed,true);assert.equal(result.attemptCount,2);
 assert.equal(result.priorFailureCode,'TEST_FAILED');
 assert.equal(runner.canRetry({passed:false,failureCode:'TEST_FAILED',stderr:'AssertionError: expected true'}),false);
 assert.equal(runner.canRetry({passed:false,failureCode:'PROCESS_CANCELLED'}),false);
});
test('cancellation stops an owned real subprocess and never qualifies as RED',async()=>{
 let cancel=false;
 const timer=setTimeout(()=>{cancel=true;},200);
 try{
  const result=await runner.runCommand(process.execPath,['-e','setInterval(()=>{},1000)'],{env:process.env,checkStopped:()=>{if(cancel)throw Error('stop');}});
  assert.equal(result.passed,false);assert.equal(result.failureCode,'PROCESS_CANCELLED');
  assert.throws(()=>tdd.verifyRed([{...result,target:'app'}]),/invalid test or environment error/);
 }finally{clearTimeout(timer);}
});

test('baseline retries only a single explicit Vitest test timeout, never ordinary failures or RED',async()=>{
 const stderr='⎯ Failed Tests 1 ⎯\n FAIL src/features/approvals/rules/rules.test.tsx > Rule editor > builds a first rule set\nError: Test timed out in 15000ms.';
 const failure={passed:false,failureCode:'TEST_FAILED',stderr};
 assert.equal(runner.canRetry(failure,{phase:'plan'}),true);
 assert.equal(runner.canRetry(failure,{phase:'red'}),false);
 assert.equal(runner.canRetry({...failure,stderr:stderr+'\nAssertionError: expected true'},{phase:'plan'}),false);
 assert.equal(runner.canRetry({...failure,stderr:stderr+'\n FAIL src/other.test.ts > another case'},{phase:'plan'}),false);
 let count=0;
 const result=await runner.runWithRetry('npm',['run','test','--','--maxWorkers=2'],{phase:'plan',env:{},runner:async(_bin,args)=>{
  if(++count===1)throw Object.assign(Error('test timed out'),{code:1,stderr});
  assert.deepEqual(args,['run','test','--','--maxWorkers=1']);return {stdout:'all passed',stderr:''};
 }},['run','test','--','--maxWorkers=1']);
 assert.equal(result.passed,true);assert.equal(result.attemptCount,2);assert.match(result.priorOutput,/Test timed out/);
});

test('large ReactTS baseline has a bounded 30 minute budget with explicit environment overrides',()=>{
 assert.equal(runner.timeoutFor('test','plan',{}, {largeFrontend:true}),1800000);
 assert.equal(runner.timeoutFor('test','baseline',{ATGV_BASELINE_TIMEOUT_MINUTES:'20'}, {largeFrontend:true}),1200000);
 assert.equal(runner.timeoutFor('test','red',{}, {largeFrontend:true}),600000);
 assert.equal(runner.timeoutFor('test','plan',{}, {largeFrontend:false}),900000);
});
test('runner activity reports completed test files without exposing raw output',async()=>{
 let now=0;
 const result=await runner.runCommand('test-bin',[],{env:{},phase:'plan',clock:()=>now,runner:async(_bin,_args,opts)=>{
  opts.onOutput({bytes:20,text:' ✓ src/foo.test.tsx (2 tests)\n'});
  now=5000;
  opts.onOutput({bytes:30,text:' ✓ src/bar.test.ts (3 tests)\n'});
  now=9000;throw Object.assign(Error('timeout'),{code:'ETIMEDOUT'});
 }});
 assert.equal(result.passed,false);assert.equal(result.runnerActivity.reportedFiles,2);assert.equal(result.runnerActivity.lastReportedFile,'src/bar.test.ts');assert.equal(result.runnerActivity.lastOutputAgeMs,4000);
});
