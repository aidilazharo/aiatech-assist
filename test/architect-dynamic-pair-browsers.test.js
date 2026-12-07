'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const host=fs.readFileSync(path.join(__dirname,'../src/lib/runtime/extension-runtime.js'),'utf8');
test('repository actual port is accepted and all four endpoints are opened once',async()=>{
 assert.doesNotMatch(host,/Repository server must use its configured default port|The repository default port .* is occupied/);
 const start=host.indexOf('async function openArchitectPairBrowsers('),end=host.indexOf('async function startArchitectOutputPair(',start);
 const openPair=new Function(host.slice(start,end)+'return openArchitectPairBrowsers;')();
 const endpoints={repository:{frontend:'http://127.0.0.1:5174/',backend:'http://127.0.0.1:3002/api/health'},prototype:{frontend:'http://127.0.0.1:5175/',backend:'http://127.0.0.1:3003/api/health'}};
 const opened=[];
 const result=await openPair('p',endpoints,{check:()=>{},onResult:async()=>{},open:async url=>{opened.push(url);return true;}});
 assert.deepEqual(opened,[endpoints.repository.frontend,endpoints.repository.backend,endpoints.prototype.frontend,endpoints.prototype.backend]);assert.deepEqual(result,[]);
 assert.match(host,/const browserFailures=openBrowser\?await openArchitectPairBrowsers/);
});
test('one failed browser opening does not prevent opening the other three',async()=>{
 const start=host.indexOf('async function openArchitectPairBrowsers('),end=host.indexOf('async function startArchitectOutputPair(',start);
 const openPair=new Function(host.slice(start,end)+'return openArchitectPairBrowsers;')();
 const urls={repository:{frontend:'http://127.0.0.1:5100/',backend:'http://127.0.0.1:5100/api/v1/health'},prototype:{frontend:'http://127.0.0.1:5101/',backend:'http://127.0.0.1:5101/api/v1/health'}};
 let count=0;const errors=await openPair('p',urls,{check:()=>{},onResult:async()=>{},open:async()=>++count!==2});
 assert.equal(count,4);assert.equal(errors.length,1);assert.match(errors[0],/Repository Backend/);
});
