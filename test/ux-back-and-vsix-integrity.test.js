'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm');
const {verify}=require('../scripts/verify-vsix-runtime-files');
test('back from individual and document design previews opens role workspace, never AI chat',()=>{
 const ui=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
 const start=ui.indexOf("$('uxBackToBuilder').addEventListener('click'"),end=ui.indexOf("$('uxPublishDesign').addEventListener('click'",start);
 assert.ok(start>=0&&end>start);
 for(const documentPreview of [false,true]){
  let click;const routes=[],picker={options:[{value:'document:Test.docx'}],value:'TC-1'};
  const context={view:'uxPreview',activeId:'project',uxSelectedKey:'TC-1',uxDocumentSelected:'',uxDocumentPreviewReturn:documentPreview?{projectId:'project',key:'TC-1',document:'Test.docx'}:null,uxPendingOpenKey:'',uxPipeline:{},uxDrafts:{},uxReferenceAvailable:false,uxPipelineStage:0,
  $:id=>id==='uxBackToBuilder'?{addEventListener:(_,fn)=>{click=fn;}}:picker,navigate:route=>routes.push(route),showUxBuilder:()=>{},renderUxVersionInfo:()=>{},renderUxActions:()=>{},setUxStatus:()=>{}};
  vm.runInNewContext(ui.slice(start,end),context);click();assert.deepEqual(routes,['role-workspace']);
  if(documentPreview)assert.equal(picker.value,'document:Test.docx');
 }
});
test('extracted VSIX rejects missing lazy native mockup module and resolves complete package',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'atgv-vsix-runtime-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const source=path.join(dir,'source'),pack=path.join(dir,'package');
 for(const root of [source,pack]){
  fs.mkdirSync(path.join(root,'src'),{recursive:true});
  fs.writeFileSync(path.join(root,'src','ux-ticket-designs.js'),"function preview(){return require('./ux-native-mockup');}");
 }
 fs.writeFileSync(path.join(source,'src','ux-native-mockup.js'),'module.exports={}');
 assert.throws(()=>verify(source,pack),/VSIX runtime file missing.*ux-native-mockup/);
 fs.copyFileSync(path.join(source,'src','ux-native-mockup.js'),path.join(pack,'src','ux-native-mockup.js'));
 assert.equal(verify(source,pack),2);
 fs.writeFileSync(path.join(pack,'src','ux-native-mockup.js'),"require('./missing')");
 assert.throws(()=>verify(source,pack),/VSIX runtime dependency missing/);
});
