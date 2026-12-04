'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const policy=require('../src/lib/updates/aiamalaysia-branches');
const [extension,library]=policy.REPOSITORIES;
function fixture(repository,{missing=false,newer=true}={}){
 const seen=[];
 const request=async url=>{
  seen.push(url);const dev=url.endsWith('/development')||url.endsWith('b'.repeat(40));
  if(missing&&dev)throw Error('HTTP 404');
  if(url.includes('/commits/'))return Buffer.from(JSON.stringify({sha:(dev?'b':'a').repeat(40),commit:{committer:{date:dev?'2026-12-04T00:00:00Z':'2026-12-03T00:00:00Z'}}}));
  const version=dev&&newer?'1.2.0':'1.1.0';
  const text=url.includes('/VERSION?')?version:JSON.stringify(repository===extension?{name:'atgv-aiatech-assist',version}:{schema:1,version});
  return Buffer.from(JSON.stringify({type:'file',encoding:'base64',content:Buffer.from(text).toString('base64')}));
 };
 return {request,seen};
}
for(const repo of [extension,library])test(repo+' checks both branches, chooses higher version and handles a missing branch',async()=>{
 const f=fixture(repo),r=await policy.inspect(repo,f.request);
 assert.equal(policy.newest(r.branches).ref,'development');
 assert.ok(f.seen.some(x=>x.endsWith('/commits/main')));
 assert.ok(f.seen.some(x=>x.endsWith('/commits/development')));
 assert.equal(policy.annotate({release:{version:'1.1.0'},latest:{version:'1.1.0'}},r).release,null);
 const fallback=await policy.inspect(repo,fixture(repo,{missing:true}).request);
 assert.equal(policy.newest(fallback.branches).ref,'main');assert.equal(fallback.warnings.length,1);
});
test('same version uses latest commit and does not replace verified release with branch files',async()=>{
 const r=await policy.inspect(extension,fixture(extension,{newer:false}).request);
 assert.equal(policy.newest(r.branches).ref,'development');
 const release={version:'1.1.0',tag:'v1.1.0'};
 assert.equal(policy.annotate({release,latest:release},r).release,release);
});
test('non-AIA repositories never receive development branch requests',async()=>{
 let called=false;assert.deepEqual(await policy.inspect('aidilazharo/aiatech-assist',async()=>{called=true;}),{branches:[],warnings:[]});assert.equal(called,false);
 assert.equal(policy.allowed('aidilazharo/tech-stacks-skills','development'),false);
});
