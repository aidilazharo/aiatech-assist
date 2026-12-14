'use strict';
const fs=require('node:fs/promises'),path=require('node:path');
const tdd=require('./developer-tdd'),pipeline=require('./developer-br-pipeline'),driver=require('./developer-git'),focused=require('./developer-focused-test');
const harness=require('./developer-verification-harness');
const policy=stage=>({pre:'skipped',initial:'minimal-tdd-passed',full:'full-tdd-passed'})[stage];
const summary=stage=>({pre:'No tests',initial:'Minimal TDD / smoke tests',full:'Full TDD / regression / build'})[stage];
async function prepare({stage,folder,repo,generate,check,progress,snapshots,checkpoint=null}){
 if(stage==='pre')return null;
 const update=async(phase,message)=>{check();await progress(phase,message);};
 const discovery=await tdd.discoverTestConfiguration(folder,repo,{onProgress:m=>update('red',m)});
 if(stage==='full'){const baseline=await tdd.runTests(folder,repo,update,check,'baseline');tdd.verifyBaseline(baseline);harness.assertProof(baseline,'baseline');}
 await update('red',summary(stage)+': generate executable behavioral tests before implementation.');
 const source=await pipeline.snapshotSource(folder,30);
 const key=require('./developer-stage-recovery').digest(JSON.stringify({source,discovery}));
 const cached=checkpoint?.state.red?.key===key?checkpoint.state.red.raw:null;
 if(cached)await update('red','Resuming saved RED tests; executing again to verify the current test runner.');
 const manifest=await harness.validatedRed({cached,check,generate:repairFeedback=>generate({stage,source,reference:[],worktree:folder,testPhase:'red',discovery,repairFeedback}),onReject:async({fromCache,attempts,category})=>{
  await checkpoint?.save({red:null,phase:'red-rejected'});
  await update('red',(fromCache?'Saved RED candidate rejected':'RED candidate '+attempts+'/3 rejected')+' · '+category+' Repairing without writing rejected tests.');
 },validate:async raw=>{
 const manifest=tdd.guardManifest(raw,{kind:'test'});
 if(!manifest.files.length||manifest.files.length>(stage==='initial'?3:20))throw Error('Invalid number of stage test files.');
 harness.assertTestIntegrity(manifest.files);
 if(tdd.allowedDiscoveredPaths(manifest.files,discovery).length)throw Error('Generated tests do not match approved runner discovery.');
 for(const file of manifest.files){
  if(!require('./project-predevelopment-output').allowedSource(file.path)||/(?:^|\/)(?:design|artifacts|private|secrets|credentials)(?:\/|$)/i.test(file.path))throw Error('Protected test path.');
  if(/\b(?:it|test|describe)\s*\.\s*(?:skip|only|todo)\b|\b(?:xit|xdescribe|fit|fdescribe)\s*\(/.test(file.content))throw Error('Skipped or exclusive generated tests are not permitted.');
  if(/-----BEGIN [^-]*PRIVATE KEY-----|(?:github_pat_|gh[pousr]_)[A-Za-z0-9_]{20,}/.test(file.content))throw Error('Potential credential in generated tests.');
  const target=path.join(folder,...file.path.split('/'));
  await require('./ux-ticket-designs').checkPath(folder,target);
  if(await fs.lstat(target).then(()=>true,e=>e.code==='ENOENT'?false:Promise.reject(e)))throw Error('Existing tests are immutable: '+file.path);
 }

 return manifest;
 }});
 await checkpoint?.save({red:{key,raw:JSON.stringify(manifest)},phase:'red-generated'});
 const before=await tdd.snapshotBeforeChanges(folder,manifest.files);snapshots.push(...before);
 const written=await pipeline.writeGenerated(folder,manifest.files);
 const locked=await tdd.snapshotBeforeChanges(folder,manifest.files);
 const targets=manifest.files.map(file=>{
  const target=discovery.targets.filter(x=>!x.relative||file.path.startsWith(x.relative+'/')).sort((a,b)=>b.relative.length-a.relative.length)[0];
  return {file,target,local:target?.relative?file.path.slice(target.relative.length+1):file.path};
 });
 const canFocus=targets.every(x=>x.target?.kind==='npm'&&focused.supported(x.target.command));
 const run=async phase=>{
  if(!canFocus){
   await update(phase,'Focused runner unavailable; executing approved configured test suite.');
   return tdd.runTests(folder,repo,update,check,phase);
  }
  const result=[];
  for(const x of targets){
   await update(phase,phase.toUpperCase()+': '+x.file.path);
   const row=await driver.executeLocal(folder,{relative:x.target.relative,operation:'test',phase,focusedTest:x.local,checkStopped:check,onProgress:m=>update(phase,m)});
   if(!row.focusedExecution?.verified)throw Error('No verified behavioral execution for '+x.file.path+': '+(row.focusedExecution?.reason||row.failureCode||'runner error'));
   result.push({...row,target:x.target.relative});
  }
  return result;
 };
 // Prove actual discovery for non-focused runners before trusting suite exits.
 if(!canFocus&&!await tdd.proveDiscoveredPassingTests({worktree:folder,original:repo,files:manifest.files,onUpdate:update,checkStopped:check,discovery}))throw Error('Generated stage tests were not discovered by the approved runner.');
 const red=await run('red');
 if(red.some(x=>!x.passed))tdd.verifyRed(red);
 else {harness.assertProof(red,'existing regression coverage');await update('red','Existing implementation already satisfies the discovered tests; retain as regression coverage (no fabricated RED failure).');}
 await tdd.assertLockedTests(locked);
 await checkpoint?.save({phase:'red-verified'});
 return {written,locked,run,red,async finish(){
  await tdd.assertLockedTests(locked);
  const green=await run('green');
  if(green.some(x=>!x.passed))throw Error('GREEN tests failed: '+green.filter(x=>!x.passed).map(x=>String(x.focusedExecution?.details||x.failureDetails||x.logs||'').slice(-1800)).join('\n').slice(-4500));
  tdd.verifyBaseline(green);harness.assertProof(green,'green');
  await checkpoint?.save({phase:'green-verified'});
  if(stage==='full'){
   await update('verify','Running full configured regression suite.');
   const regression=await tdd.runTests(folder,repo,update,check,'regression');tdd.verifyBaseline(regression);harness.assertProof(regression,'regression');
   await checkpoint?.save({phase:'regression-verified'});
   const inspected=await driver.inspectScripts(folder);
   if(!inspected.targets.length)throw Error('Full Development has no approved build targets.');
   for(const target of inspected.targets){
    check();await update('build','Building '+(target.relative||'application'));
    const result=await driver.executeLocal(folder,{relative:target.relative,operation:'build',phase:'build',checkStopped:check,onProgress:m=>update('build',m)});
    if(!result.passed)throw Error('Full Development build failed for '+(target.relative||'application')+'. '+String(result.logs||'').slice(-1500));
    harness.assertProof([result],'build');
   }
  }
  await tdd.assertLockedTests(locked);
  return {testsRun:true,testPolicy:policy(stage),testFiles:written,redVerified:red.some(x=>!x.passed),greenPassed:true,buildPassed:stage==='full'};
 }};
}
module.exports={prepare,policy,summary};
