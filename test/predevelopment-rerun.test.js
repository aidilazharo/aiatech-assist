'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const ui=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
const host=fs.readFileSync(path.join(__dirname,'../src/lib/runtime/extension-runtime.js'),'utf8');
test('rerun uses same button and is not blocked merely by running preview or completed BR',()=>{
 const render=ui.slice(ui.indexOf(' const pre=typeof document'),ui.indexOf(" start.classList.toggle('is-stopping'"));
 assert.match(render,/Rerun Pre-development/);
 const disabled=render.match(/pre\.disabled=([^;]+);/)[1];
 assert.doesNotMatch(disabled,/developerBrServerRunning|developerBrDone/);
 assert.match(disabled,/developerBrBusy/);
});
test('rerun preserves output and stops only its owned local preview',()=>{
 const flow=host.slice(host.indexOf('async function runDeveloperDraftPreview('),host.indexOf('async function runDeveloperBrAutomation('));
 assert.match(flow,/sandbox\.prepare\(outputRoot,repoRoot,approval\)/);
 assert.match(flow,/old\.running&&developerBRServer\.insideWorktree\(run\.worktree,old\.cwd\)/);
 assert.match(flow,/workspaceState\.update\('developer\.initial\.'\+projectId\+'\.'\+brId,undefined\)/);
 assert.doesNotMatch(flow,/createWorktree\(|git reset/);
 assert.match(flow,/'untested-preview'/);
});
