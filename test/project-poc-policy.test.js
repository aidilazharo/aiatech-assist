'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {execFileSync}=require('node:child_process');
const {isPocPath}=require('../src/project-poc-policy');
const driver=require('../src/developer-git'),pipeline=require('../src/developer-br-pipeline'),output=require('../src/project-predevelopment-output'),ux=require('../src/project-ux-output');
test('complete POC path segments match case insensitively on both platforms',()=>{
 for(const name of ['poc','POC/App.tsx','apps/Proof-of-Concept/main.js','src\\proof_of_concept\\test.js','proof of concept/a','ProofOfConcept/index.html'])assert.equal(isPocPath(name),true,name);
 for(const name of ['','epoch.js','pocket/src/App.tsx','reactjs_frontend/src/App.tsx','poc-helper.js'])assert.equal(isPocPath(name),false,name);
});
test('POC is excluded from generated paths and source/design exports',()=>{
 assert.throws(()=>pipeline.safeRelative('apps/POC/src/App.tsx'),/POC paths/);
 assert.equal(output.allowedSource('poc/src/App.tsx'),false);
 assert.equal(ux.designFile('proof-of-concept/src/App.tsx'),false);
 assert.equal(output.allowedSource('reactjs_frontend/src/App.tsx'),true);
 assert.equal(ux.designFile('reactjs_frontend/src/App.tsx'),true);
});
test('real Git target discovery skips nested POC apps without deleting them',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-poc-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 execFileSync('git',['init',root]);
 for(const dir of ['poc','apps/PROOF_OF_CONCEPT','reactjs_frontend','apps/backend']){
  await fs.mkdir(path.join(root,dir),{recursive:true});
  await fs.writeFile(path.join(root,dir,'package.json'),JSON.stringify({scripts:{test:'node --test',dev:'node index.js'}}));
 }
 const result=await driver.inspectScripts(root);
 assert.deepEqual(result.targets.map(x=>x.relative).sort(),['apps/backend','reactjs_frontend']);
 assert.ok(await fs.stat(path.join(root,'poc','package.json')));
});

// Reproduce the actual Tech Cockpit tree and intentionally failing POC package scripts.
// Source: aidilazharo/tech-cockpit@f095bf86f9b95e96e581f36915b4f25b4e12ade0.
test('Tech Cockpit POC placeholder tests never become mandatory application tests',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-tech-cockpit-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 execFileSync('git',['init',root]);
 const manifests={ReactTS_Frontend:{scripts:{dev:'vite',test:'vitest run',build:'tsc -b && vite build'}},NestJS_Backend:{scripts:{'start:dev':'nest start --watch',test:'vitest run --project unit',build:'nest build'}},poc:{name:'poc',scripts:{test:'echo "Error: no test specified" && exit 1'}},'poc/vscode-extension':{name:'vscode-extension',scripts:{test:'echo "Error: no test specified" && exit 1'}}};
 for(const [dir,pkg] of Object.entries(manifests)){
  await fs.mkdir(path.join(root,dir),{recursive:true});
  await fs.writeFile(path.join(root,dir,'package.json'),JSON.stringify(pkg));
 }
 const result=await driver.inspectScripts(root);
 assert.deepEqual(result.targets.map(x=>x.relative).sort(),['NestJS_Backend','ReactTS_Frontend']);
 const deps=require('../src/stack-dependency-helper');
 for(const relative of ['poc','poc/vscode-extension']){
  await assert.rejects(driver.executeLocal(root,{relative}),/POC targets/);
  await assert.rejects(deps.directory(root,relative),/POC directories/);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(root,relative,'package.json'),'utf8')),manifests[relative]);
 }
});
