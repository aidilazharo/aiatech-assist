'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {ProjectRegistry}=require('../src/projects');
const cache=require('../src/project-read-cache');
const sync=require('../src/connected-sync-store');
test('remote view snapshots survive project reopen and do not cross account or project boundaries',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-remote-view-'));
 try{
  await fs.mkdir(path.join(root,'.atgv'));
  await fs.writeFile(path.join(root,'.atgv','atgv.workspace.json'),JSON.stringify({schema:1,managedBy:'aia-my.atgv-aiatech-assist'}));
  let registry=new ProjectRegistry(root);
  await registry.create({id:'demo',name:'Demo'});await registry.create({id:'other',name:'Other'});
  const binding=sync.fingerprint('account-a'),other=sync.fingerprint('account-b'),scope='jira-detail-tc-1';
  const value=cache.readOnlyIssue({key:'TC-1',summary:'Issue',coreEditable:{summary:true},editors:[{id:'summary'}],transitions:[{id:'1'}]});
  cache.save(registry,'demo',{scope,binding,value,now:100});
  cache.save(registry,'demo',{scope,binding,value:{key:'older'},now:99});
  registry=new ProjectRegistry(root);
  assert.deepEqual(cache.read(registry,'demo',{scope,binding}).value,value);
  assert.equal(cache.read(registry,'other',{scope,binding}),null);
  assert.equal(cache.read(registry,'demo',{scope,binding:other}),null);
  assert.deepEqual(value.transitions,[]);assert.deepEqual(value.editors,[]);assert.equal(value.coreEditable.summary,false);
  cache.save(registry,'demo',{scope:'shared-stack-status',binding,value:null});
  assert.equal(cache.read(registry,'demo',{scope:'shared-stack-status',binding}).value,null);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
