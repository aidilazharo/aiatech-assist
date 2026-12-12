'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createManager}=require('../src/project-git-branch-manager');
test('publishing an existing identical design opens and reuses the BR to development PR',async()=>{
 const sha='a'.repeat(40),dev='b'.repeat(40),value={schema:1,brId:'BR-0111',status:'approved'},refs={'BR-0111':sha,development:dev};let pr,created=0;
 const api=async(path,method='GET',data)=>{
  if(!path)return {full_name:'org/project',permissions:{pull:true,push:true},default_branch:'development'};
  if(path.startsWith('/git/matching-refs/')){const branch=path.split('/').at(-1);return refs[branch]?[{ref:'refs/heads/'+branch,object:{type:'commit',sha:refs[branch]}}]:[];}
  if(path.startsWith('/git/commits/'))return {sha,tree:{sha},message:'ATGV-BR: BR-0111'};
  if(path.startsWith('/contents/')&&path.endsWith('ref='+dev))throw Object.assign(Error('missing'),{status:404});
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

test('merged PR must contain the current design in both its head and development',async()=>{
 const head='a'.repeat(40),dev='b'.repeat(40),value={schema:1,brId:'BR-0111',status:'approved',revisionNumber:2};let merged=true,integrated=value;
 const pr={number:42,merged_at:'2026-12-12',head:{ref:'BR-0111',sha:head,repo:{full_name:'org/project'}},base:{ref:'development',repo:{full_name:'org/project'}}};
 const api=async(path)=>{
  if(!path)return {full_name:'org/project',permissions:{pull:true,push:true}};
  if(path.startsWith('/git/matching-refs/'))return [{ref:'refs/heads/development',object:{type:'commit',sha:dev}}];
  if(path.startsWith('/contents/'))return {type:'file',path:'design/BR-0111/handoff.json',encoding:'base64',content:Buffer.from(JSON.stringify(path.endsWith(dev)?integrated:value)).toString('base64')};
  if(path.startsWith('/pulls?'))return [pr];
  if(path==='/pulls/42')return {...pr,merged};
  throw Error('Unexpected '+path);
 };
 const manager=createManager({api,owner:'org',name:'project'});
 assert.equal((await manager.mergedDesignPR('BR-0111',value)).prNumber,42);
 assert.equal((await manager.publishDesignPR('BR-0111',value)).merged,true);
 merged=false;assert.equal(await manager.mergedDesignPR('BR-0111',value),null);
 merged=true;integrated={...value,revisionNumber:1};assert.equal(await manager.mergedDesignPR('BR-0111',value),null);
});

test('design publication button uses Approve and Publish label',()=>{
 const html=require('node:fs').readFileSync(require('node:path').join(__dirname,'../src/lib/webview/dashboard-html.js'),'utf8');
 assert.match(html,/id="uxPublishDesign" class="secondary" disabled>Approve and Publish<\/button>/);
 assert.doesNotMatch(html,/id="uxPublishDesign"[^>]*>Publish Design<\/button>/);
});

test('verified branch publication is independent of PR inventory or merge status',async()=>{
 const id='BR-057',sha='a'.repeat(40),value={schema:1,brId:id,status:'approved'};let saved=value;
 const manager=createManager({owner:'org',name:'project',api:async path=>{
  if(!path)return {full_name:'org/project',permissions:{pull:true}};
  if(path.startsWith('/git/matching-refs/'))return [{ref:'refs/heads/'+id,object:{type:'commit',sha}}];
  if(path.startsWith('/contents/'))return {type:'file',path:'design/'+id+'/handoff.json',encoding:'base64',content:Buffer.from(JSON.stringify(saved)).toString('base64')};
  throw Error('PR access must not be necessary: '+path);
 }});
 assert.equal((await manager.publishedDesign(id,value)).published,true);saved={...value,revisionNumber:2};assert.equal(await manager.publishedDesign(id,value),null);
});
