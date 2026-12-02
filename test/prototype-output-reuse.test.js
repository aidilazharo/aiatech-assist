'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const output=require('../src/project-predevelopment-output'),prototype=require('../src/project-ux-prototype');
test('prototype source is saved in output and reused byte for byte',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-prototype-'));
 try{
  const record={exists:true,key:'DEMO-1',sourceStoryKey:'DEMO-1',sourceBrId:'BR-001',status:'review',revisionNumber:1,revision:'example',designFramework:'aia-qi',prototype:{screens:[{name:'Products',purpose:'List products',components:['List'],interactions:['Browse']}]},handoff:{summary:'Products'}};
  const folder=await output.savePrototype(root,record);
  assert.equal(folder,path.join(root,'artifacts','output','BR-001','prototype','DEMO-1'));
  const file=path.join(folder,'revision-1','source','src','atgv-design','demo-1','Screens.tsx');
  const bytes=await fs.readFile(file,'utf8');
  await output.savePrototype(root,{...record,status:'approved'});
  const run=await output.begin(root,'BR-001',1,[{kind:'ux-ticket',sourceTicketKey:'DEMO-1',sourceStoryKey:'DEMO-1',number:1,designFramework:'aia-qi',screens:record.prototype.screens,summary:'Products'}]);
  assert.equal(run.sources[0].files.find(f=>f.path.endsWith('Screens.tsx')).content,bytes);
  await fs.writeFile(file,'changed');
  await assert.rejects(output.begin(root,'BR-001',1,[{kind:'ux-ticket',sourceTicketKey:'DEMO-1',sourceStoryKey:'DEMO-1',number:1,designFramework:'aia-qi',screens:record.prototype.screens}]),/integrity mismatch/);
  assert.equal(prototype.folder(root),path.join(root,'artifacts','output','project-prototype'));
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
