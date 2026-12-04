'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{inspect,classify}=require('../src/architect-workspace-evidence');
test('source inventory classifies committed architecture evidence without exposing secret files',()=>{
 const value=classify(['frontend/package.json','backend/src/controllers/user.ts','database/migrations/001.sql','src/auth/guard.ts','.github/workflows/ci.yml','tests/app.test.ts','secrets/config.sql','.env.local','node_modules/pkg/package.json']);
 assert.deepEqual(value.manifests,['frontend/package.json']);assert.equal(value.sections.database.length,1);assert.equal(value.sections.api.length,1);assert.equal(value.sections.security.length,1);assert.equal(value.sections.deployment.length,1);assert.equal(value.sections.readiness.length,1);
});
test('inspection reads a pinned commit and identifies real declared frameworks',async()=>{
 const sha='a'.repeat(40),repo={root:'/repo',sha,branch:'main',clean:true};
 const result=await inspect('/repo',{developerGit:{repository:async()=>repo},git:async(_root,args)=>{if(args[0]==='ls-tree')return 'frontend/package.json\0backend/package.json\0';if(args[0]==='cat-file')return '80';return args[1].includes('frontend')?'{"dependencies":{"react":"1"}}':'{"dependencies":{"@nestjs/core":"1"}}';}});
 assert.equal(result.sha,sha);assert.deepEqual(result.components.map(x=>x.name),['React','NestJS']);assert.equal(result.clean,true);
});
test('all seven SA workspace sections are initially collapsed',()=>{
 const html=require('node:fs').readFileSync(require('node:path').join(__dirname,'../src/lib/webview/dashboard-html.js'),'utf8');
 const section=html.slice(html.indexOf('id="architectBootstrap"'),html.indexOf('id="developerTaskDashboard"'));
 const tags=section.match(/<details[^>]*architect-workspace-section[^>]*>/g)||[];
 assert.equal(tags.length,7);assert.ok(tags.every(tag=>!/\sopen(?:\s|=|>)/.test(tag)));
});
