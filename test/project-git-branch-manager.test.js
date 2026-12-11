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

test('approved design publication is non-force, repeat is idempotent, and retains concurrent developer history',async()=>{
 const refs=new Map([['refs/heads/main',A],['refs/heads/development',A],['refs/heads/BR-0111',A]]),commits=new Map([[A,{sha:A,tree:{sha:A},message:'baseline'}]]),content=new Map(),trees=new Map(),writes=[];
 const treeId='c'.repeat(40),commitId='d'.repeat(40);
 const api=async(path,method='GET',data)=>{
  if(!path)return {full_name:'org/project',default_branch:'main',permissions:{pull:true,push:true}};
  if(path.startsWith('/git/matching-refs/')){const prefix='refs/'+path.slice('/git/matching-refs/'.length);return [...refs].filter(([ref])=>ref.startsWith(prefix)).map(([ref,sha])=>({ref,object:{type:'commit',sha}}));}
  if(path.startsWith('/contents/')){const sha=path.split('ref=')[1],value=content.get(sha);if(!value)throw Object.assign(Error('missing'),{status:404});return {type:'file',path:'design/BR-0111/handoff.json',encoding:'base64',content:Buffer.from(value).toString('base64'),size:Buffer.byteLength(value)};}
  if(path.startsWith('/git/commits/')&&method==='GET')return commits.get(path.split('/').at(-1));
  if(path==='/git/trees'&&method==='POST'){trees.set(treeId,data.tree[0].content);return {sha:treeId};}
  if(path==='/git/commits'&&method==='POST'){commits.set(commitId,{sha:commitId,tree:{sha:treeId},message:data.message});content.set(commitId,trees.get(treeId));return {sha:commitId};}
  if(path.startsWith('/compare/'))return {status:'behind',behind_by:1};
  if(path==='/git/refs/heads/BR-0111'&&method==='PATCH'){writes.push(data);assert.equal(data.force,false);refs.set('refs/heads/BR-0111',data.sha);return {};}
  throw Error('Unexpected API call '+path);
 };
 const service=createManager({api,owner:'org',name:'project'}),value={schema:1,brId:'BR-0111',status:'approved',generatedAt:'2026-12-01T00:00:00Z',reviewedAt:'2026-12-01T01:00:00Z',prototype:{screens:[]}};
 assert.equal((await service.publishDesign('BR-0111',value)).sha,commitId);assert.equal(writes.length,1);
 assert.equal((await service.publishDesign('BR-0111',value)).created,false);assert.equal(writes.length,1);
 commits.set(commitId,{sha:commitId,tree:{sha:treeId},message:'pre development\nATGV-BR: BR-0111'});
 await assert.rejects(service.publishDesign('BR-0111',{...value,generatedAt:'2026-12-02T00:00:00Z'}),/Developer stage already committed/);assert.equal(writes.length,1);
});
