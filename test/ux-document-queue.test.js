'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {status}=require('../src/ux-document-queue'),{execute}=require('../src/developer-document-queue');
const row={brId:'BR-026',hash:'current'};
const design={exists:true,status:'review',sourceBrId:'BR-026',sourceBRHashScope:'br-v1',sourceBRHash:'current',designReferenceHash:'ref',flow:{nodes:[{}]},prototype:{screens:[{}]},wireframeRevision:'wire',mockupRevision:'mock',handoff:{}};
test('document design completion is generation, not approval',()=>{
 assert.equal(status(design,row,'ref'),'Completed');
 assert.equal(status({...design,status:'approved'},row,'ref'),'Completed');
 assert.equal(status({...design,status:'rejected'},row,'ref'),'Ready');
 assert.equal(status({exists:false},row,'ref'),'Ready');
 assert.equal(status({...design,sourceBRHash:'old'},row,'ref'),'Error');
 assert.equal(status(design,row,'changed-ref'),'Error');
 assert.equal(status({...design,wireframeRevision:''},row,'ref'),'Error');
});
test('document UI/UX queue skips completed, generates sequentially and stops on failure',async()=>{
 const queue={rows:[{brId:'BR-026',status:'Completed'},{brId:'BR-027',status:'Ready'},{brId:'BR-028',status:'Ready'},{brId:'BR-029',status:'Ready'}]};
 const calls=[];assert.equal(await execute(queue,{run:async r=>{calls.push(r.brId);return r.brId==='BR-027'?{status:'complete'}:{status:'failed',error:'Invalid wireframe'};}}),'Paused');
 assert.deepEqual(calls,['BR-027','BR-028']);
 assert.deepEqual(queue.rows.map(r=>r.status),['Completed','Completed','Error','Ready']);
});
