'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {releaseRef,taskRef,createService}=require('../src/cumulative-release');
const A='a'.repeat(40),B='b'.repeat(40),C='c'.repeat(40),D='d'.repeat(40),E='e'.repeat(40);
function fixture(){
 const base=releaseRef('APP'),branches={main:A,[base]:A},tracking={},parents={[A]:[],[B]:[A],[C]:[A,B],[D]:[C],[E]:[C,D]},prs=[],reviews=[],writes=[];
 const ancestor=(a,b)=>a===b||(parents[b]||[]).some(p=>ancestor(a,p));
 const response=(body,status=200)=>({status,body});
 const remote='https://github.com/owner/repo.git';
 const request=async(repo,token,method,suffix,payload)=>{
  if(method==='GET'&&suffix==='')return response({full_name:'owner/repo',default_branch:'main',permissions:{pull:true,push:true}});
  if(method==='GET'&&suffix.startsWith('/git/ref/heads/')){const name=suffix.slice('/git/ref/heads/'.length);return branches[name]?response({ref:'refs/heads/'+name,object:{type:'commit',sha:branches[name]}}):response({},404);}
  if(method==='POST'&&suffix==='/git/refs'){const name=payload.ref.slice(11);writes.push(name);branches[name]=payload.sha;return response({},201);}
  if(method==='GET'&&suffix.startsWith('/pulls?'))return response(prs.filter(p=>decodeURIComponent(suffix).includes('head=owner:'+p.head.ref+'&')));
  if(method==='POST'&&suffix==='/pulls'){const p={number:prs.length+1,state:'open',merged:false,mergeable:true,mergeable_state:'clean',draft:false,user:{id:1},head:{sha:branches[payload.head],ref:payload.head,repo:{full_name:'owner/repo'}},base:{sha:branches[base],ref:base,repo:{full_name:'owner/repo'}},html_url:'https://github.com/owner/repo/pull/'+(prs.length+1)};prs.push(p);return response(p,201);}
  if(method==='GET'&&/\/pulls\/\d+\/reviews/.test(suffix))return response(reviews);
  if(method==='GET'&&/\/pulls\/\d+$/.test(suffix))return response(prs[Number(suffix.split('/').pop())-1]);
  if(method==='GET'&&suffix.endsWith('check-runs?per_page=100'))return response({total_count:1,check_runs:[{status:'completed',conclusion:'success'}]});
  if(method==='GET'&&suffix.endsWith('status?per_page=100'))return response({total_count:0,state:'pending'});
  if(method==='PUT'&&suffix.endsWith('/merge')){const p=prs[Number(suffix.split('/')[2])-1];assert.equal(payload.sha,p.head.sha);assert.equal(payload.merge_method,'merge');branches[base]=p.head.sha===B?C:E;p.merged=true;p.state='closed';p.merged_at='2026-12-01';writes.push('merge:'+p.head.ref);return response({merged:true,sha:branches[base]});}
  throw Error('Unexpected '+method+' '+suffix);
 };
 const git=async(root,...args)=>{
  if(args[0]==='fetch'){const [source,dest]=args[3].split(':');tracking[dest]=branches[source.slice(11)];return '';}
  if(args[0]==='rev-parse')return tracking[args[1]]||'';
  if(args[0]==='merge-base'){if(ancestor(args[2],args[3]))return '';throw Error('not ancestor');}
  throw Error('Unexpected Git '+args.join(' '));
 };
 const driver={repository:async()=>({remote}),matchesGithubRepo:(url,owner,name)=>url==='https://github.com/'+owner+'/'+name+'.git'};
 const service=createService({owner:'owner',name:'repo',projectKey:'APP',token:'test',request,git,driver});
 return {service,base,branches,prs,reviews,writes};
}
test('stable Jira-keyed branches and invalid project protection',()=>{assert.equal(releaseRef('APP'),'release/app-integration');assert.equal(taskRef('APP-12'),'feature/app-12');assert.throws(()=>releaseRef('../main'));});
test('A then A+B then A+B+C: reviewed exact contributions advance only integration',async()=>{
 const f=fixture(),{service,base,branches,reviews,writes}=f;
 assert.equal((await service.ensureRelease('/repo',A)).sha,A);
 branches[taskRef('APP-1')]=B;
 const first=await service.mergeReviewed('/repo','APP-1',B,{create:true});
 assert.equal(first.merged,false);assert.equal(branches[base],A);
 reviews.push({user:{id:2},state:'APPROVED',commit_id:B});
 assert.equal((await service.mergeReviewed('/repo','APP-1',B)).releaseSha,C);
 assert.equal((await service.verifyIntegrated('/repo','APP-1',{required:true})).releaseSha,C);
 branches[taskRef('APP-2')]=D;
 reviews.length=0;reviews.push({user:{id:2},state:'APPROVED',commit_id:D});
 assert.equal((await service.mergeReviewed('/repo','APP-2',D,{create:true})).releaseSha,E);
 assert.equal(branches.main,A);
 assert.deepEqual(writes,['merge:feature/app-1','merge:feature/app-2']);
});
test('a stale branch or missing independent approval cannot integrate',async()=>{
 const f=fixture();f.branches[f.base]=C;f.branches[taskRef('APP-1')]=B;
 await assert.rejects(f.service.openPr('/repo','APP-1',B),/latest release/);
 f.branches[f.base]=A;f.reviews.push({user:{id:1},state:'APPROVED',commit_id:B});
 assert.equal((await f.service.mergeReviewed('/repo','APP-1',B,{create:true})).merged,false);
 await assert.rejects(f.service.verifyIntegrated('/repo','APP-1',{required:true}),/not merged/);
});

test('a deleted merged task branch retains verifiable PR evidence but an unmerged task does not',async()=>{
 const f=fixture(),branch=taskRef('APP-1');f.branches[branch]=B;f.reviews.push({user:{id:2},state:'APPROVED',commit_id:B});
 await f.service.mergeReviewed('/repo','APP-1',B,{create:true});delete f.branches[branch];
 assert.equal((await f.service.verifyIntegrated('/repo','APP-1',{required:true})).head,B);
 await assert.rejects(f.service.verifyIntegrated('/repo','APP-2',{required:true}),/No published contribution/);
 f.branches[f.base]=A;await assert.rejects(f.service.verifyIntegrated('/repo','APP-1',{required:true}),/does not match/);
});
