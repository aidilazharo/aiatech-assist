'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const ui=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
test('hide only exact successfully published design revision, not a new or failed revision',()=>{
 const a=ui.indexOf('const uxCompletedPublications=new Map();'),b=ui.indexOf('const uxReviewPending=',a);
 assert.ok(a>=0&&b>a);
 const context={uxSelectedKey:'TC-1202',uxPipeline:{status:'approved',revisionNumber:7,reviewedAt:'review-7'}};
 vm.createContext(context);vm.runInContext(ui.slice(a,b),context);
 const receipt={published:true,jiraCompleted:true,designRevisionNumber:7,designReviewedAt:'review-7'};
 assert.equal(context.uxCurrentPublicationComplete(),false);
 context.rememberUxPublication('TC-1202',{...receipt,jiraCompleted:false});assert.equal(context.uxCurrentPublicationComplete(),false);
 context.rememberUxPublication('TC-1202',receipt);assert.equal(context.uxCurrentPublicationComplete(),true);
 context.uxSelectedKey='TC-1203';assert.equal(context.uxCurrentPublicationComplete(),false);
 context.uxSelectedKey='TC-1202';context.uxPipeline={status:'review',revisionNumber:8,reviewedAt:''};assert.equal(context.uxCurrentPublicationComplete(),false);
 context.uxPipeline={status:'approved',revisionNumber:8,reviewedAt:'review-8'};assert.equal(context.uxCurrentPublicationComplete(),false);
 context.uxPipeline={status:'approved',revisionNumber:7,reviewedAt:'different-review'};assert.equal(context.uxCurrentPublicationComplete(),false);
 assert.match(ui,/publish\.classList\.toggle\('hidden',publicationComplete\)/);
 assert.match(ui,/rememberUxPublication\(m\.key,m\.publicationReceipt\)/);
});
