'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const recovery=require('../src/architect-startup-recovery');
test('stale and non-pinned output baselines are recoverable, unsafe paths are not',()=>{
 for(const message of ['Output application is not the pinned detached project checkout.','Output baseline metadata exists but application is missing.','Output contains development based on a different stack.','Output application contains changes.','Prototype source differs from the verified repository revision.'])assert.equal(recovery.recoverablePrototypeBaseline(Error(message)),true);
 for(const message of ['Unsafe output application folder','Permission denied','Another application is running'])assert.equal(recovery.recoverablePrototypeBaseline(Error(message)),false);
});
test('dual startup records output failure, preserves dirty output and retries once',()=>{
 const host=fs.readFileSync(path.join(__dirname,'../src/lib/runtime/extension-runtime.js'),'utf8');
 const flow=host.slice(host.indexOf('async function startArchitectOutputPair('),host.indexOf('async function requireArchitectPairLive('));
 assert.match(flow,/if\(stat&&!cleanDetached\)/);assert.match(flow,/sandbox\.rebuildPrototype/);assert.match(flow,/if\(rebuilt\|\|!allowRebuild\|\|!recovery\.retryable\(error\)\)throw error/);
 assert.match(flow,/trace\?\.\('output-failure','failed'/);assert.match(flow,/gate\.requireDualVerification/);
 assert.match(host,/atgvJobError=error;\s*await trace\?\.\('install-run-failure','failed'/);
 const ui=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');assert.match(ui,/architectLastMessage='Stack action failed: '\+architectCustomLastError/);
});
