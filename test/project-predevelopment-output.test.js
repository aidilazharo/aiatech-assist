'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const output=require('../src/project-predevelopment-output');
test('pre-development exports source but excludes sensitive and generated directories',()=>{
 for(const name of ['frontend/src/App.jsx','backend/server.js','package.json'])assert.equal(output.allowedSource(name),true);
 for(const name of ['../escape','node_modules/a.js','.env.local','backend/private.key','.git/config','artifacts/log.json','backend/.npmrc'])assert.equal(output.allowedSource(name),false);
});
test('approved handoff is persisted and read back in project output',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-output-'));
 try{
  const handoff=[{kind:'mockup',screens:[{name:'Products'}]}];
  const run=await output.begin(root,'BR-026',1,handoff);
  assert.deepEqual(run.handoff,handoff);
  assert.ok(run.dir.startsWith(path.join(root,'artifacts','output','BR-026','runs')+path.sep));
  assert.equal(JSON.parse(await fs.readFile(path.join(run.dir,'manifest.json'),'utf8')).status,'generating-untested');
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
