'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const gate=require('../src/production-release-gate');
const {createService,releaseRef}=require('../src/cumulative-release');
const A='a'.repeat(40),B='b'.repeat(40),C='c'.repeat(40);
function rows(){
 const make=(n,role,phase,summary,parentKey='APP-10')=>({key:'APP-'+n,type:'Sub-task',parentKey,summary,labels:['BR-001-'+phase,'atgv-role-'+role],statusCategory:'done',assigneeId:role,created:'2026-01-01'});
 return [make(1,'software-developer','A1','Develop login'),make(2,'qa-engineer','B1','Execute QA'),make(3,'uat-tester','C1','Execute UAT'),{...make(4,'release-manager','D1','Deploy to production'),statusCategory:'new'},{key:'APP-10',type:'Epic',summary:'BR-001 Login',labels:['BR-001-E1'],statusCategory:'new',created:'2026-01-01'}];
}
const text=x=>x;
const eligible={'qa-engineer':new Set(['qa-engineer']),'uat-tester':new Set(['uat-tester'])};
function proof(plan){return {verifyContribution:async key=>({head:A,releaseSha:plan.sha}),readComments:async key=>{const row=plan.quality.find(x=>x.key===key),role=gate.role(row);return [{author:{accountId:role},body:gate.marker(role,plan.sha,key)+'\nEvidence: integration report'}];},eligible,text};}
test('production gate defers only deployment and aggregate closure and requires QA/UAT and integrated tasks',async()=>{
 const p=gate.plan(rows(),B);assert.deepEqual(p.blockers,[]);assert.deepEqual(p.deployment,['APP-4']);assert.equal(p.required.length,3);assert.equal(p.code.length,1);
 assert.equal((await gate.verify(p,proof(p))).ready,true);
 const bad=rows();bad[0].statusCategory='new';const blocked=gate.plan(bad,B);assert.ok(blocked.blockers.length);await assert.rejects(gate.verify(blocked,proof(blocked)),/blocked/);
});
test('old SHA, wrong author and missing merge evidence do not satisfy release',async()=>{
 const p=gate.plan(rows(),B),opts=proof(p);
 await assert.rejects(gate.verify(p,{...opts,readComments:async key=>[{author:{accountId:'qa-engineer'},body:gate.marker('qa-engineer',A,key)+'\nEvidence: old'}]}),/sign-off/);
 await assert.rejects(gate.verify(p,{...opts,readComments:async key=>[{author:{accountId:'other'},body:gate.marker('qa-engineer',B,key)+'\nEvidence: forged'}]}),/sign-off/);
 await assert.rejects(gate.verify(p,{...opts,verifyContribution:async()=>({head:A,releaseSha:A})}),/Missing exact integrated/);
});
function fixture(){
 const base=releaseRef('APP'),branches={main:A,[base]:B},refs={},reviews=[],checks=[],writes=[];let pr=null,deployments=[],states=[];
 const repo={full_name:'owner/repo'},wrap=body=>({status:200,body});
 const request=async(_,token,method,url,data)=>{
  if(method==='GET'&&url==='')return wrap({...repo,default_branch:'main',permissions:{pull:true,push:true}});
  if(method==='GET'&&url.startsWith('/git/ref/heads/')){const key=url.slice(15);return branches[key]?wrap({ref:'refs/heads/'+key,object:{type:'commit',sha:branches[key]}}):{status:404};}
  if(method==='GET'&&url.startsWith('/pulls?'))return wrap(pr?[pr]:[]);
  if(method==='POST'&&url==='/pulls'){writes.push('open');assert.equal(data.base,'main');pr={number:1,state:'open',merged:false,mergeable:true,mergeable_state:'clean',draft:false,user:{id:1},head:{sha:B,ref:base,repo},base:{sha:A,ref:'main',repo},html_url:'https://github.com/owner/repo/pull/1'};return{status:201,body:pr};}
  if(method==='GET'&&url==='/branches/main')return wrap({protected:true,commit:{sha:branches.main}});
  if(method==='GET'&&url==='/pulls/1')return wrap(pr);
  if(method==='GET'&&url.includes('/reviews?'))return wrap(reviews);
  if(method==='GET'&&url.includes('/check-runs?'))return wrap({total_count:checks.length,check_runs:checks});
  if(method==='GET'&&url.includes('/status?'))return wrap({total_count:0,state:'pending'});
  if(method==='PUT'&&url==='/pulls/1/merge'){assert.equal(data.sha,B);writes.push('merge');branches.main=C;pr={...pr,merged:true,merged_at:'2026-12-01',state:'closed',merge_commit_sha:C};return wrap({merged:true,sha:C});}
  if(method==='GET'&&url.startsWith('/deployments?'))return wrap(deployments);
  if(method==='GET'&&url==='/deployments/1/statuses?per_page=100')return wrap(states);
  throw Error('Unexpected '+method+' '+url);
 };
 const git=async(root,...args)=>{if(args[0]==='fetch'){const [src,dest]=args[3].split(':');refs[dest]=branches[src.slice(11)];return '';}if(args[0]==='rev-parse')return refs[args[1]];if(args[0]==='merge-base'){const rank={[A]:0,[B]:1,[C]:2};if(rank[args[2]]<=rank[args[3]])return '';throw Error('not ancestor');}throw Error('Unexpected Git '+args);};
 const driver={repository:async()=>({remote:'https://github.com/owner/repo.git'}),matchesGithubRepo:()=>true};
 return {service:createService({owner:'owner',name:'repo',projectKey:'APP',token:'token',request,git,driver}),reviews,checks,writes,branches,deploy:()=>{deployments=[{id:1,sha:C,environment:'production'}];states=[{state:'success',environment:'production'}];}};
}
test('production opens reviewed PR only after readiness and requires positive checks and independent approval',async()=>{
 const f=fixture(),opts={validate:async()=>{}};
 await assert.rejects(f.service.production('/repo',B,{validate:async()=>{throw Error('not ready');}}),/not ready/);assert.deepEqual(f.writes,[]);
 assert.equal((await f.service.production('/repo',B,opts)).merged,false);
 await assert.rejects(f.service.production('/repo',B,{...opts,merge:true}),/Independent approval/);
 f.reviews.push({user:{id:2},state:'APPROVED',commit_id:B});
 await assert.rejects(f.service.production('/repo',B,{...opts,merge:true}),/Successful production checks/);
 f.checks.push({status:'completed',conclusion:'success'});
 assert.equal((await f.service.production('/repo',B,{...opts,merge:true})).mainSha,C);
 assert.deepEqual(f.writes,['open','merge']);
 await assert.rejects(f.service.verifyProductionDeployment('/repo'),/No production deployment/);
 f.deploy();assert.equal((await f.service.verifyProductionDeployment('/repo')).commit,C);
});
