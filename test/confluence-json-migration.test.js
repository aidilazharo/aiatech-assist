'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {convertPage,migrate}=require('../scripts/migrate-confluence-json');
const {readJsonBlock}=require('../src/confluence-json-record');
const marker='ATGV_OWNERSHIP_V1:',raw=JSON.stringify({schema:1,documents:{doc:{owner:'alice',note:'< & 中文'}}});
function fixture(){return {id:'1',spaceId:'2',status:'current',title:'ATGV Ownership Registry [demo]',version:{number:3},body:{storage:{value:'<p>Keep this text</p><p>'+marker+Buffer.from(raw).toString('base64')+'</p>'}}};}
test('Admin migration preserves data and non-record page content',()=>{
 const page=fixture(),plan=convertPage(page,'2');
 assert.equal(plan.status,'migrate');assert.match(plan.bodyHtml,/Keep this text/);
 assert.equal(readJsonBlock(plan.bodyHtml,marker,768*1024),raw);
 page.body.storage.value=plan.bodyHtml;
 assert.equal(convertPage(page,'2').status,'json');
 assert.throws(()=>convertPage(page,'3'),/identity/);
});
test('Migration preflight does not write and explicit apply verifies version and JSON',async()=>{
 let page=fixture(),writes=0;const api={baseConfluence:()=> 'https://example.atlassian.net/wiki',requestJson:async()=>({results:[{id:'1',title:page.title}]}),getConfluencePage:async()=>structuredClone(page),writeConfluence:async(_c,_t,p)=>{assert.equal(p.version,page.version.number);writes++;page.version.number++;page.body.storage.value=p.bodyHtml;}};
 const opts={config:{get:()=>''},token:'mock',spaceId:'2',api,log:()=>{}};
 assert.deepEqual(await migrate(opts),{migrated:0,planned:1});assert.equal(writes,0);
 assert.deepEqual(await migrate({...opts,apply:true}),{migrated:1,planned:1});assert.equal(writes,1);
 assert.deepEqual(await migrate({...opts,apply:true}),{migrated:0,planned:0});
});
