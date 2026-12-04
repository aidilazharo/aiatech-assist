'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {assertStartupFolder,prepareStartupWorkspace}=require('../src/bootstrap');
async function fixture(fn){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-start-guard-'));
 try{await fn(root);}finally{await fs.rm(root,{recursive:true,force:true});}
}
test('empty folder is accepted without writing files',()=>fixture(async root=>{
 assert.equal(await assertStartupFolder(root),'empty');
 assert.deepEqual(await fs.readdir(root),[]);
}));
test('real .atgv directory permits existing workspace contents',()=>fixture(async root=>{
 await fs.mkdir(path.join(root,'.atgv'));
 await fs.writeFile(path.join(root,'README.md'),'preserve');
 assert.equal(await assertStartupFolder(root),'existing');
 assert.equal(await fs.readFile(path.join(root,'README.md'),'utf8'),'preserve');
}));
test('nonempty folders are blocked before bootstrap writes or pulls',()=>fixture(async root=>{
 await fs.writeFile(path.join(root,'.gitignore'),'private');
 let calls=0;
 await assert.rejects(prepareStartupWorkspace(root,{},{
  trusted:true,initialize:async()=>{calls++;},verified:async()=>false,pull:async()=>{calls++;}
 }),/ATGV Start blocked/);
 assert.equal(calls,0);
 assert.deepEqual(await fs.readdir(root),['.gitignore']);
}));
test('a file named .atgv is not a workspace directory',()=>fixture(async root=>{
 await fs.writeFile(path.join(root,'.atgv'),'not a folder');
 await assert.rejects(assertStartupFolder(root),/real .atgv directory/);
}));
test('a linked .atgv directory is not a workspace directory',()=>fixture(async root=>{
 await fs.mkdir(path.join(root,'other'));
 await fs.symlink(path.join(root,'other'),path.join(root,'.atgv'),process.platform==='win32'?'junction':'dir');
 await assert.rejects(assertStartupFolder(root),/real .atgv directory/);
}));
test('no selected folder is blocked',async()=>{
 await assert.rejects(assertStartupFolder(),/requires an open folder/);
});
