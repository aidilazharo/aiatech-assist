'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {encodeJsonBlock,readJsonBlock}=require('../src/confluence-json-record');
const marker='ATGV_TEST_V1:';
test('Confluence JSON records are readable and preserve special characters',()=>{
 const raw=JSON.stringify({br:'BR-001',status:'Completed',content:'<script>&amp; & " \u{1f600} 中文',line:'a\nb'});
 const html=encodeJsonBlock(marker,raw,4096);
 assert.match(html,/"br":"BR-001"/);
 assert.match(html,/&lt;script&gt;/);
 assert.equal(readJsonBlock(html,marker,4096),raw);
 assert.equal(readJsonBlock(html.replace('&lt;','&#60;'),marker,4096),raw);
});
test('Confluence old records can be read but are written only as JSON',()=>{
 const raw=JSON.stringify({schema:1,documents:{}});
 const old='<p>'+marker+Buffer.from(raw).toString('base64')+'</p>';
 const result=readJsonBlock(old,marker,4096);
 assert.equal(result,raw);
 assert.match(encodeJsonBlock(marker,result,4096),/ATGV_TEST_V1_JSON:/);
 assert.equal(readJsonBlock('<pre data-atgv-approved-jira-template="1">'+Buffer.from(raw).toString('base64')+'</pre>',marker,4096,{legacyPattern:/<pre data-atgv-approved-jira-template="1">([A-Za-z0-9+/=]+)<\/pre>/g}),raw);
});
test('Confluence record marker and byte limits fail closed',()=>{
 const raw=JSON.stringify({value:'中文'});
 const html=encodeJsonBlock(marker,raw,100);
 assert.throws(()=>readJsonBlock(html+html,marker,100),/marker/);
 assert.throws(()=>readJsonBlock('<p>unrelated</p>',marker,100),/marker/);
 assert.throws(()=>readJsonBlock(html,marker,5));
 assert.throws(()=>encodeJsonBlock(marker,raw,5));
});
