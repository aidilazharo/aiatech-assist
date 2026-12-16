'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../src/lib/runtime/extension-runtime.js'),'utf8');
const body=source.slice(source.indexOf('async function installationStartup(){'),source.indexOf('\nfunction activate(ctx){'));
test('external VSIX activation starts ATGV once without another reload or closing dirty editors',async()=>{
 const map=new Map(),ws=new Map(),calls=[],logs=[];
 const state=m=>({get:(k,f)=>m.has(k)?m.get(k):f,update:async(k,v)=>v===undefined?m.delete(k):m.set(k,v)});
 const context={extensionUri:{fsPath:'/extension'},globalState:state(map),workspaceState:state(ws)};
 const startup=new Function('ready','vscode','context','developerSourceEditor','installationSignature','lifecycleAction','validateStartupFolder','start','report','require',body+';return installationStartup;')(
  Promise.resolve(),{workspace:{textDocuments:[{isDirty:true}]}},context,{isDevelopment:()=>false},async()=> 'new-build',require('../src/bootstrap').lifecycleAction,async()=>{},async o=>calls.push(o),m=>logs.push(m),()=>({version:'0.1.77',atgvBuild:{sourceSha:'fixture'}}));
 await startup();await startup();
 assert.deepEqual(calls,[{skipReload:true}]);assert.equal(map.get('atgvAssist.installationSignature'),'new-build');
 assert.match(logs.join(' '),/startup completed/);
 assert.doesNotMatch(body,/workbench\.action\.(reloadWindow|closeAllEditors)/);
});
