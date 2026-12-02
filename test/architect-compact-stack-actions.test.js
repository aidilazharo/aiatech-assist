'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
test('Run Server immediately follows Save Stack, and removed controls have no live DOM references',()=>{
 const html=fs.readFileSync(path.join(__dirname,'../src/lib/webview/dashboard-html.js'),'utf8');
 const js=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
 assert.match(html,/id="architectSaveStack"[^>]*>Save Stack<\/button><button[^>]*id="architectServerToggle"[^>]*>Run Server<\/button>/);
 assert.equal((html.match(/id="architectServerToggle"/g)||[]).length,1);
 assert.doesNotMatch(html,/class="atgv-stack-more"/);
 for(const id of ['architectResetStack','architectReviewGitChanges','architectDownloadDependencyHistory','architectCheckStackUpdates','architectPullStackUpdates','architectScanProjectFolders']){
  assert.ok(!html.includes('id="'+id+'"'),id);
  assert.ok(!js.includes("$('"+id+"')"),id);
 }
 assert.match(js,/running\?'Stop Server':'Run Server'/);
 assert.match(js,/toggle.disabled=architectServerBusy\|\|architectActionBusy\|\|!saved/);
});
