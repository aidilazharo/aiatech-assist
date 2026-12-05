'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../src/lib/runtime/extension-runtime.js'),'utf8');
const start=source.indexOf("      case 'startupReadiness':{"),end=source.indexOf("      case 'startupSetupCopilot':{",start);
assert.ok(start>=0&&end>start);
const block=source.slice(start,end);
function fixture(saved=new Map()){
 const messages=[],calls={scan:0,permissions:0};let fail=false,hold=null;
 const state={get:key=>saved.get(key),update:async(key,val)=>saved.set(key,val)};
 const workspace={uri:{fsPath:'/workspace',toString:()=> 'file:///workspace'}};
 const context={workspaceState:state,globalState:state,globalStorageUri:{fsPath:'/storage'},extensionUri:{fsPath:'/extension'}};
 const env={context,process:{platform:'linux'},getWorkspace:()=>workspace,vscode:{env:{},workspace:{isTrusted:true,workspaceFolders:[],fs:{}}},dashboard:{webview:{postMessage:async msg=>messages.push(msg)}},registry:null,path,STARTUP_PREREQUISITES_KEY:'proof',
  startupPermissions:{check:async()=>{calls.permissions++;return {ok:true,checks:[{id:'workspace',ok:true}]};}},
  startupReadiness:{TOOLS:{node:{}},check:async()=>{calls.scan++;if(hold)await hold;if(fail)throw Error('Scan unavailable');return {stacks:[{ready:false}],catalog:{available:true},tools:{},checkedAt:'2026-12-05'};}},
  startupStackCatalog:()=>{},copilotRepairSdk:{installed:async()=>true,compatibleNode:()=>true,VERSION:'1'},recordStartupDiagnostic:async()=>{},report:()=>{}};
 const create=new Function(...Object.keys(env),'let startupReadinessSequence=0;const startupReadinessPending=new Map();return async msg=>{switch(msg.command){'+block+'}};');
 const run=create(...Object.values(env));
 return {messages,calls,saved,run,fail(){fail=true;},hold(){let release;hold=new Promise(resolve=>{release=resolve;});return release;}};
}
test('first scan persists readiness and permissions, later startup restores without probing',async()=>{
 const f=fixture();await f.run({command:'startupReadiness'});
 assert.equal(f.calls.scan,1);assert.equal(f.calls.permissions,1);
 assert.equal(f.messages.at(-1).value.stacks[0].ready,false);
 const reopened=fixture(f.saved);await reopened.run({command:'startupReadiness'});
 assert.equal(reopened.calls.scan,0);assert.equal(reopened.calls.permissions,0);
 assert.equal(reopened.messages.at(-1).cached,true);
 assert.ok(reopened.messages.some(m=>m.type==='startupPermissionsResult'));
 await reopened.run({command:'startupReadiness',force:true});
 assert.equal(reopened.calls.scan,1);assert.equal(reopened.calls.permissions,1);
});
test('failed first scan stays saved until explicit Rerun',async()=>{
 const f=fixture();f.fail();await f.run({command:'startupReadiness'});
 const reopened=fixture(f.saved);await reopened.run({command:'startupReadiness'});
 assert.equal(reopened.calls.scan,0);assert.equal(reopened.messages.at(-1).error,'Scan unavailable');
 await reopened.run({command:'startupReadiness',force:true});
 assert.equal(reopened.calls.scan,1);assert.ok(reopened.messages.at(-1).value);
});
test('reopening during explicit Rerun joins the current scan, not stale cache',async()=>{
 const f=fixture();await f.run({command:'startupReadiness'});
 const release=f.hold();
 const rerun=f.run({command:'startupReadiness',force:true});
 const reopen=f.run({command:'startupReadiness'});
 release();await Promise.all([rerun,reopen]);
 assert.equal(f.calls.scan,2);assert.equal(f.calls.permissions,2);
 assert.ok(f.messages.at(-1).value);assert.notEqual(f.messages.at(-1).cached,true);
});
