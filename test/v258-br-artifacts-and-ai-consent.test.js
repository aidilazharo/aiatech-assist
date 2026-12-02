'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.join(__dirname,'..');const host=fs.readFileSync(path.join(root,'test/generated/extension-source.txt'),'utf8');const ui=fs.readFileSync(path.join(root,'media/start.js'),'utf8');const css=fs.readFileSync(path.join(root,'media/start.css'),'utf8');
const region=host.slice(host.indexOf('<section id="developerTaskDashboard"'),host.indexOf('<section id="uxDesignWorkspace"'));
test('an explicit user AI action sends the scoped prompt without separate AI transmission dialog',async()=>{
 const a=host.indexOf('async function askAiSendConsent('),b=host.indexOf('\nlet developerBrRun=',a);assert.ok(a>0&&b>a);
 const src=host.slice(a,b);
 assert.doesNotMatch(src,/postMessage|uiWarning|askHostDialog/);
 const mod={};vm.runInNewContext(src+'\nthis.answer=askAiSendConsent',mod);
 assert.equal(await mod.answer('Scoped prompt'),true);
 assert.equal(await mod.answer('Prompt',{signal:{aborted:true}}),false);
 assert.doesNotMatch(host,/const proceed=await uiWarning\(`Generate, test, build and launch approved/);
 assert.match(host,/const yes=await uiWarning\(`Publish evidence for/);
});
test('Implementation Artifacts is removed from visible tabs while supporting saved draft code remains available',()=>{
 for(const name of ['code','tests','logs','server'])assert.match(region,new RegExp('data-developer-br-tab="'+name+'"'));
 assert.doesNotMatch(region,/data-developer-br-tab="artifacts"/);
 const beginning=region.indexOf('id="developerBrArtifactsPanel"'),editor=region.indexOf('id="developerArtifactViewer"'),manual=region.indexOf('id="developerManualTickets"');
 assert.ok(beginning>0&&beginning<editor&&editor<manual);
 assert.match(region,/<div id="developerBrAutoArtifacts"/);
 assert.match(ui,/function renderDeveloperBrArtifacts\(\)/);
 assert.match(ui,/developerBrTab==='artifacts'/);
 assert.match(css,/developer-br-auto-artifacts/);
});
test('Complete Delivery is outside hidden legacy panel, with only BR-correlated Jira issue selector',()=>{
 const delivery=region.indexOf('id="developerDeliveryPanel"'),legacy=region.indexOf('id="developerManualTickets"');
 assert.ok(delivery>0&&legacy>delivery);
 assert.match(region,/id="developerBrJiraSelect"/);
 assert.doesNotMatch(region,/Manual Jira task tools &amp; delivery evidence/);
 assert.match(region,/id="developerManualTickets" class="hidden" aria-hidden="true"/);
 assert.match(ui,/function matchingDeveloperBrTickets\(\)/);
 assert.match(ui,/developerAssignedMine\.filter/);
 const sync=ui.slice(ui.indexOf('function syncDeveloperBrJira()'),ui.indexOf("$('developerBrJiraSelect').addEventListener('change'"));
 assert.match(sync,/const keep=linked\.some\(item=>item\.key===developerSelectedTicket\)\?developerSelectedTicket:'';/);
 assert.match(sync,/const selected=keep\|\|linked\[0\]\?\.key\|\|'';/);
 assert.match(sync,/select\.value=selected;select\.disabled=!linked\.length\|\|developerBrBusy/);
 assert.match(ui,/const ready=linked&&developerBrDone&&!developerBrPreviewOnly&&!developerBrBusy/);
 assert.match(ui,/if\(!developerBrDone\|\|!developerSelectedTicket\|\|developerDeliveryBusy\|\|developerArtifactDirty\)return;/);
 assert.match(host,/case 'developerDeliveryComplete'/);
});
test('BR matching requires the exact BR, Developer role and verified completion order',()=>{
 const start=ui.indexOf('function matchingDeveloperBrTickets(){'),end=ui.indexOf('function syncDeveloperBrJira()',start);
 const status=ui.indexOf('function uxTicketState(');
 const snippet=ui.slice(status,ui.indexOf('\n}',status)+2)+'\n'+ui.slice(start,end);
 const ctx={developerBrSelected:'BR-007',developerAssignedMine:[
  {key:'TC-1',brRoot:false,taskRole:'software-developer',brId:'BR-007',completionBlocked:false},
  {key:'TC-2',brRoot:false,taskRole:'software-developer',brId:'BR-0071',completionBlocked:false},
  {key:'TC-3',brRoot:true,brId:'BR-007',completionBlocked:false},
  {key:'TC-4',brRoot:false,taskRole:'software-developer',brId:'BR-008',completionBlocked:false},
  {key:'TC-5',brRoot:false,taskRole:'ux-designer',brId:'BR-007',completionBlocked:false},
  {key:'TC-6',brRoot:false,taskRole:'uat-tester',brId:'BR-007',completionBlocked:false},
  {key:'TC-7',brRoot:false,brId:'BR-007',completionBlocked:false},
  {key:'TC-8',brRoot:false,taskRole:'software-developer',brId:'BR-007',completionBlocked:false,completionOrder:'BR-007-A3'},
  {key:'TC-9',brRoot:false,taskRole:'software-developer',brId:'BR-007',completionBlocked:true},
  {key:'TC-10',brRoot:false,taskRole:'software-developer',brId:'BR-007'},
  {key:'TC-11',taskRole:'software-developer',brId:'BR-007',completionBlocked:false,statusCategory:'done'},
  {key:'TC-12',taskRole:'software-developer',brId:'BR-007',completionBlocked:false,status:'Cancelled'}
 ]};
 vm.runInNewContext(snippet+'\nthis.matches=matchingDeveloperBrTickets()',ctx);
 assert.deepEqual([...ctx.matches.map(x=>x.key)],['TC-1','TC-8']);
 ctx.developerBrSelected='';vm.runInNewContext(snippet+'\nthis.matches=matchingDeveloperBrTickets()',ctx);
 assert.equal(ctx.matches.length,0);
 assert.doesNotMatch(ui,/if\(mine\.length\)selectDeveloperTicket\(mine\[0\]\.key\)/);
});
