'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {listConfluence}=require('../src/clients');
const runtime=fs.readFileSync(path.join(__dirname,'../src/lib/runtime/extension-runtime.js'),'utf8');
test('Confluence collection storage avoids per-page requests and falls back for incomplete rows',async()=>{
 const original=global.fetch,calls=[];
 const config={get:key=>({'jira.baseUrl':'https://example.atlassian.net','jira.email':'test@example.com','confluence.spaceKey':'SPACE','confluence.spaceId':'123'}[key]||'')};
 global.fetch=async url=>{
  calls.push(String(url));
  const u=new URL(url);
  let value;
  if(u.pathname.endsWith('/spaces/123'))value={id:'123',key:'SPACE'};
  else if(u.pathname.endsWith('/spaces/123/pages')){
   assert.equal(u.searchParams.get('body-format'),'storage');
   value={results:[{id:'1',spaceId:'123',title:'Complete',status:'current',version:{number:2},body:{storage:{value:'<p>collection</p>'}}},{id:'2',spaceId:'123',title:'Incomplete'}]};
  }else if(u.pathname.endsWith('/pages/2'))value={id:'2',spaceId:'123',title:'Fallback',status:'current',version:{number:1},body:{storage:{value:'<p>fallback</p>'}}};
  else throw Error('Unexpected request '+u.pathname);
  return {ok:true,status:200,json:async()=>value};
 };
 try{
  const docs=await listConfluence(config,'test-token',10);
  assert.deepEqual(docs.map(d=>d.remoteId),['1','2']);
  assert.equal(calls.length,3);
  assert.ok(!calls.some(url=>new URL(url).pathname.endsWith('/pages/1')));
 }finally{global.fetch=original;}
});
test('activity queue persists locally before scheduled delivery and role activity is cache-first',()=>{
 const queue=runtime.slice(runtime.indexOf('function queueProjectActivity(events)'),runtime.indexOf('function queueBRActivity(register)'));
 assert.match(queue,/workspaceState\.update/);
 assert.doesNotMatch(queue,/flushProjectActivity\(/);
 assert.match(runtime,/activityReadFlights\.get\(key\)/);
 assert.match(runtime,/return refresh\?await flight:display/);
 assert.match(runtime,/liveProjectActivity\(projectId,\{refresh:true\}\)/);
});
