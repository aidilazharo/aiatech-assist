'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
test('BA document and Jira source review share an in-dashboard checkbox modal',()=>{
 const ui=read('media/start.js'),html=read('src/lib/webview/dashboard-html.js'),host=read('src/lib/runtime/extension-runtime.js'),flow=read('src/ba-new-requirement-ui.js');
 assert.match(html,/id="hostRequirementReviewRows"/);
 assert.match(ui,/input\.disabled=item\.status!=='ready'/);
 assert.match(ui,/\$\('hostDialogConfirm'\)\.disabled=!ids\.length/);
 assert.match(host,/reviewSources:\(\{sourceType,items\}\)=>askHostDialog\('requirement-review'/);
 assert.match(flow,/result\.selectedIds\.some\(id=>!readyIds\.has\(id\)\)/);
 assert.doesNotMatch(flow,/Select review documents|Select Epic, stories or tasks independently/);
});
