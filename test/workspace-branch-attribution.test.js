'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {sourceCopyMessage,hasCopilotTrailer}=require('../src/repo-sync-pr');
test('project copy records provenance and exact Copilot trailer only when contributed',()=>{
 const sha='a'.repeat(40),trailer='Co-authored-by: Copilot <copilot@github.com>';
 const message=sourceCopyMessage('Implement BR-001\n\n'+trailer+'\n'+trailer,'org/repo','BR-001',sha,true);
 assert.equal(message.split(trailer).length-1,1);
 assert.ok(message.endsWith(trailer));
 assert.ok(message.includes('Source-commit: '+sha));
 assert.equal(hasCopilotTrailer(message),true);
 assert.equal(hasCopilotTrailer(sourceCopyMessage('Migration\n\n'+trailer,'org/repo','BR-002',sha,false)),false);
});
