'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {publish,inventory,forbidden}=require('../src/repo-sync-push-guard');
const old='a'.repeat(40),next='b'.repeat(40),args=['push','--force-with-lease=refs/heads/BR-001:'+old,'https://github.com/org/repo','HEAD:refs/heads/BR-001'];
test('HTTP 403 is explained and never retried',async()=>{
 let calls=[];
 await assert.rejects(publish({git:async a=>{calls.push(a);if(!a.includes('--dry-run'))throw Error('RPC failed; HTTP 403 curl 22');},args,readRemote:async()=>old,expected:old,commit:next}),e=>e.code==='ATGV_DESTINATION_HTTP_403'&&/SSO/.test(e.message));
 assert.equal(calls.length,2);assert.ok(calls[0].includes('--dry-run'));
 assert.equal(forbidden(Error('curl 22 The requested URL returned error: 403')),true);
});
test('lost response after accepted commit is recovered',async()=>{
 let tip=old;await publish({git:async a=>{if(!a.includes('--dry-run')){tip=next;throw Error('disconnect');}},args,readRemote:async()=>tip,expected:old,commit:next});assert.equal(tip,next);
});
test('HTTP2 fallback uses HTTP/1.1 without TLS bypass',async()=>{
 let calls=[],tip=old;await publish({git:async a=>{calls.push(a);if(!a.includes('--dry-run')&&!a.includes('http.version=HTTP/1.1'))throw Error('curl 92 HTTP/2 stream error');if(!a.includes('--dry-run'))tip=next;},args,readRemote:async()=>tip,expected:old,commit:next});
 assert.equal(tip,next);assert.equal(calls.length,4);assert.ok(calls[3].includes('http.version=HTTP/1.1'));assert.ok(!calls.flat().some(a=>/sslVerify=false/i.test(a)));
});
test('blob limit and deduplication',()=>{
 const row=(sha,size,name)=>'100644 blob '+sha+' '+size+'\t'+name+'\0';
 assert.equal(inventory(row(old,100,'a')+row(old,100,'b')).bytes,100);
 assert.equal(inventory(row(old,999999999,'a'),new Set([old])).count,0);
 assert.throws(()=>inventory(row(next,104857601,'large.bin')),/100 MiB/);
});
