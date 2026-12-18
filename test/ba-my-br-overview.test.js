'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {rowsForDisplay,exactRow,removed,removeLocally}=require('../src/ba-my-br-overview');
const row=(id,extra={})=>({id:'BR-'+id,pageId:String(id),mine:true,revision:2,canDelete:true,...extra});
test('My BRs shows only owned rows, even when another BA published a BR',()=>{
 const rows=[row(1),row(2,{mine:false,publicationComplete:true}),row(3,{mine:undefined}),row(4,{publicationComplete:true})];
 assert.deepEqual(rowsForDisplay(rows).map(x=>[x.id,x.localOnly]),[['BR-1',false],['BR-4',false]]);
});
test('stale, remote-unavailable, local Epic, and cached rows get local removal only',()=>{
 const rows=[row(1,{canDelete:false,status:'Decision draft recovery required'}),row(2,{unverified:true,publicationComplete:true}),row(3,{pageId:'epic:identifier',canDelete:false}),row(4)];
 assert.deepEqual(rowsForDisplay(rows).map(r=>[r.canDelete,r.localOnly]),[[true,true],[true,true],[true,true],[true,false]]);
 assert.ok(rowsForDisplay(rows,{cached:true}).every(r=>r.canDelete&&r.localOnly));
});
test('host lookup fails closed on foreign rows, old revisions, and mismatched IDs',()=>{
 const rows=[row(1),row(2,{mine:false})];
 assert.equal(exactRow(rows,row(1)),rows[0]);
 assert.throws(()=>exactRow(rows,row(2)),/Refresh/);
 assert.throws(()=>exactRow(rows,row(1,{revision:1})),/Refresh/);
 assert.throws(()=>exactRow(rows,row(1,{id:'BR-2'})),/Refresh/);
});
test('SQLite removal survives refresh without altering the records and only affects this credential and project',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-my-brs-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 await fs.mkdir(path.join(dir,'.atgv'));
 await fs.writeFile(path.join(dir,'.atgv','atgv.workspace.json'),JSON.stringify({managedBy:'aia-my.atgv-aiatech-assist'}));
 async function project(id){
  const root=path.join(dir,'projects',id);await fs.mkdir(root,{recursive:true});
  await fs.writeFile(path.join(root,'atgv.project.json'),JSON.stringify({id}));
  return root;
 }
 const root=await project('example'),other=await project('another');
 const original=[row(1,{unverified:true}),row(2),row(3,{unverified:true})],view=rowsForDisplay(original);
 assert.throws(()=>removeLocally(root,'account-a',view[1]),/displayed My BR/);
 assert.throws(()=>removeLocally(root,'account-a',{...view[0],mine:false}),/displayed My BR/);
 removeLocally(root,'account-a',view[0]);removeLocally(root,'account-a',view[2]);
 const refreshed=[row(1,{revision:4}),row(2),row(3),row(1,{id:'other-id'})];
 assert.deepEqual(rowsForDisplay(refreshed,{removed:removed(root,'account-a')}).map(x=>x.id),['BR-2','other-id']);
 assert.deepEqual(removed(root,'account-b'),[]);
 assert.deepEqual(removed(other,'account-a'),[]);
 assert.equal(original[0].unverified,true);
});
