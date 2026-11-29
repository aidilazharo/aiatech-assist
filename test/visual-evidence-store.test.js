'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const store=require('../src/visual-evidence-store'),visual=require('../src/developer-visual-regression');
const png=Buffer.from([137,80,78,71,13,10,26,10,1,2,3]);
const sha=crypto.createHash('sha256').update(png).digest('hex');
const row={ticket:'TC-712',revision:2,contractSha:'a'.repeat(64),viewport:{width:1440,height:900},status:'passed',baselineSha:sha,actualSha:'b'.repeat(64),pixels:{sameSize:true,differentPixels:0,totalPixels:100}};
test('synthetic reference and comparison metadata are immutable and scoped to BR revision',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-visual-proof-'));
 try{
  const run=await store.create({root,brId:'BR-012',revision:3});
  await run.capture(row,png);
  await assert.rejects(run.capture(row,png),/Duplicate/);
  const proof=await run.seal({status:'passed',passed:true});
  const dir=path.join(root,proof.relative);
  const bytes=await fs.readFile(path.join(dir,'manifest.json'));
  assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'),proof.manifestSha);
  const manifest=JSON.parse(bytes);assert.equal(manifest.kind,'generated-reference-comparison');
  assert.equal(manifest.checks[0].actualSha,'b'.repeat(64));
  assert.deepEqual(await fs.readFile(path.join(dir,manifest.checks[0].reference.name)),png);
  assert.equal((await fs.readdir(dir)).length,3);
  await assert.rejects(run.seal({status:'passed',passed:true}),/sealed/);
  const other=await store.create({root,brId:'BR-012',revision:3});assert.notEqual(other.relative,run.relative);
  await assert.rejects(other.capture({...row,baselineSha:'c'.repeat(64)},png),/Invalid synthetic/);
  await assert.rejects(store.create({root,brId:'../other',revision:3}),/Invalid visual evidence/);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
test('required visual gate fails closed when evidence is missing or mismatched',()=>{
 assert.equal(visual.requirePassed(null,false),true);
 assert.throws(()=>visual.requirePassed({status:'unavailable',passed:null,reason:'Browser missing'},true),{code:'UI_VISUAL_UNAVAILABLE'});
 assert.throws(()=>visual.requirePassed({status:'mismatch',passed:false},true),{code:'UI_VISUAL_MISMATCH'});
 assert.throws(()=>visual.requirePassed({status:'passed',passed:true,checks:[]},true),{code:'UI_VISUAL_UNAVAILABLE'});
 assert.equal(visual.requirePassed({status:'passed',passed:true,checks:[row]},true),true);
});
