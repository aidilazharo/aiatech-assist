'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {prepareStartupWorkspace}=require('../src/bootstrap');
const {ProjectRegistry}=require('../src/projects');
test('fresh or non-ATGV folder is scaffolded without inventing a project; public pull only when missing',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-start-'));
 try{
  await fs.writeFile(path.join(root,'existing.txt'),'preserve');
  let installed=false,pulls=0;
  const registry=new ProjectRegistry(root),opts={trusted:true,verified:async()=>installed,pull:async()=>{pulls++;installed=true;}};
  assert.equal((await prepareStartupWorkspace(root,registry,opts)).library,'installed');
  assert.equal((await prepareStartupWorkspace(root,registry,opts)).library,'existing');
  assert.equal(pulls,1);
  assert.equal(await fs.readFile(path.join(root,'existing.txt'),'utf8'),'preserve');
  assert.deepEqual(await registry.list(),[]);
  assert.equal(JSON.parse(await fs.readFile(path.join(root,'.atgv','atgv.workspace.json'),'utf8')).managedBy,'aia-my.atgv-aiatech-assist');
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
test('offline pull preserves skeleton; next refresh retries',async()=>{
 let attempts=0,installed=false;
 const opts={trusted:true,initialize:async()=>{},verified:async()=>installed,pull:async()=>{if(++attempts===1)throw Error('offline');installed=true;}};
 assert.equal((await prepareStartupWorkspace('/fake',{},opts)).library,'unavailable');
 assert.equal((await prepareStartupWorkspace('/fake',{},opts)).library,'installed');
});
test('untrusted and read-only workspaces are not modified',async()=>{
 const opts={initialize:async()=>{throw Error('must not run');}};
 assert.equal((await prepareStartupWorkspace('/fake',{}, {...opts,trusted:false})).initialized,false);
 assert.equal((await prepareStartupWorkspace('/fake',{}, {...opts,trusted:true,writable:false})).initialized,false);
});
