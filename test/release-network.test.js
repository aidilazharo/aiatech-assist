'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const net=require('../src/lib/updates/release-network');
const url=new URL('https://api.github.com/repos/example/repo/releases');
test('explicit VS Code proxy precedes environment and NO_PROXY excludes matching domains',()=>{
 const proxy=net.proxyFor(url,{settings:{proxy:'http://proxy.example:8080'},env:{HTTPS_PROXY:'http://other.example:3128'}});
 assert.equal(proxy.hostname,'proxy.example');assert.equal(proxy.port,8080);
 assert.equal(net.proxyFor(url,{settings:{},env:{HTTPS_PROXY:'http://proxy.example:8080',NO_PROXY:'.github.com'}}),null);
 assert.equal(net.proxyFor(url,{settings:{support:'off',proxy:'http://proxy.example:8080'},env:{}}),null);
});
test('reject unsafe proxy URLs and decode proxy auth only for CONNECT',()=>{
 assert.throws(()=>net.proxyFor(url,{settings:{proxy:'socks5://proxy.example:1080'},env:{}}),/Unsupported/);
 const proxy=net.proxyFor(url,{settings:{proxy:'https://alice:p%40ss@proxy.example'},env:{}});
 assert.equal(proxy.authorization,'Basic '+Buffer.from('alice:p@ss').toString('base64'));
 assert.equal(proxy.port,443);
});
test('retry temporary connectivity once, never retry permission denial',async()=>{
 let calls=0;
 assert.equal(await net.withRetry(async()=>{if(++calls===1)throw Object.assign(Error('dns'),{code:'ENOTFOUND'});return 'ok';},{sleep:async()=>{}}),'ok');
 assert.equal(calls,2);
 calls=0;await assert.rejects(net.withRetry(async()=>{calls++;throw Error('HTTP 403');},{sleep:async()=>{}}),/403/);assert.equal(calls,1);
});
test('aggregate identical network failures without duplicating the repository names',()=>{
 const e=Object.assign(Error('getaddrinfo ENOTFOUND api.github.com'),{code:'ENOTFOUND'});
 const out=net.aggregate('extension',[{status:'rejected',reason:e},{status:'rejected',reason:e}],['one','two']);
 assert.match(out.message,/DNS resolution failed/);assert.match(out.message,/ENOTFOUND/);assert.doesNotMatch(out.message,/one|two/);
});
