'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {execFile}=require('node:child_process'),{promisify}=require('node:util');
const git=async(root,...args)=>(await promisify(execFile)('git',['-C',root,...args])).stdout.trim();
const isolation=require('../src/developer-baseline-isolation');
test('repair scope excludes unrelated BRs and locked tests even with matching marker',()=>{
 const rows=[{path:'frontend/src/nav.ts',content:"{label:'nav.br026'}"},{path:'frontend/src/other.ts',content:'BR-027'},{path:'frontend/src/feature.test.ts',content:'BR-026'},{path:'backend/src/feature.ts',content:'BR-026'}];
 const scoped=isolation.scopedRows(rows,{brId:'BR-026',failedTargets:['frontend']});
 assert.deepEqual(scoped.map(r=>r.path),['frontend/src/nav.ts']);
 assert.throws(()=>isolation.assertRepairScope([rows[1]],scoped),/supplied BR-scoped/);
 assert.throws(()=>isolation.assertRepairScope([rows[0]],scoped),/supplied BR-scoped/);
 assert.doesNotThrow(()=>isolation.assertRepairScope([{path:rows[0].path,content:'normal navigation'}],scoped));
});
test('clean baseline checks exact detached commit and leaves dirty BR output untouched',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-baseline-'));
 try{
  const repo=path.join(root,'repo'),storage=path.join(root,'storage');
  await fs.mkdir(repo);await fs.mkdir(storage);
  await git(repo,'init');await fs.writeFile(path.join(repo,'app.js'),'clean');
  await git(repo,'add','app.js');await git(repo,'-c','user.name=ATGV','-c','user.email=atgv@example.invalid','commit','-m','baseline');
  const sha=await git(repo,'rev-parse','HEAD');await fs.writeFile(path.join(repo,'app.js'),'BR-026 output');
  const result=await isolation.cleanBaseline({repository:repo,baseSha:sha,approvalSha:sha,storageRoot:storage,git,runTests:async checkout=>{
   assert.notEqual(checkout,repo);assert.equal(await fs.readFile(path.join(checkout,'app.js'),'utf8'),'clean');
   return [{passed:true,target:'frontend'}];
  }});
  assert.equal(result[0].phase,'CLEAN_BASELINE');assert.equal(result[0].baselineSha,sha);
  assert.equal(await fs.readFile(path.join(repo,'app.js'),'utf8'),'BR-026 output');
  assert.deepEqual(await fs.readdir(path.join(storage,'developer-clean-baseline')),[]);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
test('clean baseline cannot authorize mutation of tracked baseline source',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-baseline-mutation-'));
 try{
  await git(root,'init');await fs.writeFile(path.join(root,'app.js'),'clean');await git(root,'add','app.js');
  await git(root,'-c','user.name=ATGV','-c','user.email=atgv@example.invalid','commit','-m','baseline');
  const sha=await git(root,'rev-parse','HEAD');
  await assert.rejects(()=>isolation.cleanBaseline({repository:root,baseSha:sha,approvalSha:sha,storageRoot:root,git,runTests:async checkout=>{
   await fs.writeFile(path.join(checkout,'app.js'),'changed');return [{passed:true}];
  }}),/changed tracked source/);
  assert.equal(await fs.readFile(path.join(root,'app.js'),'utf8'),'clean');
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
