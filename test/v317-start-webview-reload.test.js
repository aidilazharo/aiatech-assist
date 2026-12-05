'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../src/lib/runtime/extension-runtime.js'),'utf8');
const from=source.indexOf('async function start(options={})');
const until=source.indexOf('\nasync function notice(',from);
assert.ok(from>=0&&until>from);
const functionSource=source.slice(from,until);
const restartSource=source.slice(source.indexOf('async function restart(){'),source.indexOf('// Bootstrap the selected workspace'));
function fixture({warm=true,busy=false,invalid=false,existing=true}={}){
 const events=[],pending=[];
 let serial=0;
 const webview={postMessage:async message=>{events.push(['send',message.type]);return true;},set html(value){events.push(['html',value]);},get html(){return undefined;},onDidReceiveMessage:()=>events.push(['listener'])};
 const panel={webview,reveal:()=>events.push(['reveal']),onDidDispose:()=>{}};
 const env={
  ready:Promise.resolve(),vscode:{ViewColumn:{One:1},Uri:{joinPath:()=>({}),file:()=>({})},commands:{executeCommand:async name=>events.push(['command',name])},window:{createWebviewPanel:()=>panel}},
  dashboard:existing?panel:undefined,
  require(name){assert.equal(name,'../../ba-independent-cycle-workspace');return {closeDashboardWorkspace(target){assert.equal(target,panel);events.push(['close-workspace']);}};},
  validateStartupFolder:async()=>{if(invalid)throw Error('unsafe folder');},
  hasActiveProjectProcess:()=>busy,uiInformation:async()=>events.push(['busy']),
  focusAtgvWorkspace:async()=>events.push(['focus']),
  bootstrapStartupWorkspace:()=>{events.push(['bootstrap']);return warm?new Promise(resolve=>pending.push(resolve)):Promise.resolve();},
  catalogVendorLibraries:{cached:async()=>warm?{dir:'/verified'}:null},
  prepareVendorAssets:async()=>events.push(['prepare']),installedVendorAssets:null,
  context:{extensionUri:{},globalStorageUri:{fsPath:'/storage'},workspaceState:{update:async(k,v)=>events.push(['marker',k,v])}},
  openingGeneration:0,openingFlow:{reset:()=>{}},openingOffline:false,
  discoveredSpaces:[],discoveredJiraProjects:[],approvedJiraPreviewRevision:null,approvedJiraPreviewBinding:null,
  activationEpoch:0,activeProject:busy?{id:'demo'}:null,store:null,tree:{refresh:()=>{}},
  startupSequence:0,startupScan:null,startupReadinessSequence:0,startupSessionId:0,modelStatusPoll:null,
  html:()=>'<html>ATGV fresh '+(++serial)+'</html>',
  finishManualProjectDiscovery:async seq=>events.push(['manual-list',seq]),
  startupSessionVerified:false,startupVerifiedSignature:'',report:()=>{},
  librarySourceFallback:{safeMessage:e=>e.message}
 };
 vm.createContext(env);vm.runInContext(functionSource+'\n'+restartSource,env);
 return {env,events,pending};
}
test('cached Start and Restart render fresh HTML without waiting for workspace bootstrap or closing editors',async()=>{
 const {env,events,pending}=fixture();
 await env.start();await env.restart();
 assert.deepEqual(events.filter(([name])=>['html','bootstrap'].includes(name)).map(([name])=>name),['html','bootstrap','html','bootstrap']);
 assert.equal(events.filter(([name])=>name==='prepare').length,0);
 assert.equal(events.filter(([name])=>name==='command').length,0);
 assert.deepEqual(events.filter(([name])=>name==='html').map(x=>x[1]),['<html>ATGV fresh 1</html>','<html>ATGV fresh 2</html>']);
 assert.equal(pending.length,2);pending.forEach(resolve=>resolve());
});
test('cold startup verifies and prepares vendor assets before rendering',async()=>{
 const {env,events}=fixture({warm:false,existing:false});await env.start();
 assert.deepEqual(events.filter(([name])=>['bootstrap','prepare','listener','html'].includes(name)).map(([name])=>name),['bootstrap','prepare','listener','html']);
});
test('unsafe folders and active project operations are not reset',async()=>{
 const invalid=fixture({invalid:true});await assert.rejects(invalid.env.start(),/unsafe folder/);assert.equal(invalid.events.length,0);
 const busy=fixture({busy:true});await busy.env.restart();assert.deepEqual(busy.events.map(x=>x[0]),['reveal','busy']);
 assert.equal(busy.env.activeProject.id,'demo');
});
test('only the upgrade-specific restart requests a VS Code reload',async()=>{
 const {env,events}=fixture();await env.reloadAfterUpgrade();
 assert.deepEqual(events,[['marker','atgvAssist.restartAfterWindowReload',true],['command','workbench.action.reloadWindow']]);
});
test('new ATGV webview panel is created with fresh HTML and one message handler',()=>{
 assert.match(functionSource,/dashboard=vscode\.window\.createWebviewPanel\(/);
 assert.match(functionSource,/dashboard\.webview\.html=html\(dashboard\.webview\)/);
 assert.equal((functionSource.match(/dashboard\.webview\.onDidReceiveMessage\(/g)||[]).length,1);
});
