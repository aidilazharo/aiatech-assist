'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {context,SCREENS}=require('../src/issue-report-context');
const reporter=require('../src/github-user-issue-reporter');
const logs=require('../src/github-user-issue-logs');
const view=require('../src/self-improvement-view');
const core=require('../src/self-improvement');
const read=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');

test('every development source reference names a real ATGV source file and server accepts every screen',()=>{
 const server=read('scripts/build-atgv-release.sh');
 const allowed=server.match(/^ISSUE_SCREENS = (.*)$/m)[1];
 assert.deepEqual(new Set([...allowed.matchAll(/'([^']+)'/g)].map(x=>x[1])),SCREENS);
 for(const id of SCREENS){
  const result=context(id);
  assert.equal(result.screen,id);
  assert.ok(result.label);
  assert.ok(result.files.length>=4);
  for(const file of result.files){
   assert.match(file,/^(?:src|media)\/[a-zA-Z0-9_./-]+$/);
   assert.ok(fs.statSync(path.join(__dirname,'..',file)).isFile(),file);
  }
 }
 assert.equal(context('__proto__').screen,'other');
});

test('development issue reports include the exact allowlisted screen and relevant code, not private input',async()=>{
 const issue=core.normalizeReport({category:'development',target:'extension',screen:'br-grill',title:'PRIVATE_TITLE',observed:'PRIVATE_ANSWER HTTP 403',files:['PRIVATE_PATH']});
 assert.equal(issue.category,'development');
 const calls=[],[repo]=reporter.REPOSITORIES;
 const request=async(url,options)=>{
  calls.push({url,...options});
  if(options.method==='GET')return {ok:true,json:async()=>({full_name:repo,has_issues:true})};
  return {status:201,json:async()=>({number:17,html_url:'https://github.com/'+repo+'/issues/17'})};
 };
 const receipt=await reporter.submit(issue,{request,getToken:async()=> 'PRIVATE_TOKEN'});
 assert.equal(receipt.number,17);
 const sent=JSON.parse(calls.find(x=>x.method==='POST').body);
 assert.match(sent.title,/development/);
 assert.match(sent.body,/Business Requirements \/ Grill questions and decisions/);
 assert.match(sent.body,/src\/ba-independent-grill\.js/);
 assert.match(sent.body,/media\/start\.js/);
 assert.doesNotMatch(sent.body,/PRIVATE_/);
 assert.equal(logs.readMetadata(sent.body).screen,'br-grill');
 assert.equal(logs.readMetadata(sent.body).category,'development');
 const bad=reporter.payload({...issue,screen:'SECRET_PROJECT_NAME',files:['SECRET_FILE']});
 assert.doesNotMatch(bad.body,/SECRET_/);
 assert.equal(logs.readMetadata(bad.body).screen,'other');
 assert.doesNotMatch(reporter.payload({...issue,category:'ui'}).body,/Development context/);
});

test('active webview context distinguishes independent Grill, readiness, publication and other role pages',()=>{
 const ui=read('media/start.js'),start=ui.indexOf('function currentIssueReportScreen('),end=ui.indexOf("for(const id of ['reportIssue','gateReportIssue'])",start);
 const fn=new Function('view','selectedRole','atgvIndependentBRSession','atgvIndependentBRProgress','brProgressSection','baViewedStep','window','$',ui.slice(start,end)+';return currentIssueReportScreen();');
 const screen=(page,role,session,progress,stage,openSections=[])=>fn(page,role,session,progress,()=> 'grill',stage,{},()=>({hidden:false,querySelectorAll:()=>openSections}));
 assert.equal(screen('work','solution-architect'),'architect');
 assert.equal(screen('work','ux-designer'),'design');
 assert.equal(screen('work','software-developer'),'developer');
 assert.equal(screen('operations'),'operations');
 assert.equal(screen('discovery','business-analyst',{mode:'guided',guidedStep:{kind:'governed-questions',questions:['PRIVATE']} }),'br-grill');
 assert.equal(screen('discovery','business-analyst',{mode:'guided',guidedStep:{kind:'governed-readiness'}}),'br-readiness');
 assert.equal(screen('discovery','business-analyst',{mode:'guided',guidedStep:{kind:'epic-publish'}}),'br-publication');
 assert.equal(screen('discovery','business-analyst',{mode:'pick',workflow:{grillPending:true}}),'br-grill');
 assert.equal(screen('discovery','business-analyst',{mode:'pick',workflow:{}},null,null,[{dataset:{brProgressSection:'jira-items'}}]),'br-jira-items');
 assert.equal(screen('discovery','business-analyst',{mode:'guided'},{running:true}),'br-grill');
 assert.equal(screen('discovery','business-analyst',null,null,'jiraPreview'),'br-jira-items');
 assert.match(ui,/requestIssueReportContext.*currentIssueReportScreen/);
});

test('the attachment action is available only after a verified receipt for the same report and panel',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'atgv-development-report-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const store=new core.IssueStore(root),messages=[],panel={webview:{postMessage:async message=>messages.push(message)}},other={};
 const [repo]=reporter.REPOSITORIES,url='https://github.com/'+repo+'/issues/17';
 const submit=t.mock.method(reporter,'submit',async()=>({repository:repo,number:17,url}));
 await view.open(panel,{store,getToken:async()=>'',screen:'br-grill'});
 const opened=messages.at(-1);
 assert.equal(opened.screen,'br-grill');
 assert.match(opened.screenLabel,/Grill/);
 assert.ok(opened.sourceFiles.includes('src/ba-independent-grill.js'));
 assert.equal(view.attachmentUrl(panel,opened.id),'');
 await view.submit(panel,{id:opened.id,category:'development',observed:'Local only'});
 assert.equal(submit.mock.callCount(),1);
 assert.equal((await store.list())[0].category,'development');
 assert.equal(messages.at(-1).success,true);
 assert.equal(view.attachmentUrl(panel,opened.id),url);
 assert.equal(view.attachmentUrl(panel,'incorrect'),'');
 assert.equal(view.attachmentUrl(other,opened.id),'');
 await view.submit(panel,{id:opened.id,category:'development',observed:'do not duplicate'});
 assert.equal(submit.mock.callCount(),1);
 assert.match(view.html(),/value="development"/);
 assert.match(view.html(),/id="issueReportAttach"[^>]*hidden/);
 await view.open(panel,{store,getToken:async()=>'',screen:'operations'});
 assert.equal(view.attachmentUrl(panel,opened.id),'');
});
