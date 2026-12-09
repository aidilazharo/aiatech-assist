'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');
const html=read('src/lib/webview/dashboard-html.js');
const ui=read('media/start.js');
const css=read('media/start.css');
const host=read('src/lib/runtime/extension-runtime.js');

function webviewHarness(){
 const nodes=new Map(),sent=[];
 const doc={activeElement:null};
 function node(id){
  if(!nodes.has(id)){
   const classes=new Set(['hidden']);
   const value={id,textContent:'',dataset:{},disabled:false,listeners:{},attributes:{},
    classList:{
     add(name){classes.add(name);},remove(name){classes.delete(name);},
     toggle(name,active){if(active)classes.add(name);else classes.delete(name);},
     contains(name){return classes.has(name);}
    },
    addEventListener(kind,callback){this.listeners[kind]=callback;},
    setAttribute(name,value){this.attributes[name]=String(value);},
    focus(){doc.activeElement=this;}
   };
   nodes.set(id,value);
  }
  return nodes.get(id);
 }
 let messageHandler=null;
 const window={addEventListener(type,cb){if(type==='message')messageHandler=cb;}};
 const start=ui.indexOf('let displayedExtensionUpgrade=null;');
 assert.ok(start>0);
 const end=ui.indexOf('// Network notifications are advisory:',start);
 assert.ok(end>start);
 const setup=new Function('$','send','window','document',ui.slice(start,end));
 setup(node,(command,values)=>sent.push({command,...values}),window,doc);
 function emit(value){assert.ok(messageHandler);messageHandler({data:value});}
 function click(id){assert.ok(node(id).listeners.click);node(id).listeners.click();}
 return {node,emit,click,sent,doc};
}
test('Upgrade offer shows relative release age instead of SHA for same-version and numeric updates',()=>{
 const x=webviewHarness(),now=Date.now(),ago=minutes=>new Date(now-minutes*60000).toISOString();
 x.emit({type:'extensionUpgradeOffer',requestId:'age-1',currentVersion:'0.1.71',version:'0.1.71.A',sameVersion:true,currentBuiltAt:ago(2*24*60+1),nextBuiltAt:ago(5),currentContentSha256:'2b4bc770',nextContentSha256:'9aa7970d'});
 assert.equal(x.node('extensionUpgradeCurrent').textContent,'v0.1.71');
 assert.equal(x.node('extensionUpgradeNext').textContent,'v0.1.71.A');
 assert.equal(x.node('extensionUpgradeCurrentAge').textContent,'Released 2 days ago');
 assert.equal(x.node('extensionUpgradeNextAge').textContent,'Released 5 minutes ago');
 assert.equal(x.node('extensionUpgradeInstall').textContent,'Update Now');
 assert.equal(x.node('extensionUpgradeDescription').textContent,'Update to the latest build for improvements and fixes.');
 x.emit({type:'extensionUpgradeOffer',requestId:'age-2',currentVersion:'0.1.71.A',version:'0.1.72',publishedAt:ago(60)});
 assert.equal(x.node('extensionUpgradeCurrentAge').textContent,'Release date unavailable');
 assert.equal(x.node('extensionUpgradeNextAge').textContent,'Released 1 hour ago');
 x.emit({type:'extensionUpgradeOffer',requestId:'age-3',sameVersion:true,publishedAt:ago(60),nextBuiltAt:'invalid'});
 assert.equal(x.node('extensionUpgradeNextAge').textContent,'Release date unavailable');
 const start=ui.indexOf('function extensionUpgradeReleaseAge('),end=ui.indexOf('function renderExtensionUpgradeInstallState(',start);
 const age=new Function(ui.slice(start,end)+';return extensionUpgradeReleaseAge;')();
 for(const [minutes,label] of [[0,'Released just now'],[1,'Released 1 minute ago'],[180,'Released 3 hours ago'],[1440,'Released yesterday'],[10080,'Released 1 week ago'],[43200,'Released 1 month ago']])assert.equal(age(ago(minutes),now),label);
 assert.equal(age(new Date(now+120000).toISOString(),now),'Release date unavailable');
 assert.match(html,/CURRENT VERSION/);assert.match(html,/LATEST VERSION/);
 assert.match(html,/Remind Me Later/);
 assert.doesNotMatch(ui.slice(ui.indexOf('let displayedExtensionUpgrade=null;'),ui.indexOf('// Network notifications are advisory:')),/currentContentSha256|nextContentSha256|atgv-upgrade-build-hash/);
 assert.match(host,/currentBuiltAt:require\('\.\.\/\.\.\/\.\.\/package\.json'\)\.atgvBuild\?\.builtAt/);
});
test('Upgrade modal stays open throughout installation and only closes after a host completed event',()=>{
 const x=webviewHarness(),id='upgrade-1';
 x.emit({type:'extensionUpgradeOffer',requestId:id,currentVersion:'0.3.87',version:'0.3.88',repository:'Acme/aia',tag:'v0.3.88-build.1'});
 assert.equal(x.node('extensionUpgradeModal').classList.contains('hidden'),false);
 assert.equal(x.node('extensionUpgradeProgress').classList.contains('hidden'),true);
 x.click('extensionUpgradeInstall');
 assert.equal(x.sent.at(-1).command,'extensionUpgradeDecision');
 assert.equal(x.sent.at(-1).action,'Install Upgrade');
 assert.equal(x.node('extensionUpgradeModal').classList.contains('hidden'),false);
 assert.equal(x.node('extensionUpgradeProgress').classList.contains('hidden'),false);
 for(const button of ['extensionUpgradeLater','extensionUpgradeInstall'])
  assert.equal(x.node(button).disabled,true,button);
 let prevented=false;
 x.node('extensionUpgradeModal').listeners.keydown({key:'Escape',preventDefault(){prevented=true;}});
 assert.equal(prevented,true);
 x.click('extensionUpgradeLater');
 assert.equal(x.node('extensionUpgradeModal').classList.contains('hidden'),false);
 x.emit({type:'extensionUpgradeProgress',requestId:'another-request',stage:'completed'});
 assert.equal(x.node('extensionUpgradeModal').classList.contains('hidden'),false);
 for(const stage of ['downloading','verifying','staging','installing']){
  x.emit({type:'extensionUpgradeProgress',requestId:id,stage,title:stage,message:'Progress '+stage});
  assert.equal(x.node('extensionUpgradeModal').classList.contains('hidden'),false);
  assert.equal(x.node('extensionUpgradeProgress').dataset.state,'installing');
 }
 x.emit({type:'extensionUpgradeProgress',requestId:id,stage:'completed',title:'Upgrade installed successfully'});
 assert.equal(x.node('extensionUpgradeModal').classList.contains('hidden'),true);
 assert.equal(x.node('extensionUpgradeModal').attributes['aria-hidden'],'true');
 assert.equal(x.sent.filter(m=>m.command==='extensionUpgradeDecision').length,1);
});
test('Failed installation remains visible with Retry; Later closes only after failure',()=>{
 const x=webviewHarness(),id='upgrade-2';
 x.emit({type:'extensionUpgradeOffer',requestId:id,version:'0.3.88'});
 x.click('extensionUpgradeInstall');
 x.emit({type:'extensionUpgradeProgress',requestId:id,stage:'failed',message:'Checksum failed'});
 assert.equal(x.node('extensionUpgradeModal').classList.contains('hidden'),false);
 assert.equal(x.node('extensionUpgradeProgress').dataset.state,'failed');
 assert.equal(x.node('extensionUpgradeInstall').textContent,'Retry Install');
 assert.equal(x.node('extensionUpgradeInstall').disabled,false);
 x.click('extensionUpgradeInstall');
 assert.deepEqual(x.sent.at(-1),{command:'extensionUpgradeRetry',requestId:id});
 assert.equal(x.node('extensionUpgradeModal').classList.contains('hidden'),false);
 x.emit({type:'extensionUpgradeProgress',requestId:id,stage:'failed',message:'Network error'});
 x.click('extensionUpgradeLater');
 assert.equal(x.node('extensionUpgradeModal').classList.contains('hidden'),true);
 assert.deepEqual(x.sent.at(-1),{command:'extensionUpgradeDecision',requestId:id,action:'Later'});
});
test('Host sends actual download, checksum, staging and install completion stages',async()=>{
 const begin=host.indexOf('// Only the host can confirm that VSIX download');
 const end=host.indexOf('async function checkExtensionRelease(',begin);
 assert.ok(begin>=0&&end>begin);
 const posted=[],reports=[];
 let completeInstall,reloads=0;
 const waitForInstall=new Promise(resolve=>{completeInstall=resolve;});
 const fakeDashboard={webview:{postMessage:async value=>{posted.push(value);return true;}}};
 const fakeUpdater={authorizedRequest:token=>{assert.equal(token,'secret-PAT');return async()=>{};},downloadVerified:async(_release,{token,onProgress})=>{
  assert.equal(token,undefined);
  for(const stage of ['downloading','verifying','staging'])await onProgress(stage);
  return '/tmp/verified.vsix';
 }};
 const fakeVscode={Uri:{file:file=>({fsPath:file})},commands:{executeCommand:async(cmd,file)=>{
  assert.equal(cmd,'workbench.extensions.installExtension');
  assert.equal(file.fsPath,'/tmp/verified.vsix');
  await waitForInstall;
 }},window:{showErrorMessage:async()=>null},env:{openExternal:async()=>{}}};
 const setup=new Function('dashboard','vscode','path','releaseUpdater','report','reloadAfterUpgrade','context','pendingExtensionUpgradeOffers','updatePreferences','crypto','require','githubIssueAccessToken','librarySourceFallback',host.slice(begin,end)+'\nreturn {performVerifiedExtensionInstall};');
 const api=setup(fakeDashboard,fakeVscode,path,fakeUpdater,x=>reports.push(x),async()=>{reloads++;},{globalStorageUri:{fsPath:'/tmp'}},new Map(),()=>({promptForUpdates:true}),{randomUUID:()=> 'upgrade-id'},()=>({version:'0.3.87'}),async()=> 'secret-PAT',require('../src/lib/updates/library-source-fallback'));
 const operation={requestId:'upgrade-id',release:{version:'0.3.88',url:'https://github.com/Acme/aia'},running:false};
 const action=api.performVerifiedExtensionInstall(operation);
 for(let i=0;i<40&&!posted.some(v=>v.stage==='installing');i++)await Promise.resolve();
 assert.ok(posted.some(v=>v.stage==='installing'),'installer must report live progress while unresolved');
 assert.equal(posted.some(v=>v.stage==='completed'),false,'do not close while VS Code installation is pending');
 assert.equal(reloads,0);
 completeInstall();await action;
 assert.deepEqual([...new Set(posted.map(v=>v.stage))],['downloading','verifying','staging','installing','completed']);
 assert.equal(reloads,1);
 assert.equal(JSON.stringify(posted).includes('secret-PAT'),false);
 assert.equal(reports.length,0);
});
test('Verified installer failures are reported to the open dialog without claiming completion',async()=>{
 const begin=host.indexOf('// Only the host can confirm that VSIX download');
 const end=host.indexOf('async function checkExtensionRelease(',begin);
 const posted=[],context={globalStorageUri:{fsPath:'/tmp'}};
 let reloads=0;
 const setup=new Function('dashboard','vscode','path','releaseUpdater','report','reloadAfterUpgrade','context','pendingExtensionUpgradeOffers','updatePreferences','crypto','require','githubIssueAccessToken','librarySourceFallback',host.slice(begin,end)+'\nreturn {performVerifiedExtensionInstall};');
 const api=setup({webview:{postMessage:async x=>{posted.push(x);return true;}}},
  {Uri:{file:x=>x},commands:{executeCommand:async()=>{throw Error('Install failed');}},window:{showErrorMessage:async()=>null},env:{openExternal:async()=>{}}},
  path,{authorizedRequest:()=>async()=>{},downloadVerified:async()=>'/tmp/verified.vsix'},()=>{},async()=>{reloads++;},context,new Map(),()=>({}),{randomUUID:()=> 'a'},()=>({version:'0.3.87'}),async()=> 'secret-PAT',require('../src/lib/updates/library-source-fallback'));
 const op={requestId:'upgrade-id',release:{url:'https://github.com/Acme/aia'},token:'token',running:false};
 await api.performVerifiedExtensionInstall(op);
 assert.equal(op.running,false);
 assert.equal(posted.at(-1).stage,'failed');
 assert.match(posted.at(-1).message,/Install failed/);
 assert.equal(posted.some(x=>x.stage==='completed'),false);
 assert.equal(reloads,0);
});
test('Readiness diagnostic download is the first action in the startup header',()=>{
 const start=html.indexOf('id="startupComputerCard"');
 const end=html.indexOf('id="startupConnectionForm"',start);
 assert.ok(start>=0&&end>start);
 const markup=html.slice(start,end);
 assert.ok(!markup.includes('id="startupUnifiedLog"'));
 const controls=html.match(/<div class="gate-header-actions">\s*<div id="startupHeaderControls"[^>]*>([\s\S]*?)<\/div>/)?.[1];
 assert.ok(controls,'startup header controls must exist');
 assert.match(controls,/^\s*<button\b[^>]*id="startupUnifiedLog"[^>]*aria-label="Download unified error log"/);
 assert.equal((html.match(/id="startupUnifiedLog"/g)||[]).length,1);
 assert.match(html,/<div id="startupFooter"[^>]*>\s*<p id="startupProceedInfo"/);
 assert.doesNotMatch(markup,/Includes installer status, verification and troubleshooting details\./);
 assert.match(css,/#startupComputerCard\{display:flex;flex-direction:column;row-gap:12px;\}/);
 assert.match(css,/#startupComputerCard>\.atgv-startup-section-title\{margin-bottom:4px;\}/);
 assert.match(read('media/atgv-mywork-ai.css'),/\.gate-top \.atgv-startup-header-controls\{[^}]*display:inline-flex;align-items:center/);
 assert.match(ui,/unifiedLogIds=\['startupUnifiedLog','gateUnifiedLog'/);
 assert.match(host,/case 'startupExportUnifiedLog':/);
});

test('update modals do not expose release repositories or release links',()=>{
 for(const id of ['extensionUpgradeSource','extensionUpgradeView','libraryUpdateSource']){
  assert.ok(!html.includes('id="'+id+'"'),id);
  assert.ok(!ui.includes("$('"+id+"')"),id);
 }
});
