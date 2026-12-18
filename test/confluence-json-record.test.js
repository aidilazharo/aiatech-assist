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
test('Confluence runtime rejects legacy storage without overwriting it',()=>{
 const legacy='<p>'+marker+'eyJzY2hlbWEiOjF9</p>';
 assert.throws(()=>readJsonBlock(legacy,marker,4096),{code:'ATGV_CONFLUENCE_JSON_MIGRATION_REQUIRED'});
 assert.throws(()=>readJsonBlock('<pre data-atgv-approved-jira-template="1">eyJzY2hlbWEiOjF9</pre>','ATGV_APPROVED_JIRA_TEMPLATE_V1:',4096),{code:'ATGV_CONFLUENCE_JSON_MIGRATION_REQUIRED'});
 assert.throws(()=>readJsonBlock('<pre>ATGV_TEST_V1_JSON:\nnot JSON</pre>',marker,4096),/Invalid Confluence JSON record/);
});
test('Confluence record marker and byte limits fail closed',()=>{
 const raw=JSON.stringify({value:'中文'});
 const html=encodeJsonBlock(marker,raw,100);
 assert.throws(()=>readJsonBlock(html+html,marker,100),/marker/);
 assert.throws(()=>readJsonBlock('<p>unrelated</p>',marker,100),/marker/);
 assert.throws(()=>readJsonBlock(html,marker,5));
 assert.throws(()=>encodeJsonBlock(marker,raw,5));
});

test('Confluence serialization of nonbreaking spaces preserves exact stored JSON',()=>{
 const raw=JSON.stringify({scope:'Schoolday\u00a0Club',literal:'&nbsp;'});
 const html=encodeJsonBlock(marker,raw,4096);
 assert.equal(readJsonBlock(html.replace('\u00a0','&nbsp;'),marker,4096),raw);
});

test('refreshing the managed JSON keeps all surrounding Confluence storage byte-for-byte',()=>{
 const {readJsonBlock,replaceJsonBlock}=require('../src/confluence-json-record');
 const marker='MANAGED:',before='<p>Keep &amp; retain</p><pre data-local-id="note"> MANAGED_JSON:\n';
 const after='</pre><p>Outside &lt;details&gt;</p>';
 const original=before+'{"value":"old"}'+after;
 const next=replaceJsonBlock(original,marker,'{"value":"<new>&"}',500);
 assert.equal(next,before+'{"value":"&lt;new&gt;&amp;"}'+after);
 assert.equal(readJsonBlock(next,marker,500),'{"value":"<new>&"}');
 assert.throws(()=>replaceJsonBlock(original+original,marker,'{}',500),/Missing or invalid/);
});
