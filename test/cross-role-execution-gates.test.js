'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
test('generic Jira editor checks readiness and cumulative integration before status mutations',()=>{
 const editor=fs.readFileSync(path.join(__dirname,'../src/jira-item-editor.js'),'utf8'),runtime=fs.readFileSync(path.join(__dirname,'../src/lib/runtime/extension-runtime.js'),'utf8');
 assert.ok(editor.indexOf('await beforeTransition(latest,transition)')<editor.indexOf("method:'PUT',data:{fields}"));
 assert.match(runtime,/beforeTransition:async\(issue,transition\)=>\{await require\('\.\.\/\.\.\/jira-completion-order'\)\.assertTransitionReady/);
 assert.match(runtime,/await service\.verifyIntegrated\(root,key,\{required:true\}\)/);
});
test('opening a role ticket and changing its local role steps use exact task claim',()=>{
 const runtime=fs.readFileSync(path.join(__dirname,'../src/lib/runtime/extension-runtime.js'),'utf8'),ui=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
 assert.match(runtime,/if\(msg\.start===true\).*claimTaskForRun/);assert.match(runtime,/const issue=await claimTaskForRun\(\{projectId,config,token,key,roleId:msg\.roleId\}\)/);assert.match(ui,/scopeId:item\.key,roleId:selectedRole,start:true/);
});
