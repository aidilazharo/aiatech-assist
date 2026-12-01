'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const src=fs.readFileSync(path.join(__dirname,'../src/ba-independent-cycle-workspace.js'),'utf8');
const overviewRows=new Function(src.slice(src.indexOf('function overviewRows('),src.indexOf('async function openWorkspace('))+'return overviewRows;')();
test('overview includes ongoing and prepared records, without exposing foreign resume or archived records',()=>{
 const row=(pageId,ownerId,extra={})=>({pageId,status:'Generate Requirements',progress:60,state:{id:'BR-'+pageId,title:'Source '+pageId,ownerId,...extra}});
 const result=overviewRows([row(1,'me'),row(2,'other',{publicationIntent:{}}),row(3,'me',{archivedAt:'date'}),row(4,'me',{transfer:{}})],'me');
 assert.deepEqual(result.map(r=>[r.pageId,r.canResume,r.prepared]),[['1',true,false],['2',false,true],['4',false,false]]);
});
