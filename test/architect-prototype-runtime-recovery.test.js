'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../src/lib/runtime/extension-runtime.js'),'utf8');
const block=source.slice(source.indexOf("case 'architectRunPrototype':"),source.indexOf("case 'architectRunServer':"));
test('Prototype uses configured credentials only when the pinned commit needs recovery',()=>{
 assert.match(block,/if\(moved\|\|!hasCommit\)/);
 assert.match(block,/getGithubToken\(project\)/);
 assert.match(block,/transport\.sha\(approval\.remoteBranch\)!==approval\.sha/);
 assert.match(block,/transport\.fetch\(approval\.remoteBranch\)/);
 assert.doesNotMatch(block,/coordinator'\)\.remoteSha/);
});
test('Prototype reports caught startup errors and first recovery failure in unified trace',()=>{
 assert.match(block,/atgvJobError=error/);
 assert.match(block,/trace\?\.\('prototype-recovery','failed',workflowError\(first\)\)/);
 assert.match(block,/trace\?\.\('prototype-health','complete'/);
 assert.match(source,/trace\?\.\('approval-persisted','complete'/);
 assert.match(source,/trace\?\.\('output-preparation','failed'/);
});
test('Only the confirmed same-project server can be stopped',()=>{
 assert.match(block,/existing\.running&&!ownSource/);
 assert.match(block,/live\.pid!==existing\.pid/);
 assert.match(block,/decision!=='Run Prototype'/);
});
