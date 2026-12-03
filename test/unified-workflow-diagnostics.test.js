'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),vm=require('node:vm');
const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
const diag=require('../src/lib/startup-diagnostics');
test('workflow metadata and installed build identity survive export without credential disclosure',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'atgv-diag-'));
 try{
 await diag.append(root,{stage:'sdlc-workflow',tool:'uxPipelineGenerate',phase:'output-saved',status:'complete',roleId:'ux-designer',brId:'BR-001',jiraKey:'TC-1',operationId:'op-1',durationMs:15,itemCount:2,outputPath:'artifacts/output/BR-001',detail:'token="supersecret" sk-abcdefghijklmnopqrstuvwxyz'});
 const report=await diag.report(root);for(const value of ['sourceSha:','buildContentSha256:','phase: output-saved','operationId: op-1','durationMs: 15','outputPath: artifacts/output/BR-001'])assert.ok(report.includes(value),value);
 assert.doesNotMatch(report,/supersecret|sk-abcdefghijklmnopqrstuvwxyz/);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('host traces local cache, remote inventory, UX output and developer failures',()=>{
 const host=read('src/lib/runtime/extension-runtime.js');
 for(const phase of ['sqlite-projection','jira-project-scan','selected-br-verification','design-source','output-saved','dropdown-delivered'])assert.ok(host.includes(phase),phase);
 assert.match(host,/runTrace\('failure'/);assert.match(host,/trace\('finish'/);
});
test('unverified BR progress is hidden rather than indeterminate',()=>{
 const source=read('media/start.js'),nodes={bar:{},barText:{},barWrap:{classList:{contains:()=>false}}};
 const ctx={ $:id=>nodes[id],uxTicketState:row=>row.status };
 vm.runInNewContext(source.slice(source.indexOf('function renderSharedBrProgress('),source.indexOf('function roleBrReady('))+'\nrenderSharedBrProgress("bar",null,[],false);',ctx);
 assert.equal(nodes.barWrap.hidden,true);assert.equal(nodes.bar.value,0);
 vm.runInNewContext(source.slice(source.indexOf('function renderSharedBrProgress('),source.indexOf('function roleBrReady('))+'\nrenderSharedBrProgress("bar",{roleScopes:{ux:{keys:["TC-1"]}}},[{key:"TC-1",roleMappingVerified:true,status:"Completed"}],false);',ctx);
 assert.equal(nodes.barWrap.hidden,false);assert.equal(nodes.bar.value,100);
});
