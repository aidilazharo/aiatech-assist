'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const f=require('../src/lib/updates/library-source-fallback');
const config={repositoryUrl:f.PRIMARY,authentication:'token',ref:'main'};
const upstream={repository:f.FALLBACK_REPO,private:false,version:'0.0.11',sha:'a'.repeat(40)};
const mirror={repository:'aiamalaysia/my-fow-technology-app-techassists-enterprise-skills',private:true,version:'0.0.11',sha:'b'.repeat(40)};
test('check both approved origins with the shared credential and select verified upstream when the corporate identity is invalid',async()=>{
 const calls=[];
 const result=await f.resolve(config,{tokenFor:async c=>{assert.equal(c.authentication,'token');return 'account';},remoteVersion:async(c,t)=>{calls.push([c.repositoryUrl,t]);return upstream;}});
 assert.deepEqual(calls.sort(),[[f.PREFERRED,'account'],[f.ALTERNATE,'account']].sort());assert.equal(result.config.authentication,'public');assert.equal(result.remote,upstream);
});
test('missing saved credentials still permit anonymous upstream access',async()=>{
 const calls=[];
 const result=await f.resolve(config,{tokenFor:async()=>{throw Error('missing token');},remoteVersion:async(c,t)=>{calls.push([c.repositoryUrl,t]);return upstream;}});
 assert.deepEqual(calls,[[f.PREFERRED,'']]);assert.equal(result.remote,upstream);
});
test('public access failure tries anonymous then authenticated mirror',async()=>{
 for(const status of [401,403,404]){
  const calls=[];
  const result=await f.resolve(config,{retryBoth:true,tokenFor:async()=> 'account',remoteVersion:async(c,t)=>{calls.push([c.repositoryUrl,t]);if(c.repositoryUrl===f.PREFERRED)throw Error('HTTP '+status);return mirror;}});
  assert.deepEqual(calls.sort(),[[f.PREFERRED,'account'],[f.PREFERRED,''],[f.ALTERNATE,'account']].sort());assert.equal(result.remote,mirror);assert.equal(result.fallback,true);
 }
});
test('rate-limit response skips another upstream request and tries mirror',async()=>{
 const calls=[];
 const result=await f.resolve(config,{retryBoth:true,tokenFor:async()=> 'account',remoteVersion:async(c,t)=>{calls.push([c.repositoryUrl,t]);if(c.repositoryUrl===f.PREFERRED)throw Error('HTTP 403 API rate limit exceeded');return mirror;}});
 assert.deepEqual(calls.sort(),[[f.PREFERRED,'account'],[f.ALTERNATE,'account']].sort());assert.equal(result.remote,mirror);
});
test('explicit retry tries the alternate after a failed verified installation',async()=>{
 const accepted=[];
 const result=await f.resolve({...config,repositoryUrl:f.PREFERRED},{retryBoth:true,tokenFor:async()=> 'account',remoteVersion:async c=>c.repositoryUrl===f.PREFERRED?upstream:mirror,accept:async r=>{accepted.push(r.config.repositoryUrl);if(r.config.repositoryUrl===f.PREFERRED)throw Error('clone failed');return 'verified';}});
 assert.deepEqual(accepted,[f.PREFERRED,f.ALTERNATE]);assert.equal(result.accepted,'verified');
});
test('unexpected identity is never accepted and noninteractive check does not activate fallback after integrity failure',async()=>{
 await assert.rejects(f.resolve(config,{tokenFor:async()=>'',remoteVersion:async()=>({...upstream,private:true})}),/could not be verified/);
 await assert.rejects(f.resolve(config,{tokenFor:async()=>'',remoteVersion:async()=>{throw Error('timeout');}}),/timeout/);
});
test('saved approved source is retained for offline reads, unknown source defaults to upstream',()=>{
 assert.equal(f.selectedConfig({repositoryUrl:f.FALLBACK,authentication:'public'},x=>x).repositoryUrl,f.FALLBACK);
 assert.equal(f.selectedConfig({repositoryUrl:'https://example.com/evil',authentication:'public'},x=>x).repositoryUrl,f.PREFERRED);
 assert.equal(f.selectedConfig(config,x=>x).repositoryUrl,f.PRIMARY);
});
test('explicit retry identifies both failed sources but redacts repository URLs',async()=>{
 await assert.rejects(f.resolve(config,{retryBoth:true,tokenFor:async()=> 'account',remoteVersion:async()=>{throw Error('HTTP 404 '+f.FALLBACK);}}),e=>/First attempt \(aidilazharo\)/.test(e.message)&&/alternative attempt \(aiamalaysia\)/.test(e.message)&&!/https:/.test(e.message));
});
test('sanitized DNS diagnostic preserves the actual GitHub hostname',()=>{
 const message=f.safeMessage('getaddrinfo ENOTFOUND api.github.com /repos/'+f.FALLBACK_REPO);
 assert.match(message,/ENOTFOUND api\.github\.com/);assert.doesNotMatch(message,/aidilazharo|\/repos\//);
});

test('higher corporate development version wins and its verified branch is passed to the pull',async()=>{
 const result=await f.resolve(config,{tokenFor:async()=> 'account',remoteVersion:async c=>c.repositoryUrl===f.PREFERRED?upstream:{...mirror,version:'0.0.12',ref:'development'},accept:async r=>r.config.ref});
 assert.equal(result.config.ref,'development');assert.equal(result.accepted,'development');assert.equal(result.remote.version,'0.0.12');
});
