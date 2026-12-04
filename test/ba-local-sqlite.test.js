'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const local=require('../src/ba-local-sqlite');
async function fixture(fn){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-ba-sqlite-'));
 try{
  const project=path.join(root,'projects','example');
  await fs.mkdir(project,{recursive:true});await fs.mkdir(path.join(root,'.atgv'));
  await fs.writeFile(path.join(root,'.atgv','atgv.workspace.json'),JSON.stringify({managedBy:'aia-my.atgv-aiatech-assist'}));
  await fs.writeFile(path.join(project,'atgv.project.json'),JSON.stringify({id:'example'}));
  await fn(project);
 }finally{await fs.rm(root,{recursive:true,force:true});}
}
test('private local checkpoints survive reopening and isolate owners',()=>fixture(async root=>{
 assert.equal(local.put(root,['owner-a','cycle'],'generation',{done:[1]}),true);
 assert.deepEqual(local.get(root,['owner-a','cycle'],'generation'),{done:[1]});
 assert.equal(local.get(root,['owner-b','cycle'],'generation'),null);
}));
test('source bytes persist and verify against source digest',()=>fixture(async root=>{
 const bytes=Buffer.from('approved document'),digest=crypto.createHash('sha256').update(bytes).digest('hex');
 local.saveSource(root,['owner','cycle'],digest,'source.pdf',bytes);
 assert.deepEqual(local.source(root,['owner','cycle'],digest),bytes);
 assert.throws(()=>local.saveSource(root,['owner','cycle'],digest,'source.pdf',Buffer.from('different')),/checksum/);
}));
test('local issue hierarchy has stable IDs and nullable Jira mappings before publishing',()=>fixture(async root=>{
 const scope=['owner','cycle'],plan={binding:'plan-1',items:[{path:'BR-1',kind:'Epic',marker:'root',parent:null},{path:'BR-1/F-1',kind:'Feature',marker:'child',parent:'BR-1'}]};
 const row={revision:1,state:{}};
 local.savePlan(root,scope,row,plan);
 const pending=local.queue(root,scope,plan.binding);
 assert.equal(pending.length,2);assert.equal(pending[0].jira_key,null);assert.equal(pending[1].parent_local_id,pending[0].local_id);
 row.state.publicationJournal={items:[{path:'BR-1',status:'confirmed',key:'TC-1'},{path:'BR-1/F-1',status:'in-flight',observedKey:'TC-2',attemptId:'attempt'}]};
 local.savePlan(root,scope,row,plan);
 const confirmed=local.queue(root,scope,plan.binding);
 assert.equal(confirmed[0].local_id,pending[0].local_id);assert.equal(confirmed[0].jira_key,'TC-1');assert.equal(confirmed[1].observed_key,'TC-2');assert.equal(confirmed[1].status,'in-flight');
}));
