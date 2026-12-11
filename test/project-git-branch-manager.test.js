'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createManager}=require('../src/project-git-branch-manager');
const A='a'.repeat(40),B='b'.repeat(40);
function fixture({write=true,concurrent=false}={}){
 const refs=new Map([['refs/heads/main',A]]),writes=[];
 const api=async(path,method='GET',data)=>{
  if(!path)return {full_name:'org/project',default_branch:'main',permissions:{pull:true,push:write}};
  if(path.startsWith('/git/matching-refs/')){const prefix='refs/'+path.slice('/git/matching-refs/'.length);return [...refs].filter(([ref])=>ref.startsWith(prefix)).map(([ref,sha])=>({ref,object:{type:'commit',sha}}));}
  if(path==='/git/refs'&&method==='POST'){writes.push(data);if(concurrent&&data.ref==='refs/heads/BR-0111'){refs.set(data.ref,B);throw Error('already exists');}refs.set(data.ref,data.sha);return {};}
  throw Error('Unexpected API call '+path);
 };
 return {service:createManager({api,owner:'org',name:'project'}),refs,writes};
}
test('creates development then exact BR branch, repeat is read-only',async()=>{
 const {service,refs,writes}=fixture();assert.equal((await service.br('BR-0111')).sha,A);assert.equal(refs.get('refs/heads/development'),A);
 assert.equal(writes.length,2);assert.equal((await service.br('BR-0111')).created,false);assert.equal(writes.length,2);
});
test('existing BR and development are preserved even with read-only credentials',async()=>{
 const {service,refs,writes}=fixture({write:false});refs.set('refs/heads/development',A);refs.set('refs/heads/BR-0111',B);
 assert.equal((await service.br('BR-0111')).sha,B);assert.equal(writes.length,0);
});
test('missing branch with read-only credentials fails without writes',async()=>{
 const {service,writes}=fixture({write:false});await assert.rejects(service.br('BR-0111'),/write permission/);assert.equal(writes.length,0);
});
test('concurrent provisioning preserves existing remote head',async()=>{
 const {service,refs,writes}=fixture({concurrent:true});assert.equal((await service.br('BR-0111')).sha,B);assert.equal(refs.get('refs/heads/BR-0111'),B);assert.equal(writes.length,2);
});
test('invalid BR is rejected without remote writes',async()=>{
 const {service,writes}=fixture();await assert.rejects(service.br('main'),/Invalid Business Requirement/);assert.equal(writes.length,0);
});
