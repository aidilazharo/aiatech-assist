'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {execFileSync}=require('node:child_process');
const ux=require('../src/project-ux-output');
async function fixture(fn){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-ux-output-'));
 try{await fn(root);}finally{await fs.rm(root,{recursive:true,force:true});}
}
async function app(root){
 const dir=path.join(root,'artifacts','output','application');
 await fs.mkdir(path.join(dir,'frontend','src'),{recursive:true});
 execFileSync('git',['init','-q',dir]);
 await fs.writeFile(path.join(dir,'frontend','src','App.vue'),'<template><main>Existing</main></template>');
 await fs.writeFile(path.join(dir,'frontend','src','theme.css'),':root { --color-primary: #123456; }');
 return dir;
}
test('existing output application is primary and preserves native paths',()=>fixture(async root=>{
 const dir=await app(root);
 const current=await ux.resolve(root,{reference:true,repository:()=>{throw Error('repository must not be read');},prepare:()=>{throw Error('existing application must not be replaced');}});
 assert.equal(current.mode,'output');
 assert.equal(current.root,dir);
 assert.equal(current.style.colors.accent,'#123456');
 assert.ok(current.files.includes('frontend/src/App.vue'));
 assert.equal(current.sha.length,64);
}));
test('uploaded reference cannot override native application created from approved stack',()=>fixture(async root=>{
 const current=await ux.resolve(root,{reference:true,prepare:()=>app(root),repository:async()=>({mode:'requirements-only',hasDesign:false})});
 assert.equal(current.mode,'output');
 assert.equal((await ux.resolve(root,{selectedMode:'uploaded-reference'})).sha,current.sha);
}));
test('prototype is fallback only when existing application and repository have no design',()=>fixture(async root=>{
 assert.equal((await ux.resolve(root,{existing:true,repository:async()=>({mode:'requirements-only',hasDesign:false})})).mode,'output-prototype');
}));
test('greenfield design is permitted when no design evidence exists',()=>fixture(async root=>{
 const source=await ux.resolve(root,{repository:async()=>({mode:'requirements-only',hasDesign:false})});
 assert.match(ux.guidance(source),/Create a new coherent/);
}));
test('committed design copied byte for byte with native paths',()=>fixture(async root=>{
 const repo=path.join(root,'repo');await fs.mkdir(repo);
 execFileSync('git',['init','-q',repo]);
 await fs.mkdir(path.join(repo,'frontend','src'),{recursive:true});
 const body='<template><main>Repository design</main></template>\n';
 await fs.writeFile(path.join(repo,'frontend','src','App.vue'),body);
 execFileSync('git',['-C',repo,'add','.']);
 execFileSync('git',['-C',repo,'-c','user.name=ATGV','-c','user.email=atgv@example.invalid','commit','-qm','fixture']);
 const sha=execFileSync('git',['-C',repo,'rev-parse','HEAD'],{encoding:'utf8'}).trim();
 const result=await ux.resolve(root,{reference:true,existing:true,selectedMode:'uploaded-reference',repository:async()=>({root:repo,sha,hasDesign:true,repository:'example/repo',branch:'main'}),prepare:()=>{throw Error('do not initialize a generic stack over existing repository design');}});
 assert.equal(await fs.readFile(path.join(root,result.snapshot,'frontend','src','App.vue'),'utf8'),body);
 assert.equal(result.hasDesign,true);
}));
test('design inventory excludes credentials, generated files and tests',()=>{
 for(const name of ['.env','frontend/node_modules/a.css','frontend/dist/a.css','frontend/src/App.test.tsx','frontend/src/atgv-approved/x/Screens.tsx','../escape.css'])assert.equal(ux.designFile(name),false,name);
 assert.equal(ux.designFile('frontend/src/App.vue'),true);
 assert.equal(ux.designFile('src/main/resources/templates/home.html'),true);
});

test('dirty shared output uses clean saved repository without changing shared files',async()=>{
 const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),output=require('../src/project-ux-output');
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'atgv-ux-fallback-')));
 try{
  const app=path.join(root,'artifacts','output','application'),repo=path.join(root,'repository','demo'),sha='a'.repeat(40);
  await fs.mkdir(app,{recursive:true});await fs.mkdir(repo,{recursive:true});await fs.writeFile(path.join(app,'.git'),'gitdir: mock');await fs.writeFile(path.join(app,'unfinished.tsx'),'preserve me');
  const project={techStackId:'custom',techStackPrepared:{root:repo,sha,branch:'main'}};
  const gate={developerAllowed:()=>true,sameSavedRevision:(_p,r)=>r.root===repo&&r.sha===sha&&r.branch==='main'};
  const driver={repository:async r=>({root:r,sha,branch:r===repo?'main':'',clean:r===repo})};
  const snapshot=async (_root,source)=>({...source,mode:'committed',hasDesign:true});
  const result=await output.approvedPreview(root,project,{gate,driver,snapshot});
  assert.equal(output.isApprovedPreview(result),true);assert.equal(result.root,repo);
  assert.equal(await fs.readFile(path.join(app,'unfinished.tsx'),'utf8'),'preserve me');
  await assert.rejects(output.approvedPreview(root,project,{gate,driver:{repository:async r=>({...await driver.repository(r),clean:false})},snapshot}),/fallback repository changed/);
  assert.equal(await output.approvedPreview(root,project,{gate,driver:{repository:async r=>({...await driver.repository(r),clean:true})},snapshot}),null);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});

test('copied non-Git output uses approved repository without modifying files',()=>fixture(async root=>{
 const app=path.join(root,'artifacts','output','application'),repo=path.join(root,'repository','demo'),sha='a'.repeat(40);
 await fs.mkdir(app,{recursive:true});await fs.mkdir(repo,{recursive:true});
 await fs.writeFile(path.join(app,'App.tsx'),'preserve copied output');
 const project={techStackId:'custom',techStackPrepared:{root:repo,sha,branch:'development'}};
 const gate={developerAllowed:()=>true,sameSavedRevision:(_p,r)=>r.root===repo&&r.sha===sha&&r.branch==='development'};
 const driver={repository:async folder=>{assert.equal(folder,repo);return {root:repo,sha,branch:'development',clean:true};}};
 const result=await ux.approvedPreview(root,project,{gate,driver,snapshot:async(_root,source)=>({...source,mode:'committed',hasDesign:true})});
 assert.equal(ux.isApprovedPreview(result),true);assert.equal(result.root,repo);
 assert.equal(await fs.readFile(path.join(app,'App.tsx'),'utf8'),'preserve copied output');
 await assert.rejects(fs.stat(path.join(app,'.git')),{code:'ENOENT'});
}));
test('plain copied output is not scanned as Git and never overwritten by prepare',()=>fixture(async root=>{
 const app=path.join(root,'artifacts','output','application');
 await fs.mkdir(app,{recursive:true});await fs.writeFile(path.join(app,'App.tsx'),'existing copy');
 const result=await ux.resolve(root,{reference:true,prepare:()=>{throw Error('must not prepare over copied output');},repository:async()=>({mode:'requirements-only',hasDesign:false})});
 assert.equal(result.mode,'uploaded-reference');assert.match(result.outputWarning,/Original files preserved/);
 assert.equal(await fs.readFile(path.join(app,'App.tsx'),'utf8'),'existing copy');
}));
test('broken worktree pointer uses approved fallback rather than generic Git error',()=>fixture(async root=>{
 const app=path.join(root,'artifacts','output','application'),repo=path.join(root,'repository','demo'),sha='a'.repeat(40);
 await fs.mkdir(app,{recursive:true});await fs.mkdir(repo,{recursive:true});await fs.writeFile(path.join(app,'.git'),'gitdir: missing');
 const project={techStackId:'custom',techStackPrepared:{root:repo,sha,branch:'development'}};
 const gate={developerAllowed:()=>true,sameSavedRevision:()=>true};
 const driver={repository:async folder=>{if(folder===app)throw Error('The selected folder does not contain a Git repository.');return {root:repo,sha,branch:'development',clean:true};}};
 const result=await ux.approvedPreview(root,project,{gate,driver,snapshot:async(_root,source)=>({...source,mode:'committed',hasDesign:true})});
 assert.equal(result.root,repo);assert.equal(await fs.readFile(path.join(app,'.git'),'utf8'),'gitdir: missing');
}));
