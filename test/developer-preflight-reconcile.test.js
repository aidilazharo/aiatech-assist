'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{canReconcile}=require('../src/developer-preflight-reconcile');
test('baseline-only recovery accepts only newer scoped draft hashes and no test changes',()=>{
 const scope={projectId:'demo',brId:'BR-026',revision:1,approvalSha:'approved',baseSha:'base',worktree:'/output',repositorySource:{sha:'repo'},designSourceFingerprint:'design'};
 const file='ReactTS_Frontend/src/App.tsx',record={...scope,preflightCheckpoint:true,criteria:[],testFiles:[],checkpoint:{at:'2026-12-09T01:00:00Z',files:{[file]:'old'}}};
 const draft={...scope,initial:true,status:'untested-preview',checkpoint:{at:'2026-12-09T02:00:00Z',files:{[file]:'new'}}};
 const args={record,draft,actual:{files:{[file]:'new'}},different:[file],isTestPath:()=>false};
 assert.equal(canReconcile(args),true);
 for(const changed of [{record:{...record,setupComplete:true}},{record:{...record,criteria:[{}]}},{draft:{...draft,revision:2}},{draft:{...draft,designSourceFingerprint:'other'}},{actual:{files:{[file]:'unknown'}}},{isTestPath:()=>true}])assert.equal(canReconcile({...args,...changed}),false);
});
test('current checkpoint mismatch wins over stale baseline recovery information',()=>{
 const fs=require('node:fs'),path=require('node:path'),ui=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
 const source=ui.slice(ui.indexOf('function scheduleDeveloperRecovery(info)'),ui.indexOf("job.phase='waiting';",ui.indexOf('function scheduleDeveloperRecovery(info)')));
 assert.match(source,/checkpointBlocked\?null:/);
 assert.match(source,/The earlier baseline failure is retained in history, not the current blocker/);
});