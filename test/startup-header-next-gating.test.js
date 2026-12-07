'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const read=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');
const ui=read('media/start.js'),html=read('src/lib/webview/dashboard-html.js');
const segment=(a,b)=>{const start=ui.indexOf(a),end=ui.indexOf(b,start);assert.ok(start>=0&&end>start);return ui.slice(start,end);};
function fixture(){
 const nodes=new Map(),sent=[];
 const $=id=>{if(!nodes.has(id)){const classes=new Set(),attrs={};nodes.set(id,{id,disabled:false,textContent:'',classList:{toggle(k,on){on?classes.add(k):classes.delete(k);},contains:k=>classes.has(k)},setAttribute(k,v){attrs[k]=v;},getAttribute(k){return attrs[k]??null;},addEventListener(_type,fn){this.click=fn;},append(){},focus(){}});}return nodes.get(id);};
 const script=[
 "let startupSetupRequired=true,startupPage=0,startupScanComplete=false,startupPrereqRequested=false,startupVerifying=false,startupConnectionCheckPending=false,startupProceedMode='',startupConnectionVerified=false,startupConnectionTestFinished=false,startupConnectionEditSnapshot=null,startupInstallingModule='',startupOpenStackId='',startupCopilotModalOpen=false,startupConnectionHealthError=false,startupStackData=null,startupPermissions=null;const startupFieldMap={},startupConnectionCheckResults=new Map(),startupPermissionProgress=new Map();",
 "function renderStartupMappings(){}function renderStartupScanPlaceholders(){}function updateStartupIssueSummary(){}function setStartupInstallFeedback(){}function renderStartupCopilotReadiness(){}function renderStartupStackReadiness(){startupScanComplete=true;startupScanPercent(100,'Completed');renderStartupPage();}function requestStartupProceed(){send('startupProceed');}",
 segment('function startupScanPercent(','function updateStartupIssueSummary('),
 segment('function renderStartupPage(){','function requestStartupProceed(){'),
 segment("$('startupRefresh').addEventListener('click'","$('startupConnectionLogPanel').addEventListener('toggle'"),
 segment("$('startupProceed').addEventListener('click'","window.addEventListener('message',event=>{"),
 "function receive(message){",segment(" if(message.type==='startupReadinessProgress'){"," if(message.type==='startupStackProgress')"),segment(" if(message.type==='startupReadinessResult'){"," if(message.type==='startupCopilotSetup')"),"}",
 "return {renderStartupPage,requestStartupReadiness,receive,showStartupStep,page:()=>startupPage};"
 ].join('\n');
 const api=new Function('$','send',script)($,(command,data)=>sent.push({command,...data}));
 return {$,sent,api};
}
test('startup scan actions are header icons beside interactive help',()=>{
 const header=html.slice(html.indexOf('<div class="gate-header-actions">'),html.indexOf('<div id="gateFolderAlert"'));
 assert.match(header,/id="startupHeaderControls"/);
 for(const id of ['startupUnifiedLog','startupRefresh','gateGuideHelp'])assert.match(header,new RegExp('id="'+id+'"[^>]*class="guide-icon-button"'));
 assert.match(ui,/id==='startupUnifiedLog'\?'guide-icon-button atgv-unified-log-toggle'/);
});
test('Next is hidden and guarded until successful scan result',()=>{
 const f=fixture();f.api.renderStartupPage();f.api.requestStartupReadiness();
 assert.equal(f.$('startupProceed').disabled,true);assert.equal(f.$('startupProceed').classList.contains('hidden'),true);
 f.api.receive({type:'startupReadinessProgress',percent:75,message:'Checking'});
 assert.equal(f.$('startupScanToolPercent').textContent,'75%');
 f.api.receive({type:'startupReadinessProgress',percent:100,message:'Finalizing'});
 assert.equal(f.$('startupScanToolPercent').textContent,'99%');
 assert.equal(f.$('startupProceed').classList.contains('hidden'),true);
 f.$('startupProceed').click();assert.equal(f.api.page(),0);
 f.api.receive({type:'startupReadinessResult',value:{stacks:[{ready:false}]}});
 assert.equal(f.$('startupScanToolPercent').textContent,'100%');
 assert.equal(f.$('startupProceed').disabled,false);assert.equal(f.$('startupProceed').classList.contains('hidden'),false);
 f.$('startupProceed').click();assert.equal(f.api.page(),1);
 assert.equal(f.$('startupHeaderControls').classList.contains('hidden'),true);
 assert.deepEqual(f.sent.at(-1),{command:'startupWizardPage',page:1});
});
test('terminal scan failure allows Next, explicit rerun hides it again',()=>{
 const f=fixture();f.api.requestStartupReadiness();
 f.api.receive({type:'startupReadinessResult',error:'Scan failed'});
 assert.equal(f.$('startupScanToolPercent').textContent,'100%');
 assert.equal(f.$('startupScanToolName').textContent,'Prerequisite scan failed.');
 assert.equal(f.$('startupProceed').disabled,false);
 assert.equal(f.$('startupProceed').classList.contains('hidden'),false);
 f.$('startupRefresh').click();
 assert.equal(f.$('startupProceed').disabled,true);
 assert.equal(f.$('startupProceed').classList.contains('hidden'),true);
 assert.equal(f.sent.at(-1).force,true);
 assert.equal(f.$('startupScanToolPercent').textContent,'0%');
 f.api.receive({type:'startupReadinessResult',error:'Scan failed again'});
 assert.equal(f.$('startupProceed').disabled,false);
 f.api.showStartupStep(false);
 assert.equal(f.$('startupHeaderControls').classList.contains('hidden'),true);
});

test('host persists only the wizard page and resets it only for fresh Start or Previous',()=>{
 const host=read('src/lib/runtime/extension-runtime.js');
 assert.match(host,/if\(options\.preserveStartupPage!==true\)await context\.workspaceState\.update\('atgvAssist\.startupWizardPage',undefined\)/);
 assert.match(host,/return start\(\{skipReload:true,preserveOpenProject:true,preserveStartupPage:true\}\)/);
 assert.match(host,/case 'startupWizardPage':[\s\S]*?msg\.page===1\?1:undefined/);
 assert.match(ui,/send\('startupWizardPage',\{page:0\}\)/);
 assert.match(html,/name="atgv-startup-page"/);
});
