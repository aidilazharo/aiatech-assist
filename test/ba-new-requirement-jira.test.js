'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {jiraAdapter}=require('../src/ba-new-requirement-jira');
test('Jira import paginates children, validates destination and sends only raw multipart attachments',async()=>{
 const calls=[];
 const epic={key:'BR-1',fields:{summary:'Epic',issuetype:{name:'Epic'},description:'parent evidence'}};
 const child={key:'BR-2',fields:{summary:'Child',issuetype:{name:'Story'},parent:{key:'BR-1'},description:'child evidence'}};
 const adapter=jiraAdapter({site:'https://example.atlassian.net',auth:{token:'fixture'},request:async(url,o)=>{
  calls.push({url,o});
  if(url.includes('/mypermissions?'))return {permissions:{CREATE_ATTACHMENTS:{havePermission:true}}};
  if(url.endsWith('/attachments')){const f=o.form.get('file');assert.equal(f.name,'evidence.txt');assert.equal(await f.text(),'raw file');return [{id:'123',filename:f.name,size:f.size}];}
  if(url.endsWith('/search/jql'))return o.data.nextPageToken?{isLast:true,issues:[child]}:{isLast:false,nextPageToken:'next',issues:[]};
  return epic;
 }});
 const result=await adapter.importEpic('https://example.atlassian.net/browse/BR-1');
 assert.equal(result.incomplete,false);assert.deepEqual(result.items.map(x=>x.id),['BR-1','BR-2']);
 assert.equal((await adapter.validateDestination('BR-1')).canAttach,true);
 assert.equal((await adapter.upload('BR-1','evidence.txt',Buffer.from('raw file'))).id,'123');
 assert.equal(calls.filter(x=>x.o.method==='POST'&&x.url.endsWith('/attachments')).length,1);
});
test('failed pagination is explicitly incomplete',async()=>{
 const adapter=jiraAdapter({site:'https://example.atlassian.net',auth:{token:'fixture'},request:async url=>{if(url.endsWith('/search/jql'))throw Error('network');return {key:'BR-1',fields:{summary:'Epic',issuetype:{name:'Epic'}}};}});
 const result=await adapter.importEpic('https://example.atlassian.net/browse/BR-1');assert.equal(result.incomplete,true);
});
