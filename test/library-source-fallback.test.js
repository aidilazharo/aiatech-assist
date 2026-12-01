'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const f=require('../src/lib/updates/library-source-fallback');
const config={repositoryUrl:f.PRIMARY,authentication:'token',ref:'main'};
const remote={repository:f.FALLBACK_REPO,private:false,version:'0.0.11',sha:'a'.repeat(40)};
test('403 and 404 select the verified public source without forwarding private PAT',async()=>{
 for(const code of [403,404]){
  const calls=[];
  const result=await f.resolve(config,{tokenFor:async()=> 'secret',remoteVersion:async(c,t)=>{calls.push([c.repositoryUrl,t]);if(c.repositoryUrl===f.PRIMARY)throw Error('HTTP '+code);return remote;}});
  assert.deepEqual(calls,[[f.PRIMARY,'secret'],[f.FALLBACK,'']]);
  assert.equal(result.config.authentication,'public');assert.equal(result.fallback,true);
 }
});
test('network error and unexpected repository identity do not activate fallback',async()=>{
 await assert.rejects(f.resolve(config,{tokenFor:async()=>'',remoteVersion:async()=>{throw Error('timeout');}}),/timeout/);
 await assert.rejects(f.resolve(config,{tokenFor:async()=>'',remoteVersion:async(c)=>{if(c.repositoryUrl===f.PRIMARY)throw Error('HTTP 404');return {...remote,private:true};}}),/could not be verified/);
});
test('previous verified public source is allowed but arbitrary saved source is not',()=>{
 assert.equal(f.selectedConfig({repositoryUrl:f.FALLBACK,authentication:'public'},x=>x).repositoryUrl,f.FALLBACK);
 assert.equal(f.selectedConfig({repositoryUrl:'https://example.com/evil',authentication:'public'},x=>x).repositoryUrl,f.PRIMARY);
 assert.equal(f.selectedConfig({repositoryUrl:f.FALLBACK,authentication:'token'},x=>x).repositoryUrl,f.PRIMARY);
});
test('update error does not display repository URLs or paths',()=>{
 const message=f.safeMessage('HTTP 404 from api.github.com GET /repos/'+f.FALLBACK_REPO+': Not Found '+f.FALLBACK);
 assert.match(message,/HTTP 404/);assert.doesNotMatch(message,/aidilazharo|https:\/\/|\/repos\//);
});


test('explicit Retry uses public source even when private credentials are absent',async()=>{
 const calls=[];const result=await f.resolve(config,{retryBoth:true,tokenFor:async()=>{throw Error('Configure a read-only GitHub token');},remoteVersion:async(c,t)=>{calls.push([c.repositoryUrl,t]);return remote;}});
 assert.deepEqual(calls,[[f.FALLBACK,'']]);assert.equal(result.fallback,true);
});
test('explicit Retry switches from public to private after a failed installation',async()=>{
 const calls=[],accepted=[];const result=await f.resolve({repositoryUrl:f.FALLBACK,authentication:'public',ref:'main'},{retryBoth:true,tokenFor:async()=> 'secret',remoteVersion:async(c,t)=>{calls.push([c.repositoryUrl,t]);return c.repositoryUrl===f.FALLBACK?remote:{repository:'aiamalaysia/my-fow-technology-app-techassists-enterprise-skills',private:true,sha:'b'.repeat(40),version:'0.0.11'};},accept:async r=>{accepted.push(r.config.repositoryUrl);if(r.fallback)throw Error('clone failed');return 'verified';}});
 assert.deepEqual(calls,[[f.FALLBACK,''],[f.PRIMARY,'secret']]);assert.deepEqual(accepted,[f.FALLBACK,f.PRIMARY]);assert.equal(result.accepted,'verified');assert.equal(result.fallback,false);
});
test('explicit Retry reports both failures without exposing source URLs',async()=>{
 await assert.rejects(f.resolve(config,{retryBoth:true,tokenFor:async()=>{throw Error('missing token');},remoteVersion:async()=>{throw Error('HTTP 404 '+f.FALLBACK);}}),e=>/Both approved Library sources failed/.test(e.message)&&!/https:/.test(e.message));
});


test('stale dedicated Library token falls back to the saved GitHub account before public source',async()=>{
 const calls=[];const result=await f.resolve(config,{retryBoth:true,tokenFor:async()=>['stale','account'],remoteVersion:async(c,t)=>{calls.push([c.repositoryUrl,t]);if(t==='stale')throw Error('HTTP 403');return {repository:'aiamalaysia/my-fow-technology-app-techassists-enterprise-skills',private:true,sha:'b'.repeat(40),version:'0.0.11'};}});
 assert.deepEqual(calls,[[f.PRIMARY,'stale'],[f.PRIMARY,'account']]);assert.equal(result.token,'account');
});
test('all private credentials denied then anonymous public source',async()=>{
 const calls=[];const result=await f.resolve(config,{retryBoth:true,tokenFor:async()=>['stale','account'],remoteVersion:async(c,t)=>{calls.push([c.repositoryUrl,t]);if(c.repositoryUrl===f.PRIMARY)throw Error('HTTP 401');return remote;}});
 assert.deepEqual(calls,[[f.PRIMARY,'stale'],[f.PRIMARY,'account'],[f.FALLBACK,'']]);assert.equal(result.fallback,true);
});

test('sanitized DNS diagnostic preserves the actual GitHub hostname',()=>{
 const message=f.safeMessage('getaddrinfo ENOTFOUND api.github.com /repos/'+f.FALLBACK_REPO);
 assert.match(message,/ENOTFOUND api\.github\.com/);assert.doesNotMatch(message,/aidilazharo|\/repos\//);
});
