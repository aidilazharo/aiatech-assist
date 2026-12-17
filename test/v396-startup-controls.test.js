'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const read=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');

test('startup Copilot setup reports availability, progress, success and retry',()=>{
 const ui=read('media/start.js'),from=ui.indexOf('function setStartupCopilotStatus('),to=ui.indexOf('function startupScanPercent(',from);
 assert.ok(from>=0&&to>from);
 const nodes={startupCopilotStatus:{},startupCopilotSetup:{},startupCopilotBadge:{},startupCopilotCard:{classList:{toggle(){}},setAttribute(){}}};
 const create=new Function('$',"let startupCopilotBusy=false;"+ui.slice(from,to)+';return {set:setStartupCopilotStatus,render:renderStartupCopilotReadiness};');
 const controls=create(id=>nodes[id]);controls.render({installed:false,compatible:true});
 assert.equal(nodes.startupCopilotSetup.disabled,false);assert.match(nodes.startupCopilotStatus.textContent,/not installed/);
 controls.set('working','Installing…');controls.render({installed:false,compatible:true});
 assert.equal(nodes.startupCopilotSetup.disabled,true);assert.equal(nodes.startupCopilotStatus.textContent,'Installing…');
 controls.set('error','Network unavailable');assert.equal(nodes.startupCopilotSetup.disabled,false);assert.equal(nodes.startupCopilotSetup.textContent,'Retry Setup');
 controls.render({installed:true,compatible:true,version:'1.0.34'});assert.equal(nodes.startupCopilotSetup.disabled,true);assert.match(nodes.startupCopilotStatus.textContent,/Sign in to Copilot CLI/);
 controls.render({installed:false,compatible:false});assert.equal(nodes.startupCopilotSetup.disabled,true);assert.match(nodes.startupCopilotStatus.textContent,/Update VS Code/);
});

test('startup Copilot action installs only when needed and reports trust errors',async()=>{
 const host=read('src/lib/runtime/extension-runtime.js'),from=host.indexOf("      case 'startupSetupCopilot':"),to=host.indexOf("      case 'startupExportUnifiedLog':",from);
 assert.ok(from>=0&&to>from);
 const create=new Function('copilotRepairSdk','vscode','context','dashboard','invalidateModelStatus','report',
  "let startupCopilotSetupRunning=false;return async function(msg){switch(msg.command){"+host.slice(from,to)+"}};");
 let installed=false,installs=0,invalidations=0;const posts=[];
 const sdk={installed:async()=>installed,install:async(_root,{onProgress})=>{installs++;await onProgress('Downloading SDK…');installed=true;}};
 const vscode={workspace:{isTrusted:true}},dashboard={webview:{postMessage:async message=>posts.push(message)}};
 const run=create(sdk,vscode,{globalStorageUri:{fsPath:'/storage'}},dashboard,()=>invalidations++,()=>{});
 await run({command:'startupSetupCopilot'});
 assert.equal(installs,1);assert.equal(invalidations,1);assert.deepEqual(posts.map(x=>x.status),['working','working','ready']);assert.match(posts.at(-1).message,/Sign in to Copilot CLI/);
 posts.length=0;await run({command:'startupSetupCopilot'});assert.equal(installs,1);assert.equal(posts[0].status,'ready');
 installed=false;vscode.workspace.isTrusted=false;posts.length=0;await run({command:'startupSetupCopilot'});
 assert.equal(installs,1);assert.equal(posts[0].status,'error');assert.match(posts[0].message,/trusted/);
});

test('issue-report icons sit beside the guide and send the relevant screen',()=>{
 const markup=read('src/lib/webview/dashboard-html.js'),ui=read('media/start.js');
 for(const [id,guide] of [['reportIssue','guideHelp'],['gateReportIssue','gateGuideHelp']]){
  const button=markup.match(new RegExp('<button id="'+id+'"[^>]*>'))?.[0];
  assert.ok(button?.includes('aria-label="Report an issue"'));assert.ok(button.includes('title="Report an Issue"'));
  assert.ok(markup.indexOf('id="'+id+'"')<markup.indexOf('id="'+guide+'"'));
 }
 const start=ui.indexOf('function currentIssueReportScreen('),binding=ui.indexOf("for(const id of ['reportIssue','gateReportIssue'])",start),end=ui.indexOf('\n',binding);assert.ok(start>=0&&binding>start&&end>binding);
 const handlers={},sent=[];new Function('$','send','view',ui.slice(start,end))(id=>({addEventListener:(_event,fn)=>handlers[id]=fn}),(command,payload)=>sent.push({command,...payload}),'overview');
 handlers.reportIssue();handlers.gateReportIssue();
 assert.deepEqual(sent,[{command:'openIssueReport',screen:'overview'},{command:'openIssueReport',screen:'start'}]);
});

test('notification issue action and safe GitHub repository fallback are wired',async()=>{
 const markup=read('src/lib/webview/dashboard-html.js'),ui=read('media/start.js'),host=read('src/lib/runtime/extension-runtime.js'),view=read('src/self-improvement-view.js');
 assert.match(markup,/id="topNotificationReportIssue"/);
 assert.match(ui,/topNotificationReportIssue.*addEventListener/);
 assert.match(host,/openIssueReport\(String\(msg\.screen\|\|''\),msg\.notification\)/);
 assert.match(view,/id="submitGithub"/);
 const reporter=require('../src/github-user-issue-reporter');
 const [primary,mirror]=reporter.REPOSITORIES;
 const response=(repository,ok=true,has_issues=true)=>({ok,json:async()=>({full_name:repository,has_issues})});
 let calls=[],credentialCalls=0;
 const request=async(url,options)=>{calls.push([url,options.headers.Authorization]);return response(primary);};
 assert.equal(await reporter.selectRepository({request,getToken:async()=>{credentialCalls++;return 'test-token';}}),primary);
 assert.equal(credentialCalls,0);
 calls=[];
 const fallback=async(url,options)=>{
  const repository=url.split('/repos/')[1];calls.push([repository,options.headers.Authorization]);
  return response(repository,repository===mirror&&options.headers.Authorization==='Bearer test-token');
 };
 assert.equal(await reporter.selectRepository({request:fallback,getToken:async()=> 'test-token'}),mirror);
 assert.deepEqual(calls.map(x=>x[0]),[primary,primary,mirror,mirror]);
 const issue={category:'error',screen:'discovery',target:'extension',extensionVersion:'0.1.67',platform:'win32',count:3,title:'SECRET_TITLE',observed:'invalid JSON SECRET_OBSERVED',expected:'SECRET_EXPECTED',files:['SECRET_PATH'],id:'SECRET_ID'};
 const report=await reporter.prepare(issue,{request});
 const url=new URL(report.url);
 assert.equal(url.hostname,'github.com');
 assert.equal(url.pathname,'/'+primary+'/issues/new');
 assert.match(url.searchParams.get('title'),/ATGV user-reported/);
 assert.match(url.searchParams.get('body'),/INVALID_AI_MANIFEST/);
 assert.doesNotMatch(url.searchParams.get('body'),/SECRET_/);
 await assert.rejects(()=>reporter.selectRepository({request:async()=>response(primary,false)}),/Neither ATGV/);
});

test('direct report submission falls back after permission denial without exporting descriptions',async()=>{
 const reporter=require('../src/github-user-issue-reporter'),[primary,mirror]=reporter.REPOSITORIES,calls=[];
 const request=async(url,options)=>{
  calls.push({url,...options});const repository=url.split('/repos/')[1].replace(/\/issues$/,'');
  if(options.method==='GET')return {ok:true,json:async()=>({full_name:repository,has_issues:true})};
  if(repository===primary)return {status:403,json:async()=>({message:'Resource not accessible'})};
  return {status:201,json:async()=>({number:42,html_url:'https://github.com/'+mirror+'/issues/42'})};
 };
 const result=await reporter.submit({observed:'invalid JSON PRIVATE_DATA',screen:'discovery'},{request,getToken:async()=> 'test-token'});
 assert.equal(result.repository,mirror);assert.equal(result.number,42);
 assert.equal(calls.filter(x=>x.method==='POST').length,2);
 for(const call of calls.filter(x=>x.method==='POST')){assert.match(call.body,/ATGV-USER-REPORT-V1/);assert.doesNotMatch(call.body,/PRIVATE_DATA|test-token/);}
 const view=read('src/self-improvement-view.js'),host=read('src/lib/runtime/extension-runtime.js');
 assert.doesNotMatch(view,/openExternal|createWebviewPanel|manager\.prepare/);
 assert.doesNotMatch(host,/idleImprovement\.runWindow|new SelfImprovement\(/);
});
