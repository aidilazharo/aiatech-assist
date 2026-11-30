'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const sync=require('../src/repo-sync-pr');
const git=(args,cwd)=>execFileSync('git',args,{cwd,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'atgv-release-overlay-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 git(['init','-b','main'],root);git(['config','user.email','test@example.invalid'],root);git(['config','user.name','ATGV Test'],root);
 fs.mkdirSync(path.join(root,'release'));fs.writeFileSync(path.join(root,'release','atgv-aiatech-assist-0.1.0.vsix'),'old');
 fs.writeFileSync(path.join(root,'app.js'),'app');git(['add','.'],root);git(['commit','-m','initial'],root);
 const staging=fs.mkdtempSync(path.join(os.tmpdir(),'atgv-payload-'));t.after(()=>fs.rmSync(staging,{recursive:true,force:true}));
 const names=['atgv-aiatech-assist-0.1.1.vsix','ATGV-AIATECH-Assist-v0.1.1-Source.zip','source.sha256','vsix.sha256'];
 for(const name of names)fs.writeFileSync(path.join(staging,name),name);
 const manifest={schema:1,assets:names.map(name=>({name}))};
 const runner=async(bin,args,{cwd}={})=>git(args,cwd||root);
 return {root,staging,manifest,runner,names};
}
test('managed A release replaces old files and does not count as source edits',async t=>{
 const f=fixture(t);
 const paths=await sync.materializeSourceRelease(f);
 assert.equal(paths.length,5);
 assert.equal(fs.existsSync(path.join(f.root,'release','atgv-aiatech-assist-0.1.0.vsix')),false);
 assert.deepEqual(await sync.sourceDeletions(f.root,'.',f.runner),[]);
 await sync.restoreManagedSourceRelease(f.root,f.runner);
 assert.equal(git(['status','--porcelain'],f.root),'');
 assert.equal(fs.readFileSync(path.join(f.root,'release','atgv-aiatech-assist-0.1.0.vsix'),'utf8'),'old');
});
test('edited managed assets are not discarded on refresh',async t=>{
 const f=fixture(t);await sync.materializeSourceRelease(f);
 fs.appendFileSync(path.join(f.root,'release','source.sha256'),'changed');
 await assert.rejects(()=>sync.restoreManagedSourceRelease(f.root,f.runner),/managed release was edited/);
 assert.match(fs.readFileSync(path.join(f.root,'release','source.sha256'),'utf8'),/changed/);
});
test('unrelated source deletions remain visible and ignored files are not overwritten',async t=>{
 const f=fixture(t);
 fs.writeFileSync(path.join(f.root,'.gitignore'),'release/private.txt\n');git(['add','.gitignore'],f.root);git(['commit','-m','ignore local file'],f.root);
 fs.writeFileSync(path.join(f.root,'release','private.txt'),'preserve');
 await assert.rejects(()=>sync.materializeSourceRelease(f),/unmanaged files/);
 assert.equal(fs.readFileSync(path.join(f.root,'release','private.txt'),'utf8'),'preserve');
 fs.unlinkSync(path.join(f.root,'release','private.txt'));await sync.materializeSourceRelease(f);
 fs.unlinkSync(path.join(f.root,'app.js'));assert.deepEqual(await sync.sourceDeletions(f.root,'.',f.runner),['app.js']);
});
