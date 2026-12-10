'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process'),local=require('../src/ollama-local-development'),tdd=require('../src/developer-tdd');
test('Ollama planning splits approved BR without losing text or exceeding wire budget',async()=>{
 const brText='Approved requirement. '.repeat(1600),calls=[];
 assert.equal(local.splitRequirements(brText).join(''),brText);
 const criteria=await local.planAcceptance({brText,brId:'BR-036',revision:1,stackId:'custom',source:{files:Array.from({length:3000},(_,i)=>'src/file'+i+'.tsx')},jiraKeys:['DEMO-123'],parsePlan:tdd.parsePlan,request:async(prompt,format)=>{
  assert.ok(local.assertBudget([{content:prompt}],format.schema)<=8000);calls.push(prompt);
  return JSON.stringify({criteria:[{description:'Observable behavior '+calls.length,acceptance:'Expected visible result '+calls.length,jiraKey:'DEMO-123'}]});
 }});
 assert.equal(calls.length,local.splitRequirements(brText).length);assert.equal(criteria.length,calls.length);
 assert.ok(criteria.length>12);assert.equal(criteria[0].status,'pending');assert.equal(criteria[0].jiraKey,'DEMO-123');
});
test('runtime exclusions hide untracked dependencies but preserve real source changes in linked BR worktrees',async()=>{
 const base=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'atgv-runtime-exclude-'))),repo=path.join(base,'repo'),br=path.join(base,'br');
 const git=(root,...args)=>execFileSync('git',['-C',root,...args],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
 try{
  await fs.mkdir(repo);git(repo,'init','-q');await fs.writeFile(path.join(repo,'.gitignore'),'# project rules\n');
  await fs.writeFile(path.join(repo,'app.js'),'approved');git(repo,'add','.');git(repo,'-c','user.name=ATGV','-c','user.email=atgv@example.invalid','commit','-qm','baseline');git(repo,'worktree','add','--detach',br,'HEAD');
  await fs.mkdir(path.join(br,'frontend','node_modules','demo'),{recursive:true});await fs.writeFile(path.join(br,'frontend','node_modules','demo','index.js'),'dependency');
  await fs.writeFile(path.join(br,'app.js'),'changed');await fs.writeFile(path.join(br,'new.js'),'new');
  const excludes=require('../src/git-runtime-excludes');await excludes.ensureRuntimeExcludes(br,git);assert.deepEqual(await excludes.ensureRuntimeExcludes(repo,git),[]);
  const status=git(br,'status','--porcelain','--untracked-files=all');assert.match(status,/app\.js/);assert.match(status,/new\.js/);assert.doesNotMatch(status,/node_modules/);
  assert.equal(await fs.readFile(path.join(repo,'.gitignore'),'utf8'),'# project rules\n');assert.equal(await fs.readFile(path.join(br,'frontend','node_modules','demo','index.js'),'utf8'),'dependency');
 }finally{await fs.rm(base,{recursive:true,force:true});}
});
