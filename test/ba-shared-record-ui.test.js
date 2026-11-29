'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
test('BA uses a shared record selector, four-stage progress and record-specific permission gates',()=>{
 const html=read('src/lib/webview/dashboard-html.js'),ui=read('media/start.js'),workspace=read('src/ba-independent-cycle-workspace.js'),automatic=read('media/ba-automatic-ui.js');
 assert.match(html,/>Select BR<\/button>/);
 assert.doesNotMatch(html,/>Independent BRs<\/button>/);
 assert.ok(html.indexOf('id="baIndependentWorkspace"')>html.indexOf('id="baDocumentGroupsSection"'));
 assert.doesNotMatch(automatic,/reviewLegacy|Open Independent BRs|Review shared legacy BR/);
 assert.match(ui,/\$\('baAutoSteps'\)\.querySelectorAll/);
 assert.match(ui,/section\('Business Documents'/);
 assert.match(ui,/section\('Generated Requirements'/);
 assert.match(ui,/section\('Jira Work Items'/);
 assert.match(workspace,/own&&!s\.transfer&&!s\.archivedAt&&!s\.publicationJournal/);
 assert.match(automatic,/if\(root\.dataset\.independentBr==='true'\)return/);
 assert.match(workspace,/case 'new':\{/);
});
