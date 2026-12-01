'use strict';
// Verify the Settings Logs reader, repository fallback, pagination and privacy.
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const reporter=require('../src/github-user-issue-reporter');
const logs=require('../src/github-user-issue-logs');
const [primary,mirror]=reporter.REPOSITORIES;
const fence=String.fromCharCode(96).repeat(3);
function issue(number,state='open',labels=[]){
 const m=reporter.metadata({observed:'invalid JSON private data',category:'error',screen:'discovery',platform:'win32',extensionVersion:'0.1.67'});
 return {number,state,state_reason:state==='closed'?'completed':null,updated_at:'2026-12-01T00:00:00Z',title:'[ATGV user-reported] '+m.errorCode+' · '+m.category,
  body:'<!-- ATGV-USER-REPORT-V1 -->\nSanitized ATGV diagnostic metadata:\n\n'+fence+'json\n'+JSON.stringify(m)+'\n'+fence+'\nPRIVATE_USER_TEXT',
  labels:labels.map(name=>({name}))};
}
test('only fixed repository issue URLs and safe structured fields are exposed',()=>{
 assert.equal(logs.issueUrl('other/repo',1),'');
 assert.equal(logs.issueUrl(primary,'1'),'');
 const row=logs.normalizeIssue(primary,issue(1,'open',['atgv-pending-release']));
 assert.equal(row.statusCode,'pending');
 assert.equal(logs.normalizeIssue(primary,issue(2,'closed',['atgv-approved'])).status,'Closed · completed');
 assert.equal(logs.normalizeIssue(primary,issue(3,'open',['atgv-approved'])).statusCode,'approved');
 assert.equal(logs.normalizeIssue(primary,{...issue(4),body:'secret'}).statusCode,'review');
 assert.equal(logs.normalizeIssue(primary,{...issue(5),pull_request:{}}),null);
 assert.doesNotMatch(JSON.stringify(row),/PRIVATE_USER_TEXT|private data/);
});
test('load paginates and preserves accessible reports when mirror is inaccessible',async()=>{
 const calls=[];
 const request=async(url,opts)=>{
  calls.push([url,opts.headers.Authorization]);
  if(url.includes(mirror))return {ok:false,status:404};
  if(url.endsWith('page=1'))return {ok:true,json:async()=>Array.from({length:100},(_,i)=>issue(i+1))};
  return {ok:true,json:async()=>[issue(101,'closed')]};
 };
 const result=await logs.load({getToken:async()=>'read-token',request});
 assert.equal(result.rows.length,101);
 assert.equal(result.sources[0].status,'ok');
 assert.equal(result.sources[1].status,'unavailable');
 assert.ok(calls.some(([url])=>url.includes('state=all')));
 assert.ok(calls.some(([url,auth])=>url.includes(mirror)&&auth===undefined));
});
test('partial results remain visible after later page failure',async()=>{
 const result=await logs.load({request:async(url)=>url.includes(primary)&&url.endsWith('page=1')?{ok:true,json:async()=>Array.from({length:100},(_,i)=>issue(i+1))}:{ok:false,status:403}});
 assert.equal(result.rows.length,100);
 assert.equal(result.sources[0].status,'partial');
});
test('Settings Logs route and restricted host message handlers are wired',()=>{
 const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
 assert.match(read('src/lib/webview/dashboard-html.js'),/id="settingsLogs"/);
 assert.match(read('src/lib/webview/dashboard-html.js'),/id="issueLogsView"/);
 assert.match(read('media/start.js'),/setView\('issueLogs'\);refreshIssueLogs\(\)/);
 assert.match(read('src/lib/runtime/extension-runtime.js'),/case 'getIssueLogs'/);
 assert.match(read('src/lib/runtime/extension-runtime.js'),/githubIssueLogs\.issueUrl\(msg\.repository,msg\.number\)/);
});
