'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const vm=require('node:vm');
test('Unified Save Stack & Run hides separate server and prototype controls',()=>{
 const html=fs.readFileSync(path.join(__dirname,'../src/lib/webview/dashboard-html.js'),'utf8');
 const js=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
 assert.match(html,/id="architectSaveStack"[^>]*>Save Stack &amp; Run<\/button>/);
 for(const id of ['architectServerToggle','architectRunPrototype'])assert.match(html,new RegExp('id="'+id+'"[^>]*\\bhidden\\b'));
 assert.equal((html.match(/id="architectServerToggle"/g)||[]).length,1);
 assert.doesNotMatch(html,/class="atgv-stack-more"/);
 for(const id of ['architectResetStack','architectReviewGitChanges','architectDownloadDependencyHistory','architectCheckStackUpdates','architectPullStackUpdates','architectScanProjectFolders']){
  assert.ok(!html.includes('id="'+id+'"'),id);
  assert.ok(!js.includes("$('"+id+"')"),id);
 }
 const start=js.indexOf('function updateArchitectServerControls(saved){');
 const end=js.indexOf('function architectServerAction(',start);
 assert.ok(start>=0&&end>start);
 const elements=new Map();
 const element=id=>{
  if(!elements.has(id))elements.set(id,{dataset:{},classList:{toggle(){}},setAttribute(){}});
  return elements.get(id);
 };
 const context={
  $:element,updateArchitectPrototypeControls(){},activeId:'demo',projects:[{id:'demo',techStackId:'react'}],
  architectServerBusy:false,architectActionBusy:false,architectCustomBusy:false,
  architectServerSnapshotProjectId:'demo',architectServerSnapshot:{running:false},architectCustomRuntime:{},
  architectCustomOperation:'Installing',architectCustomLastError:''
 };
 const update=vm.runInNewContext(js.slice(start,end)+'\nupdateArchitectServerControls',context);
 const toggle=element('architectServerToggle');
 const stack=element('architectStackSelect');
 stack.value='react';
 update(false);
 assert.equal(toggle.disabled,true,'an unsaved standard stack cannot start');
 update(true);
 assert.equal(toggle.disabled,false);
 assert.equal(toggle.textContent,'Run Server');
 for(const busy of ['architectServerBusy','architectActionBusy']){
  context[busy]=true;
  update(true);
  assert.equal(toggle.disabled,true,busy);
  context[busy]=false;
 }
 stack.value='custom';
 update(true);
 assert.equal(toggle.disabled,true,'the selected Custom Stack has not been saved');
 context.projects[0].techStackId='custom';
 update(false);
 assert.equal(toggle.disabled,false,'a saved Custom Stack can start');
 context.architectCustomBusy=true;
 update(false);
 assert.equal(toggle.disabled,true,'a busy Custom Stack cannot start again');
 context.architectCustomBusy=false;
 context.projects[0].techStackId='react';
 context.architectCustomRuntime={projectId:'demo',running:true};
 update(false);
 assert.equal(toggle.disabled,false,'an already running Custom Stack can still be stopped');
 assert.equal(toggle.textContent,'Stop Server');
 context.activeId='other';
 update(false);
 assert.equal(toggle.disabled,true,'another project cannot stop the server');
 assert.equal(toggle.textContent,'Run Server');
});

test('combined startup and approval require frontend and backend for both folders',async()=>{
 const host=fs.readFileSync(path.join(__dirname,'../src/lib/runtime/extension-runtime.js'),'utf8');
 const start=host.indexOf('async function verifyArchitectApplication('),end=host.indexOf('async function startArchitectOutputPair(',start);
 const verify=new Function(host.slice(start,end)+';return verifyArchitectEndpoints;')();
 const repo={running:true,previewUrl:'http://127.0.0.1:3000/',apiPort:3001},output={running:true,previewUrl:'http://127.0.0.1:4000/',apiPort:4001};
 const calls=[];
 const http=async url=>{calls.push(url);return {ok:true,headers:{get:()=>url.endsWith('/')?'text/html':'application/json'}};};
 const options={http,loopback:url=>url,timeout:()=>undefined};
 await verify(repo,output,options);assert.equal(calls.length,4);
 await assert.rejects(()=>verify(repo,{...output,apiPort:3001},options),/separate port/);
 await assert.rejects(()=>verify(repo,{...output,apiPort:null},options),/missing/);
 await assert.rejects(()=>verify(repo,output,{...options,http:async url=>({...await http(url),ok:!url.includes('4001')})}),/Output backend health/);
});


test('approval readiness is tied to live health, project, stack and saved revision',()=>{
 const ui=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
 const start=ui.indexOf('function architectPairLiveReady('),end=ui.indexOf('function syncArchitectStackButtons(',start);
 const project={techStackId:'react',techStackPrepared:{sha:'abc',branch:'main'}};
 const context={activeId:'demo',architectServerSnapshotProjectId:'demo',architectServerSnapshot:{pairHealthy:true,pairSha:'abc',pairBranch:'main',pairStackId:'react'}};
 const ready=vm.runInNewContext(ui.slice(start,end)+'\narchitectPairLiveReady',context);
 assert.equal(ready(project,'react'),true);
 for(const [key,value] of [['pairHealthy',false],['pairSha','old'],['pairBranch','other'],['pairStackId','custom']]){
  const before=context.architectServerSnapshot[key];context.architectServerSnapshot[key]=value;
  assert.equal(ready(project,'react'),false,key);context.architectServerSnapshot[key]=before;
 }
 context.activeId='other';assert.equal(ready(project,'react'),false);
 assert.match(ui,/canRequestApproval=milestones\.prototype&&architectPairLiveReady\(project,stackId\)/);
});


test('unified architect primary button advances from save to prepare to approve',()=>{
 const ui=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
 const html=fs.readFileSync(path.join(__dirname,'../src/lib/webview/dashboard-html.js'),'utf8');
 const start=ui.indexOf('function architectUnifiedActionState('),end=ui.indexOf('function renderArchitectUnifiedAction(',start);
 const state=vm.runInNewContext(ui.slice(start,end)+'\narchitectUnifiedActionState',{});
 assert.equal(state({selected:true}).label,'Save Stack & Run');
 assert.equal(state({busy:true,selected:true}).label,'Preparing application…');
 assert.equal(state({busy:true,ready:true}).disabled,true);
 assert.equal(state({ready:true,selected:true}).label,'Approve for Development');
 assert.equal(state({ready:true,selected:true}).disabled,false);
 assert.equal(state({approved:true,selected:true}).disabled,true);
 for(const approvalBusy of [false,true]){
  const done=state({approved:true,busy:true,approvalBusy,ready:false,selected:true});
  assert.equal(done.label,'Approved for Development');assert.equal(done.phase,'approved');assert.equal(done.disabled,true);
 }
 assert.match(html,/id="architectApproveStack" hidden/);
});
test('custom status polling does not erase durable prototype evidence',()=>{
 const host=fs.readFileSync(path.join(__dirname,'../src/lib/runtime/extension-runtime.js'),'utf8');
 const block=host.slice(host.indexOf("case 'architectCustomStatus':{"),host.indexOf("case 'architectScanProjectFolders':{"));
 assert.doesNotMatch(block,/techStackPrototypeVerification:null/);
 assert.match(block,/info\.apiPort/);
});


test('approval-ready button is blue and completed approval is green and disabled',()=>{
 const css=fs.readFileSync(path.join(__dirname,'../media/start.css'),'utf8');
 const ui=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
 const ready=css.match(/#workView #architectSaveStack\[data-phase="approve"\]:not\(:disabled\)\{([^}]+)\}/);
 const done=css.match(/#workView #architectSaveStack\[data-phase="approved"\]:disabled\{([^}]+)\}/);
 assert.ok(ready&&done);
 assert.match(ready[1],/background:var\(--vscode-button-background,#1473bd\)/);
 assert.doesNotMatch(ready[1],/#138c50/);
 assert.match(done[1],/background:#138c50/);
 assert.match(done[1],/opacity:1/);
 const start=ui.indexOf('function architectUnifiedActionState('),end=ui.indexOf('function renderArchitectUnifiedAction(',start);
 const state=vm.runInNewContext(ui.slice(start,end)+'\narchitectUnifiedActionState',{});
 assert.equal(state({ready:true,selected:true}).disabled,false);
 assert.equal(state({approved:true,ready:false,selected:true}).disabled,true);
 assert.equal(state({approved:true,ready:false,selected:true}).phase,'approved');
});


test('secondary action becomes Reset Stack after both environments verify, before or after approval',()=>{
 const ui=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
 const start=ui.indexOf('function architectSecondaryActionState('),end=ui.indexOf('function renderArchitectUnifiedAction(',start);
 const state=vm.runInNewContext(ui.slice(start,end)+'\narchitectSecondaryActionState',{});
 assert.equal(state({canStop:true}).label,'Stop Install');
 assert.equal(state({canStop:true}).disabled,false);
 assert.equal(state({ready:true,canStop:true}).label,'Reset Stack');
 assert.equal(state({ready:true}).disabled,false);
 assert.equal(state({ready:true,busy:true}).disabled,true);
 assert.equal(state({ready:false,approved:false,canStop:false}).disabled,true);
 assert.equal(state({canStop:false}).hidden,true);
 assert.equal(state({canStop:true}).hidden,false);
 assert.match(ui,/stop.hidden=!!secondary.hidden/);
 assert.equal(state({approved:true}).label,'Reset Stack');
 assert.equal(state({approved:true}).disabled,false);
 assert.equal(state({resetting:true}).disabled,true);
 assert.match(ui,/architectBegin\('architectResetStack','Resetting stack approval…',\{approvalOnly:true\}\)/);
 const host=fs.readFileSync(path.join(__dirname,'../src/lib/runtime/extension-runtime.js'),'utf8');
 const reset=host.slice(host.indexOf('if(msg.approvalOnly===true){'),host.indexOf('if(!current.techStackId){',host.indexOf('if(msg.approvalOnly===true){')));
 assert.match(reset,/prep.sha!==msg.preparedSha/);
 assert.match(reset,/prep.stackId!==msg.stackId/);
 assert.match(ui,/binding.preparedSha=project\?\.techStackPrepared\?\.sha/);
 assert.match(ui,/ready:verified,busy,resetting,canStop/);
 assert.match(reset,/techStackApproval:null/);
 assert.match(reset,/techStackPrototypeVerification:null/);
 assert.match(reset,/expectedStackId:remote.id/);
 assert.match(reset,/await cleanArchitectStackRun\(cleanupRoot,projectId,resetRoot\)/);
});


test('Reset Stack binds the displayed approval and revokes the shared revision without requiring a matching local checkout',()=>{
 const ui=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
 const host=fs.readFileSync(path.join(__dirname,'../src/lib/runtime/extension-runtime.js'),'utf8');
 const begin=ui.slice(ui.indexOf('function architectBegin('),ui.indexOf('let architectCustomInfo='));
 assert.match(begin,/binding.approvedSha=shared\?\.sha\|\|project\?\.techStackApproval\?\.sha/);
 assert.match(begin,/binding.sharedApprovalId=shared\?\.id/);
 assert.match(begin,/send\(action,\{stackId:[^\n]+projectId:activeId\}/);
 const reset=host.slice(host.indexOf("case 'architectResetStack':{"),host.indexOf('if(!current.techStackId){',host.indexOf("case 'architectResetStack':{")));
 assert.match(reset,/openingFlow.phase==='initialized'&&openingFlow.candidate\?\.id===requested/);
 assert.match(reset,/msg.projectId!==resetProjectId/);
 assert.match(reset,/const approved=remote\?\.approved\?remote:local.approved\?local:null/);
 assert.match(reset,/approved.sha!==msg.approvedSha/);
 assert.match(reset,/confirmed\?\.id/);
 assert.match(reset,/sharedStack.event\(\{\.\.\.remote,approved:false,tested:false,server:false\}\)/);
 assert.match(reset,/expectedStackId:remote.id/);
 assert.match(reset,/prep\?\.root&&developerBRServer.insideWorktree/);
 assert.match(reset,/A verified Solution Architect must revoke the shared approval/);
 assert.match(reset,/await cleanArchitectStackRun\(cleanupRoot,projectId,resetRoot\)/);
});

test('Architect diagnostic icons retain full size despite stack button padding',()=>{
 const css=fs.readFileSync(path.join(__dirname,'../media/start.css'),'utf8');
 const buttons=css.match(/#workView \.architect-simple-fields \.atgv-unified-log-control > button\{([^}]+)\}/);
 const icons=css.match(/#workView \.architect-simple-fields \.atgv-unified-log-control > button > svg\{([^}]+)\}/);
 assert.ok(buttons&&icons);
 assert.match(buttons[1],/width:34px;min-width:34px/);
 assert.match(buttons[1],/padding:0/);
 assert.match(icons[1],/flex:0 0 18px;width:18px;height:18px;min-width:18px/);
});


test('a Custom Stack saved after reset continues into Install & Run despite stale running state',()=>{
 const ui=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
 const host=fs.readFileSync(path.join(__dirname,'../src/lib/runtime/extension-runtime.js'),'utf8');
 const start=ui.indexOf('function startSavedCustomStack('),end=ui.indexOf("$('architectCustomMockRun').addEventListener",start);
 assert.ok(start>=0&&end>start);
 const sent=[],context={activeId:'demo',architectActionBusy:false,architectCustomBusy:false,
  architectCustomRuntime:{projectId:'demo',running:true,staleEvidence:true},architectCustomInfo:null,architectCustomRunning:true,
  architectCustomScanPending:false,architectCustomStage:0,architectCustomAiActive:false,architectCustomOperation:'',architectCustomLastError:'',
  $:id=>({value:id==='architectStackSelect'?'custom':''}),architectCustomSetProgress(){},architectCustomNotify(){},renderArchitectCustomPanel(){},
  send:(command,payload)=>sent.push({command,payload})};
 const run=vm.runInNewContext(ui.slice(start,end)+'\nstartSavedCustomStack',context);
 assert.equal(run(),false);
 assert.equal(run({afterSave:true,expectedSha:'abc'}),true);
 assert.equal(context.architectCustomRuntime.running,false);
 assert.equal(sent.length,1);assert.equal(sent[0].command,'architectCustomInstallRun');assert.equal(sent[0].payload.expectedSha,'abc');
 assert.equal(run({afterSave:true}),false,'duplicate launch blocked');
 assert.match(host,/customRunRequired:true,customSha:detected.sha/);
 assert.doesNotMatch(host,/Existing approval and validation preserved\. /);
});

test('approval milestones and primary button share the persisted approval state',()=>{
 const ui=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
 const start=ui.indexOf('function syncArchitectStackButtons('),end=ui.indexOf('let roleJiraProject=',start);
 const block=ui.slice(start,end);
 assert.match(block,/const approved=milestones\.approved/);
 assert.match(block,/handoff\.disabled=[^;]+\|\|approved\|\|/);
 assert.match(block,/handoff\.textContent=approved\?'Approved for Development'/);
 assert.match(block,/renderArchitectUnifiedAction\(\{approved,ready:!handoff\.disabled/);
 assert.match(ui,/save\.setAttribute\('aria-busy',String\(state\.phase==='busy'\)\)/);
 assert.match(ui,/live\.completed\.add\('approval'\);[\s\S]{0,400}architectServerBusy=false;architectPrototypeBusy=false/);
});

test('Reset Stack asks before legacy activity migration and cancellation performs no migration',async()=>{
 const source=fs.readFileSync(path.join(__dirname,'../src/lib/runtime/extension-runtime.js'),'utf8');
 const start=source.indexOf('          let snapshot;',source.indexOf("case 'architectResetStack':{"));
 const last='          const remote=sharedStack.decode(snapshot.state.records.STACK);';
 const end=source.indexOf(last,start)+last.length;assert.ok(start>0&&end>start);
 let migrations=0,allow=false,notices=[];
 const legacy=Object.assign(Error('Legacy migration required'),{code:'ATGV_CONFLUENCE_JSON_MIGRATION_REQUIRED'});
 const context={client:{snapshot:async options=>{if(!options)throw legacy;migrations++;await options.check();return {state:{records:{STACK:{id:'x'}}}};}},
  uiWarning:async()=>allow?'Migrate Activity Record':undefined,checkResetSession:()=>{},openingOffline:false,developerBrRun:false,architectInstallAbort:false,
  dashboard:{webview:{postMessage:async value=>notices.push(value)}},projectId:'demo',sharedStack:{decode:x=>x}};
 const run=vm.runInNewContext(`(async()=>{for(const item of [1]){${source.slice(start,end)}return remote;}return null;})`,context);
 assert.equal(await run(),null);assert.equal(migrations,0);assert.match(notices[0].message,/cancelled/);
 allow=true;const remote=await run();assert.equal(remote.id,'x');assert.equal(migrations,1);
});
