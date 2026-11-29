'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const refs=require('../src/project-role-repository');
const baseline=require('../src/developer-revision-baseline');
const sha='a'.repeat(40),next='b'.repeat(40);
function fixture(overrides={}){
 const driver={repository:async()=>({root:'/repo',remote:'https://github.com/acme/app.git',sha,branch:'main',clean:false,...overrides}),matchesGithubRepo:(r,o,n)=>r==='https://github.com/'+o+'/'+n+'.git'};
 const sources={'frontend/package.json':'{"dependencies":{"react":"19"}}','frontend/src/theme.css':':root {--brand: red}','frontend/src/App.tsx':'export function App(){return <main/>}','backend/src/api.ts':'export const route="/api/v1/health"','frontend/tests/app.test.ts':'test("renders",()=>expect(true).toBe(true))','.env':'SECRET','frontend/credentials.json':'secret','backend/src/config.ts':'password = "do-not-expose"'};
 const calls=[];const git=async(root,...args)=>{calls.push(args);return args[0]==='ls-tree'?Object.entries(sources).map(([n,c])=>'100644 blob '+sha+' '+c.length+'\t'+n).join('\n'):sources[args[1].split(':').slice(1).join(':')];};
 return {driver,git,calls};
}
test('UX reads pinned committed design and excludes sensitive source',async()=>{const f=fixture();const x=await refs.capture('/repo',{owner:'acme',name:'app',role:'ux-designer',...f});assert.equal(x.sha,sha);assert.equal(x.hasDesign,true);assert.ok(x.previews.some(p=>p.path.endsWith('theme.css')));assert.ok(!x.previews.some(p=>/credentials|\.env|config\.ts/.test(p.path)));assert.ok(f.calls.filter(a=>a[0]==='show').every(a=>a[1].startsWith(sha+':')));assert.match(refs.guidance(x),/binding baseline/);});
test('repository roles reject wrong origin and unborn repository',async()=>{await assert.rejects(refs.capture('/repo',{owner:'other',name:'app',role:'ux-designer',...fixture()}),/Connect the configured/);await assert.rejects(refs.capture('/repo',{owner:'acme',name:'app',role:'uat-tester',...fixture({sha:''})}),/commit the project/);});
test('UAT accepts only new test drafts and preserves exact source identity',async()=>{const x=await refs.capture('/repo',{owner:'acme',name:'app',role:'uat-tester',...fixture()});const draft=refs.validateUat(JSON.stringify({files:[{path:'frontend/tests/uat.test.ts',content:'test("acceptance",()=>expect(true).toBe(true))'}]}),x);assert.equal(draft.status,'draft-not-executed');assert.equal(draft.source.sha,sha);assert.throws(()=>refs.validateUat(JSON.stringify({files:[{path:'frontend/tests/app.test.ts',content:'test("existing",()=>expect(true).toBe(true))'}]}),x),/only new/);});
test('development selects a newer compatible commit and rejects divergent history',async()=>{const git=async(root,...args)=>{if(args[2]===sha&&args[3]===next)return '';if(args[2]===args[3])return '';throw Error('not ancestor');};assert.equal(await baseline.chooseCurrent('/repo',null,sha,next,{git}),next);await assert.rejects(baseline.chooseCurrent('/repo',null,sha,'c'.repeat(40),{git}),/diverged/);});

test('repository color aliases are extracted safely and unrecognized CSS is never embedded',()=>{const style=require('../src/repository-design-style');const result=style.extract([{path:'frontend/src/theme.css',content:':root { --brand: #a11937; --qi-color-primary: var(--brand); --qi-color-bg: #fff; --color-text-default: url(evil); }'}]);assert.equal(result.colors.accent,'#a11937');assert.equal(result.colors.bg,'#fff');assert.equal(result.colors.ink,undefined);assert.deepEqual(result.evidence,['frontend/src/theme.css']);assert.deepEqual(style.normalize({accent:'</style><script>',bg:'#fff'}),{bg:'#fff'});});

test('repository-specific prototype avoids unrelated hardcoded asset fixture and escapes data',()=>{
 const exporter=require('../src/ux-prototype-export');
 const html=exporter.render({exists:true,status:'review',key:'TC-123',repositorySource:{hasDesign:true,repository:'acme/app',branch:'main',sha,style:{colors:{accent:'#a11937'},evidence:['src/theme.css']}},prototype:{screens:[{name:'<script>alert(1)</script>',purpose:'Test source-based UI',components:['Save button'],interactions:['Save record']}]}});
 assert.match(html,/#a11937/);
 assert.match(html,/<header><strong>Repository-grounded design specification · TC-123<\/strong>/);
 assert.doesNotMatch(html,/Dell Latitude|<script>alert\(1\)<\/script>/);
});

test('local committed source is allowed for UX only, without accepting a wrong remote',async()=>{
 const local=await refs.capture('/repo',{role:'ux-designer',allowLocal:true,...fixture({remote:''})});
 assert.equal(local.repository,'local-project');assert.equal(local.sha,sha);
 await assert.rejects(refs.capture('/repo',{owner:'other',name:'app',role:'ux-designer',allowLocal:true,...fixture()}),/Connect the configured/);
 await assert.rejects(refs.capture('/repo',{role:'software-developer',allowLocal:true,...fixture({remote:''})}),/Connect the configured/);
 const draft=refs.requirementsOnly();assert.equal(refs.identity(draft).mode,'requirements-only');assert.equal(draft.sha,'');assert.match(refs.guidance(draft),/No verified repository source/);
});

test('approved local Developer checkout safely connects verified GitHub origin without changing source',async()=>{
 const project={techStackId:'react',techStackPrepared:{root:'/repo',stackId:'react',sha},techStackApproval:{root:'/repo',stackId:'react',sha,status:'approved',approvedBy:'architect'}};
 let remote='',links=0,checks=0;
 const driver={repository:async()=>({root:'/repo',sha,remote,branch:'main',clean:false}),matchesGithubRepo:(r,o,n)=>r==='https://github.com/'+o+'/'+n+'.git',
 configureOrigin:async(root,owner,name)=>{links++;remote='https://github.com/'+owner+'/'+name+'.git';return driver.repository(root);}};
 const args={owner:'acme',name:'app',project,driver,git:async()=>'',verifyRemote:async()=>{checks++;return {full_name:'acme/app',permissions:{pull:true,push:true}};}};
 assert.equal((await refs.connectApprovedDeveloperCheckout('/repo',args)).remote,'https://github.com/acme/app.git');
 assert.equal((await refs.connectApprovedDeveloperCheckout('/repo',args)).sha,sha);assert.equal(links,1);assert.equal(checks,1);
 remote='https://github.com/other/app.git';await assert.rejects(refs.connectApprovedDeveloperCheckout('/repo',args),/different GitHub/);assert.equal(links,1);
 remote='';await assert.rejects(refs.connectApprovedDeveloperCheckout('/repo',{...args,verifyRemote:async()=>({full_name:'acme/app',permissions:{pull:true,push:false}})}),/read\/write/);
 await assert.rejects(refs.connectApprovedDeveloperCheckout('/repo',{...args,git:async()=>{throw Error('not ancestor');}}),/history/);assert.equal(links,1);
});
