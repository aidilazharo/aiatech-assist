'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createManager}=require('../src/project-git-branch-manager');
test('publishing an existing identical design opens and reuses the BR to development PR',async()=>{
 const sha='a'.repeat(40),dev='b'.repeat(40),value={schema:1,brId:'BR-0111',status:'approved'},refs={'BR-0111':sha,development:dev};let pr,created=0;
 const api=async(path,method='GET',data)=>{
  if(!path)return {full_name:'org/project',permissions:{pull:true,push:true},default_branch:'development'};
  if(path.startsWith('/git/matching-refs/')){const branch=path.split('/').at(-1);return refs[branch]?[{ref:'refs/heads/'+branch,object:{type:'commit',sha:refs[branch]}}]:[];}
  if(path.startsWith('/git/commits/'))return {sha,tree:{sha},message:'ATGV-BR: BR-0111'};
  if(path.startsWith('/contents/'))return {type:'file',path:'design/BR-0111/handoff.json',encoding:'base64',content:Buffer.from(JSON.stringify(value)).toString('base64')};
  if(path.startsWith('/compare/'))return {ahead_by:1};
  if(path.startsWith('/pulls?'))return pr?[pr]:[];
  if(path==='/pulls'&&method==='POST'){assert.equal(data.head,'BR-0111');assert.equal(data.base,'development');created++;return pr={number:42,html_url:'https://github.com/org/project/pull/42',head:{ref:data.head,repo:{full_name:'org/project'}},base:{ref:data.base,repo:{full_name:'org/project'}}};}
  throw Error('Unexpected '+path);
 };
 const manager=createManager({api,owner:'org',name:'project'});
 assert.equal((await manager.publishDesignPR('BR-0111',value)).prNumber,42);
 assert.equal((await manager.publishDesignPR('BR-0111',value)).prNumber,42);assert.equal(created,1);
});
