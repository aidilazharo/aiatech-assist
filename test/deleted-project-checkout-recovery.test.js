'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const repository=require('../src/architect-repository');
const keys=['localRepo','bootstrapRepo','selectedRepositoryFolder'].map(name=>'atgvAssist.'+name+'.demo');
async function fixture(fn){
 const projectRoot=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-deleted-checkout-'));
 try{
  const parent=path.join(projectRoot,'repository');await fs.mkdir(parent);
  const deleted=path.join(parent,'deleted'),map=new Map(keys.map(key=>[key,deleted]));
  const state={get:key=>map.get(key),update:async(key,value)=>map.set(key,value)};
  const origins=new Map();
  const add=async(name,remote)=>{const folder=path.join(parent,name);await fs.mkdir(path.join(folder,'.git'),{recursive:true});origins.set(folder,remote);return folder;};
  const driver={repository:async folder=>{await fs.access(path.join(folder,'.git'));return {root:await fs.realpath(folder),remote:origins.get(folder),sha:'a'.repeat(40),branch:'main'};},
   matchesGithubRepo:(remote,owner,name)=>remote==='https://github.com/'+owner+'/'+name};
  await fn({state,driver,options:{projectRoot,githubOwner:'acme',githubRepo:'app'},add,deleted});
 }finally{await fs.rm(projectRoot,{recursive:true,force:true});}
}
test('deleted checkout references are cleared and a renamed matching checkout is selected',()=>fixture(async({state,driver,options,add})=>{
 await add('unrelated','https://github.com/acme/other');
 const folder=await add('renamed','https://github.com/acme/app');
 assert.equal(await repository.resolve(state,'demo',driver,options),folder);
 for(const key of keys)assert.equal(state.get(key),folder);
}));
test('Save Stack automatically selects the matching checkout among unrelated folders',()=>fixture(async({state,driver,options,add})=>{
 await add('unrelated','https://github.com/acme/other');
 const folder=await add('renamed','https://github.com/acme/app');
 assert.equal(await repository.chooseCustomFolder(state,'demo',{...options,developerGit:driver}),folder);
}));
test('missing checkout leaves a clean clone destination without overwriting unrelated repositories',()=>fixture(async({state,driver,options,add})=>{
 const other=await add('unrelated','https://github.com/acme/other');
 assert.equal(await repository.chooseCustomFolder(state,'demo',{...options,developerGit:driver}),'');
 for(const key of keys)assert.equal(state.get(key),undefined);
 await fs.access(path.join(other,'.git'));
}));
test('missing checkout is distinguished from an existing invalid checkout',()=>fixture(async({state,driver,options})=>{
 await assert.rejects(repository.resolve(state,'demo',driver,options),/no local checkout is selected/);
 for(const key of keys)assert.equal(state.get(key),undefined);
}));
test('multiple equivalent candidates require explicit selection',()=>fixture(async({state,driver,options,add})=>{
 await add('first','https://github.com/acme/app');await add('second','https://github.com/acme/app');
 await assert.rejects(repository.resolve(state,'demo',driver,options),/Multiple matching/);
}));
test('a live mismatched origin remains blocked for remote publication',()=>fixture(async({state,driver,options,add})=>{
 const other=await add('unrelated','https://github.com/acme/other');await state.update(keys[0],other);
 await assert.rejects(repository.resolve(state,'demo',driver,options),/different GitHub origin/);
 assert.equal(state.get(keys[0]),other);
 await fs.access(path.join(other,'.git'));
}));
