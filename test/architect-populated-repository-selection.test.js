'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {stackSelectionPolicy,assertStackSelection}=require('../src/architect-repository');
const state={get:()=>undefined};
test('five top-level entries permit catalog; six require custom, ignoring metadata',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-stack-policy-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const checkout=path.join(root,'repository','app');await fs.mkdir(checkout,{recursive:true});
 await fs.mkdir(path.join(checkout,'.git'));await fs.mkdir(path.join(checkout,'.atgv'));
 for(let i=0;i<4;i++)await fs.writeFile(path.join(checkout,'file'+i),'');
 await fs.mkdir(path.join(checkout,'src'));await fs.writeFile(path.join(checkout,'src','nested'),'');
 const read=()=>stackSelectionPolicy(state,'project',{projectRoot:root,githubRepo:'app'});
 assert.deepEqual(await read(),{projectId:'project',count:5,customOnly:false,checked:true});
 await fs.writeFile(path.join(checkout,'sixth'),'');
 const policy=await read();assert.equal(policy.count,6);assert.equal(policy.customOnly,true);
 assert.throws(()=>assertStackSelection(policy,'react'),/Custom Stack is required/);
 assert.doesNotThrow(()=>assertStackSelection(policy,'custom'));
 assert.doesNotThrow(()=>assertStackSelection(policy,'react',{approvedStackId:'react'}));
});
test('empty and ATGV-generated catalog checkouts do not force custom',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-stack-policy-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const checkout=path.join(root,'repository','project-react-g0');await fs.mkdir(checkout,{recursive:true});
 await fs.writeFile(path.join(checkout,'atgv.bootstrap.json'),JSON.stringify({schema:1,stacks:['react']}));
 for(let i=0;i<6;i++)await fs.writeFile(path.join(checkout,'file'+i),'');
 const policy=await stackSelectionPolicy({get:()=>checkout},'project',{projectRoot:root,githubRepo:'app'});assert.equal(policy.customOnly,false);
});
test('UI and host apply the same restriction',async()=>{
 const host=await fs.readFile(path.join(__dirname,'../src/lib/runtime/extension-runtime.js'),'utf8');
 const ui=await fs.readFile(path.join(__dirname,'../media/start.js'),'utf8');
 assert.match(host,/architectRepository\.assertStackSelection\(repositoryPolicy,id/);
 assert.match(ui,/if\(architectCustomRequired\(\)\)/);
 assert.match(ui,/customRequired&&option\.value!=='custom'/);
});
