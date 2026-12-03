'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {publicLog,parts}=require('../src/unified-diagnostic-issue-log');
const reporter=require('../src/github-user-issue-reporter');
const event='========== EVENT 1 / 1 ==========\ntime: 2026-12-03T03:43:14.364Z\nextensionVersion: 0.1.69\nplatform: win32\nstage: ba-workflow\ntool: Preparing BR locally, then synchronizing\nstatus: failed\ndetail: Automatic BA AI recovery exhausted after 3 attempts. confidential policy\nprojectId: private-project\njiraKey: COC-1991\noutput: secretValue\ndurationMs: 540410\n';
test('public-safe log retains event chronology but excludes arbitrary text and identifiers',()=>{
 const log=publicLog(event+event);
 assert.match(log,/EVENT 1 /);assert.match(log,/EVENT 2 /);
 assert.match(log,/BA_AI_RECOVERY_EXHAUSTED/);assert.match(log,/540410/);
 for(const value of ['confidential policy','private-project','COC-1991','secretValue'])assert.ok(!log.includes(value));
 assert.ok(parts(event.repeat(500)).length>1);
});
test('report includes sanitized log in the issue and comments without sending raw data',async()=>{
 const calls=[],repository='aidilazharo/aiatech-assist';
 const request=async(url,options)=>{calls.push({url,options});return options.method==='GET'?{ok:true,json:async()=>({full_name:repository,has_issues:true})}:{status:201,json:async()=>({number:1,html_url:'https://github.com/'+repository+'/issues/1'})};};
 const receipt=await reporter.submit({category:'error',screen:'start'},{repositories:[repository],getToken:async()=> 'test-token',request,unifiedReport:event.repeat(500)});
 assert.equal(receipt.logComplete,true);assert.ok(calls.some(x=>x.url.endsWith('/issues/1/comments')));
 const posts=calls.filter(x=>x.options.method==='POST');assert.match(JSON.parse(posts[0].options.body).body,/atgv-unified-diagnostics.log/);
 for(const call of posts){const body=JSON.parse(call.options.body).body;assert.ok(body.length<65536);assert.ok(!body.includes('private-project'));}
});
test('failed log comment retains the confirmed issue receipt and does not retry creation',async()=>{
 const repository='aidilazharo/aiatech-assist';let creates=0;
 const request=async(url,options)=>options.method==='GET'?{ok:true,json:async()=>({full_name:repository,has_issues:true})}:url.endsWith('/comments')?{status:503}:(creates++,{status:201,json:async()=>({number:2,html_url:'https://github.com/'+repository+'/issues/2'})});
 const receipt=await reporter.submit({category:'error'},{repositories:[repository],getToken:async()=> 'test-token',request,unifiedReport:event.repeat(500)});
 assert.equal(receipt.number,2);assert.equal(receipt.logComplete,false);assert.equal(creates,1);
});
