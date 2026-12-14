'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {parseHeads,branchList,selectedTree,redact,copySourceBlobs}=require('../src/repo-sync-branch-batch');
const sha='a'.repeat(40),entry={mode:'100644',sha};
test('batch excludes main, retains all other branches including release',()=>{
 const heads=parseHeads(['main','MAIN','development','BR-001','release/v1'].map(b=>sha+'\trefs/heads/'+b).join('\n'));
 assert.deepEqual(branchList(heads),['development','BR-001','release/v1']);
});
test('snapshot removes stale eligible files but preserves protected destination files',()=>{
 const source=new Map([['src/new.js',entry],['.env',entry],['.github/workflows/a.yml',entry]]);
 const dest=new Map([['src/old.js',entry],['.env',entry],['.github/workflows/b.yml',entry]]);
 assert.deepEqual([...selectedTree(source,dest).keys()].sort(),['.env','.github/workflows/b.yml','src/new.js']);
});
test('unsafe eligible entries and case collisions are rejected',()=>{
 assert.throws(()=>selectedTree(new Map([['src/link',{...entry,mode:'120000'}]]),new Map()),/Unsupported/);
 assert.throws(()=>selectedTree(new Map([['A',entry],['a',entry]]),new Map()),/Conflicting/);
});

test('transfer diagnostic keeps actionable server errors and removes PATs',()=>{
 const token='ghp_'+'x'.repeat(36),encoded=Buffer.from('x-access-token:'+token).toString('base64');
 const reason=redact({stderr:'remote: rejected branch because of policy\n'+token+'\nAuthorization: basic '+encoded+'\nhttps://user:password@github.com/org/repo\n'+('detail '.repeat(120))+'GH001 Large files detected'},[token]);
 assert.match(reason,/rejected branch because of policy/);
 assert.match(reason,/GH001 Large files detected/);
 assert.ok(!reason.includes(token));
 assert.ok(!reason.includes(encoded));
 assert.ok(!reason.includes('user:password'));
});

test('copies only file blobs between isolated Git stores, preserves binary and skips existing blobs',async()=>{
 const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
 const {spawnSync}=require('node:child_process');
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-isolated-copy-test-'));
 const source=path.join(root,'source'),destination=path.join(root,'destination');
 const run=(cwd,args,input)=>{
  const result=spawnSync('git',args,{cwd,input:typeof input==='string'?Buffer.from(input):input,windowsHide:true});
  if(result.error)throw result.error;
  if(result.status!==0)throw Error(result.stderr.toString());
  return result.stdout;
 };
 try{
  await fs.mkdir(source);await fs.mkdir(destination);
  run(source,['init','--bare','--quiet','.']);run(destination,['init','--bare','--quiet','.']);
  const binary=Buffer.from([0,255,1,128,10,13]);
  const blob=run(source,['hash-object','-w','--stdin'],binary).toString().trim();
  const secret=run(source,['hash-object','-w','--stdin'],Buffer.from('excluded fixture')).toString().trim();
  run(source,['update-index','--add','--cacheinfo','100644,'+blob+',asset.bin']);
  const tree=run(source,['write-tree']).toString().trim();
  const commit=run(source,['-c','user.name=Fixture','-c','user.email=fixture@example.test','commit-tree',tree,'-m','fixture']).toString().trim();
  const sourceGit=async(args,input)=>run(source,args,input).toString();
  const destGit=async(args,auth,input)=>{assert.deepEqual(auth,{});return run(destination,args,input).toString();};
  const entries=new Map([['asset.bin',{sha:blob,mode:'100644'}]]);
  const prefix=path.join(destination,'objects','pack','pack');
  assert.equal(await copySourceBlobs(sourceGit,destGit,entries,prefix),1);
  assert.deepEqual(run(destination,['cat-file','blob',blob]),binary);
  for(const id of [secret,tree,commit])assert.throws(()=>run(destination,['cat-file','-t',id]));
  assert.equal(await copySourceBlobs(sourceGit,destGit,entries,prefix),0);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
