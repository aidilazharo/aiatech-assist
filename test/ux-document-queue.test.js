'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {status,members}=require('../src/ux-document-queue'),{execute}=require('../src/developer-document-queue');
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
test('document UI/UX queue skips completed and continues after individual failures',async()=>{
 const queue={rows:[{brId:'BR-026',status:'Completed'},{brId:'BR-027',status:'Ready'},{brId:'BR-028',status:'Ready'},{brId:'BR-029',status:'Ready'}]};
 const calls=[];assert.equal(await execute(queue,{run:async r=>{calls.push(r.brId);return r.brId==='BR-027'?{status:'complete'}:{status:'failed',error:'Invalid wireframe'};}}),'Completed with errors');
 assert.deepEqual(calls,['BR-027','BR-028','BR-029']);
 assert.deepEqual(queue.rows.map(r=>r.status),['Completed','Completed','Error','Error']);
});


test('document design membership includes only BRs with linked UI/UX tasks and does not require unrelated snapshots',()=>{
 const root=(key,brId)=>({key,brId,type:'Epic',summary:brId,sourceDocument:{name:'Flow.pdf',digests:['source']},priority:'Medium'});
 const rows=[root('TC-1','BR-030'),root('TC-2','BR-031'),root('TC-3','BR-032'),{key:'TC-4',type:'Task',parentKey:'TC-1',labels:['atgv-role-ux-designer']},{key:'TC-5',type:'Task',parentKey:'TC-2',labels:['atgv-role-software-developer']},{key:'TC-6',type:'Task',parentKey:'TC-3',labels:['atgv-role-ux-designer']}];
 const register={brs:[{id:'BR-030',approvedRevision:1,approvedContent:{title:'Design feature'}}]};
 const order={project:r=>r,directDependencies:()=>[]};
 const selected=members(register,rows,'Flow.pdf',order);
 assert.deepEqual(selected.map(r=>r.brId),['BR-030','BR-032']);
 assert.equal(selected[1].revision,null);
 assert.throws(()=>members(register,rows,'Other.pdf',order),/No Business Requirements with linked UI\/UX tasks/);
});
