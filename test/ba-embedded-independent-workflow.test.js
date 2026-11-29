'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createBRWebview,closeDashboardWorkspace}=require('../src/ba-independent-cycle-workspace');
const fs=require('node:fs'),path=require('node:path');
test('independent BR uses existing dashboard and rejects stale or wrong project responses',async()=>{
 const messages=[],listeners=new Set(),disposals=new Set();
 const panel={webview:{postMessage:async m=>{messages.push(m);return true;},onDidReceiveMessage(fn){listeners.add(fn);return {dispose:()=>listeners.delete(fn)};}},onDidDispose(fn){disposals.add(fn);return {dispose:()=>disposals.delete(fn)};}};
 const ui=createBRWebview(panel,'project-a',()=> 'session-a');
 const result=ui.pick([{label:'Map source',action:'map'}],'Discovery',{workflow:{stage:1}});
 const m=messages[0];assert.equal(m.type,'atgvIndependentBRState');assert.equal(m.workflow.stage,1);
 const send=(extra)=>{for(const fn of listeners)fn({type:'atgvIndependentBRAnswer',session:m.session,projectId:m.projectId,id:m.id,value:0,...extra});};
 send({projectId:'project-b'});send({id:99});send({value:5});send({});
 assert.equal((await result).action,'map');
 const pending=ui.input('Answer','',30);closeDashboardWorkspace(panel);assert.equal(await pending,undefined);assert.equal(ui.closed,true);assert.equal(listeners.size,0);
});
test('independent workflow has no separate panel and is embedded in the BA page',()=>{
 const root=path.join(__dirname,'..');
 const host=fs.readFileSync(path.join(root,'src/ba-independent-cycle-workspace.js'),'utf8');
 const runtime=fs.readFileSync(path.join(root,'src/lib/runtime/extension-runtime.js'),'utf8');
 const ui=fs.readFileSync(path.join(root,'media/start.js'),'utf8');
 assert.doesNotMatch(host,/createWebviewPanel\(/);assert.match(runtime,/dashboardPanel:dashboard/);
 assert.match(ui,/page\.dataset\.independentBr='true'/);assert.match(ui,/section\('Discovery','12 questions'/);
});
