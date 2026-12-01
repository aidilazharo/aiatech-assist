'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {ProjectRegistry}=require('../src/projects');
const sync=require('../src/connected-sync-store');
const cache=require('../src/my-work-roster-cache');
test('SQLite roster survives reopen, rejects partial membership and isolates credentials and projects',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-roster-cache-'));
 try{
  await fs.mkdir(path.join(root,'.atgv'));
  await fs.writeFile(path.join(root,'.atgv','atgv.workspace.json'),JSON.stringify({schema:1,managedBy:'aia-my.atgv-aiatech-assist'}));
  let registry=new ProjectRegistry(root);
  await registry.create({id:'demo',name:'Demo'});await registry.create({id:'other',name:'Other'});
  const key=sync.fingerprint('account-a'),other=sync.fingerprint('account-b');
  const rows=[{id:'a',name:'Test User',roles:['Developer'],tasks:'TC-1 (Done)',atgvVersion:'0.1.67'}];
  assert.equal(cache.save(registry,'demo',key,{rows,spaceKey:'TC'}),true);
  registry=new ProjectRegistry(root);
  assert.deepEqual(cache.read(registry,'demo',key).value.rows,rows);
  assert.equal(cache.save(registry,'demo',key,{rows:[],registryWarning:'Database unavailable'}),false);
  assert.deepEqual(cache.read(registry,'demo',key).value.rows,rows);
  cache.save(registry,'demo',key,{rows:[{id:'a',name:'Test User',tasks:'Unavailable',atgvVersion:''}],assignmentWarning:'Offline Jira',versionWarning:'Offline versions'});
  assert.equal(cache.read(registry,'demo',key).value.rows[0].tasks,'TC-1 (Done)');
  assert.equal(cache.read(registry,'demo',key).value.rows[0].atgvVersion,'0.1.67');
  assert.equal(cache.read(registry,'demo',other),null);assert.equal(cache.read(registry,'other',key),null);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
