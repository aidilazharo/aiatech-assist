'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {execFileSync}=require('node:child_process'),cleanup=require('../src/architect-clean-stack-run');
const git=(root,...args)=>execFileSync('git',['-C',root,...args],{encoding:'utf8'}).trim();
test('hard reset and output cleanup preserve branch history and sibling artifacts',async t=>{
 const projectRoot=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-clean-'));t.after(()=>fs.rm(projectRoot,{recursive:true,force:true}));
 const root=path.join(projectRoot,'repository','repo'),output=path.join(projectRoot,'artifacts','output'),app=path.join(output,'application');
 await fs.mkdir(root,{recursive:true});await fs.mkdir(output,{recursive:true});
 git(root,'init');git(root,'config','user.name','Test');git(root,'config','user.email','test@example.com');
 await fs.writeFile(path.join(root,'tracked'),'original');git(root,'add','tracked');git(root,'commit','-m','baseline');const sha=git(root,'rev-parse','HEAD');
 git(root,'worktree','add','--detach',app);await fs.writeFile(path.join(root,'tracked'),'modified');await fs.writeFile(path.join(app,'tracked'),'output edit');await fs.writeFile(path.join(output,'.hidden'),'delete');await fs.writeFile(path.join(projectRoot,'artifacts','keep'),'keep');
 await cleanup.reset({projectRoot,root});
 assert.equal(await fs.readFile(path.join(root,'tracked'),'utf8'),'original');assert.equal(git(root,'rev-parse','HEAD'),sha);
 assert.deepEqual(await fs.readdir(output),[]);assert.equal(await fs.readFile(path.join(projectRoot,'artifacts','keep'),'utf8'),'keep');assert.ok(!git(root,'worktree','list','--porcelain').includes(app));
});
test('reject out-of-project checkout',async t=>{
 const projectRoot=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-scope-'));t.after(()=>fs.rm(projectRoot,{recursive:true,force:true}));
 await fs.mkdir(path.join(projectRoot,'repository'));await assert.rejects(cleanup.reset({projectRoot,root:projectRoot}),/outside/);
});
