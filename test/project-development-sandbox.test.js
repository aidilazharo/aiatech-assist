'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const sandbox=require('../src/project-development-sandbox');
test('release source excludes runtime, credentials and dependencies',()=>{
 for(const file of ['frontend/src/App.tsx','backend/src/server.ts','atgv-preview/mock-services.mjs','package-lock.json'])assert.equal(sandbox.releaseSource(file),true);
 for(const file of ['.git/config','.env.local','node_modules/foo','logs/run.log','backend/data.sqlite','frontend/dist/app.js','../outside'])assert.equal(sandbox.releaseSource(file),false);
});

const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
test('stack runtime copy includes root and nested node_modules and preserves local edits',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-stack-runtime-'));
 try{
  const source=path.join(root,'stack'),target=path.join(root,'output');
  await fs.mkdir(target);
  for(const [name,body] of Object.entries({
   'package.json':'approved','node_modules/demo/index.js':'module',
   'frontend/node_modules/vite/bin/vite.js':'vite','backend/node_modules/demo/index.js':'backend',
   'frontend/dist/index.html':'built','backend/vendor/autoload.php':'vendor',
   'atgv-preview/mock.json':'{}','.git/config':'git','.env.local':'secret',
   'artifacts/output/recursive.txt':'do not copy'
  })){
   const file=path.join(source,name);await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,body);
  }
  await fs.writeFile(path.join(target,'package.json'),'local changes');
  await fs.mkdir(path.join(target,'node_modules','demo'),{recursive:true});
  await fs.writeFile(path.join(target,'node_modules','demo','index.js'),'existing');
  if(process.platform!=='win32'){
   await fs.mkdir(path.join(source,'frontend/node_modules/.bin'));
   await fs.symlink('../vite/bin/vite.js',path.join(source,'frontend/node_modules/.bin/vite'));
  }
  await sandbox.copyStackRuntime(source,target,new Set(['package.json']));
  for(const [name,body] of Object.entries({
   'package.json':'local changes','node_modules/demo/index.js':'existing',
   'frontend/node_modules/vite/bin/vite.js':'vite','backend/node_modules/demo/index.js':'backend',
   'frontend/dist/index.html':'built','backend/vendor/autoload.php':'vendor','atgv-preview/mock.json':'{}'
  }))assert.equal(await fs.readFile(path.join(target,name),'utf8'),body);
  if(process.platform!=='win32')assert.equal(await fs.readFile(path.join(target,'frontend/node_modules/.bin/vite'),'utf8'),'vite');
  for(const name of ['.git','.env.local','artifacts'])await assert.rejects(fs.lstat(path.join(target,name)),{code:'ENOENT'});
  assert.equal(sandbox.releaseSource('frontend/node_modules/vite/bin/vite.js'),false);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
test('stack runtime copy rejects external dependency links', {skip:process.platform==='win32'}, async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-stack-external-'));
 try{
  const source=path.join(root,'stack'),target=path.join(root,'output');
  await fs.mkdir(path.join(source,'node_modules'),{recursive:true});await fs.mkdir(target);
  await fs.writeFile(path.join(root,'external'),'outside');
  await fs.symlink('../../external',path.join(source,'node_modules','unsafe'));
  await assert.rejects(sandbox.copyStackRuntime(source,target),/outside the application/);
  await assert.rejects(fs.lstat(path.join(target,'node_modules','unsafe')),{code:'ENOENT'});
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
