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

test('document preview selects an individual completed BR instead of regenerating the document',()=>{
 const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
 const ui=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
 const start=ui.indexOf('function uxDocumentPreviewOptions('),end=ui.indexOf('function renderUxDocumentSummary(',start);
 const options=[{value:'document:Test.docx',dataset:{documentName:'Test.docx',documentSelection:'true',state:'Completed'}},{value:'TC-1',dataset:{documentName:'Test.docx',state:'Completed'}},{value:'TC-2',dataset:{documentName:'Test.docx',state:'Ready'}},{value:'TC-3',dataset:{documentName:'Other.docx',state:'Completed'}}];
 const picker={options,value:'document:Test.docx'},framework={value:'AIA'},calls=[];
 const ctx={selectedRole:'ux-designer',activeId:'project',uxDocumentSelected:'Test.docx',uxDocumentRunning:()=>false,uxPipelineBusy:false,$:id=>id==='uxSelectedTicket'?picker:framework,
 uxDocumentPreviewReturn:null,uxSelectedKey:'',uxPendingOpenKey:'',uxPipeline:null,uxDrafts:{},uxReferenceAvailable:false,uxPipelineStage:0,uxFramework:'AIA',
 showUxBuilder:()=>{},renderUxVersionInfo:()=>{},renderUxActions:()=>{},loadUxDrafts:()=>calls.push('read')};
 vm.createContext(ctx);vm.runInContext(ui.slice(start,end),ctx);
 assert.equal(ctx.openUxDocumentDesign('TC-2'),false);
 assert.equal(ctx.openUxDocumentDesign('TC-3'),false);
 assert.equal(ctx.openUxDocumentDesign('TC-1'),true);
 assert.equal(ctx.uxSelectedKey,'TC-1');assert.equal(ctx.uxPendingOpenKey,'TC-1');assert.equal(ctx.uxDocumentSelected,'');
 assert.equal(picker.value,'TC-1');assert.equal(ctx.uxDocumentPreviewReturn.document,'Test.docx');assert.deepEqual(calls,['read']);
 assert.match(ui,/preview\.addEventListener\('click',\(\)=>openUxDocumentDesign\(r\.key\)\)/);
 assert.match(ui,/if\(members\.length&&members\.length===previews\.length\)\{openUxDocumentDesign\(previews\[0\]\.value\);return;\}/);
});

const uxJira=require('../src/ux-jira-status-sync');
test('UX Jira review cannot close a task and ambiguous transitions are rejected',()=>{
 const review={id:'1',to:'In Review',statusCategory:'indeterminate'},done={id:'2',to:'Done',statusCategory:'done'};
 assert.equal(uxJira.choose([review,done],'review'),review);assert.equal(uxJira.choose([done],'review'),null);
 assert.equal(uxJira.choose([review,done],'approved'),done);assert.equal(uxJira.choose([done,{...done,id:'3'}],'approved'),null);
});
test('UX Jira sync refuses a BR root or mismatched owner',async()=>{
 const opts={entry:{key:'TC-2',roleId:'ux-designer'},rootKey:'TC-2',phase:'review',projectKey:'TC',accountId:'designer',validate:()=>true,read:async()=>({key:'TC-2',fields:{project:{key:'TC'},status:{name:'Open'},assignee:{accountId:'other'}}})};
 await assert.rejects(uxJira.sync(opts),/Verified UI\/UX task/);await assert.rejects(uxJira.sync({...opts,rootKey:'TC-1'}),/not assigned/);
});

test('verified published UX task closes without changing assignee or requiring PR merge',async()=>{
 let status={name:'In Review',statusCategory:{key:'indeterminate'}};let moved=0;
 const result=await uxJira.sync({entry:{key:'TC-2',roleId:'ux-designer'},rootKey:'TC-1',phase:'published',projectKey:'TC',accountId:'publisher',validate:()=>true,read:async()=>({key:'TC-2',fields:{project:{key:'TC'},status,updated:'revision',assignee:{accountId:'original-designer'}}}),transitions:async()=>[{id:'2',to:'Done',statusCategory:'done'}],move:async()=>{moved++;status={name:'Done',statusCategory:{key:'done'}};}});
 assert.equal(result.to,'Done');assert.equal(moved,1);
});
