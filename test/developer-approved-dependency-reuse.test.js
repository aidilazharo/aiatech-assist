'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const pipeline=require('../src/developer-br-pipeline');
const helper=require('../src/stack-dependency-helper');
const git=require('../src/developer-git');
async function fixture(fn){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-approved-deps-'));
 const approved=path.join(root,'approved'),br=path.join(root,'br'),relative='ReactTS_Frontend';
 const source=path.join(approved,relative),dest=path.join(br,relative);
 const saved={inspect:git.inspectScripts,ensure:helper.ensureForTarget,existing:helper.inspectExistingNpm};
 let installs=0;
 const moduleFile=cwd=>path.join(cwd,'node_modules','react','package.json');
 const good=async cwd=>{await fs.mkdir(path.dirname(moduleFile(cwd)),{recursive:true});await fs.writeFile(moduleFile(cwd),'{"name":"react","version":"1.0.0"}');};
 const valid=async cwd=>await fs.readFile(moduleFile(cwd),'utf8').then(()=>({vite:false}),()=>null);
 try{
  for(const cwd of [source,dest]){
   await fs.mkdir(cwd,{recursive:true});
   await fs.writeFile(path.join(cwd,'package.json'),'{"dependencies":{"react":"1.0.0"}}');
   await fs.writeFile(path.join(cwd,'package-lock.json'),'{"lockfileVersion":3}');
  }
  git.inspectScripts=async()=>({targets:[{kind:'npm',relative}]});
  helper.inspectExistingNpm=valid;
  helper.ensureForTarget=async (base,item)=>{
   const cwd=path.join(base,item.relative);
   if(await valid(cwd))return {verified:true,installed:false};
   if(await fs.lstat(path.join(cwd,'node_modules')).then(()=>true,()=>false))throw Error('Existing node_modules is incomplete or incompatible. Preserved without reinstalling.');
   installs++;await good(cwd);return {verified:true,installed:true};
  };
  await fn({approved,br,source,dest,good,valid,installs:()=>installs});
 }finally{
  git.inspectScripts=saved.inspect;helper.ensureForTarget=saved.ensure;helper.inspectExistingNpm=saved.existing;
  await fs.rm(root,{recursive:true,force:true});
 }
}
test('BR reuses existing approved modules when private output is missing or incomplete',async()=>fixture(async f=>{
 await f.good(f.source);
 await pipeline.attachDependencies(f.br,f.approved);
 assert.ok(await f.valid(f.dest));assert.equal(f.installs(),0);
 await fs.rm(path.join(f.dest,'node_modules','react'),{recursive:true});
 await pipeline.attachDependencies(f.br,f.approved);
 assert.ok(await f.valid(f.dest));assert.ok(await f.valid(f.source));assert.equal(f.installs(),0);
 await pipeline.attachDependencies(f.br,f.approved);assert.equal(f.installs(),0);
}));
test('BR preserves an incomplete private tree if approved dependency lock differs',async()=>fixture(async f=>{
 await f.good(f.source);
 await fs.mkdir(path.join(f.dest,'node_modules'));
 const sentinel=path.join(f.dest,'node_modules','keep.txt');await fs.writeFile(sentinel,'keep');
 await fs.writeFile(path.join(f.dest,'package-lock.json'),'{"lockfileVersion":2}');
 await assert.rejects(pipeline.attachDependencies(f.br,f.approved),/lockfiles differ/);
 assert.equal(await fs.readFile(sentinel,'utf8'),'keep');assert.equal(f.installs(),0);
}));
test('BR installs only if both approved and private dependency directories are absent',async()=>fixture(async f=>{
 await pipeline.attachDependencies(f.br,f.approved);
 assert.equal(f.installs(),1);assert.ok(await f.valid(f.dest));
}));
test('BR rolls back an incomplete private tree if copied modules fail validation',async()=>fixture(async f=>{
 await f.good(f.source);await fs.mkdir(path.join(f.dest,'node_modules'));
 const sentinel=path.join(f.dest,'node_modules','keep.txt');await fs.writeFile(sentinel,'keep');
 helper.inspectExistingNpm=async cwd=>cwd===f.source?{vite:false}:null;
 await assert.rejects(pipeline.attachDependencies(f.br,f.approved),/Copied dependencies failed/);
 assert.equal(await fs.readFile(sentinel,'utf8'),'keep');assert.equal(f.installs(),0);
}));
