'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const source=relative=>fs.readFileSync(path.join(__dirname,'..',relative),'utf8');

test('Jira preview and approval have eight content-sized columns and contain their row actions',()=>{
 const ui=source('media/start.js'),css=source('media/start.css');
 for(const [start,end] of [["const box=$('brJiraChanges')","label:'Jira change preview'"],
  ["function renderJiraApprovalTable()","label:'Jira preview items awaiting approval'"]]){
  const from=ui.indexOf(start),to=ui.indexOf(end,from);
  assert.ok(from>=0&&to>from,start);
  const keys=[...ui.slice(from,to).matchAll(/\{key:'(\w+)',label:/g)].map(match=>match[1]);
  assert.deepEqual(keys,['action','kind','type','path','title','key','approval','details']);
 }
 const rules=css.split('\n').filter(line=>line.startsWith('#discoveryView :is(#brJiraChanges,#brJiraApprovalTable) ')).join('\n');
 assert.match(rules,/\.atgv-datatable-scroll\{[^}]*max-width:100%;overflow-x:auto/);
 assert.match(rules,/\.atgv-datatable-table :is\(th,td\)\{[^}]*overflow-wrap:anywhere;white-space:normal/);
 assert.doesNotMatch(rules,/table-layout\s*:\s*fixed\b|:nth-child\(/);
 assert.match(rules,/\.jira-preview-row-actions\{display:flex;[^}]*flex-wrap:wrap;max-width:100%/);
 assert.match(rules,/\.jira-preview-row-actions button\{[^}]*max-width:100%;white-space:normal;[^}]*overflow-wrap:anywhere/);
});
test('Jira repair candidates use structured issue keys and are prioritized in both preview tables',()=>{
 const ui=source('media/start.js'),host=source('src/lib/runtime/extension-runtime.js');
 assert.match(host,/linkCandidates\.push\(\{path:item\.path,key:issue\.key\}\)/);
 assert.match(host,/const payload=\{changes,issueTypes,jiraProject,fieldPlans:jiraPreviewFieldPlans,conflicts:blockers,linkCandidates,protection,/);
 assert.match(ui,/jiraLinkCandidates=Array\.isArray\(m\.linkCandidates\)/);
 assert.match(ui,/pinFirst:row=>!!jiraLinkCandidate\(row\.entry\)/);
 assert.match(ui,/jiraDetailsActions\(row\.entry,true\)/);
 assert.match(ui,/jiraDetailsActions\(row\.entry\)/);
});
test('Failed Jira link repair is retryable; historical content forces separately approved update',()=>{
 const ui=source('media/start.js'),host=source('src/lib/runtime/extension-runtime.js');
 const workflow=source('src/br-workflow.js');
 assert.match(host,/type:'brJiraLinkFixFailed'/);
 assert.match(ui,/m\.type==='brJiraLinkFixFailed'/);
 assert.match(ui,/button\.disabled=false;button\.textContent='Fix Jira Link'/);
 assert.match(host,/strictContent:verifiedRepair\|\|contentMatchesApproved/);
 assert.match(host,/contentMatchesApproved\}\);/);
 assert.match(workflow,/contentMatchesApproved===false\?digest\(\{recoveredRemoteDigest:remoteDigest\}\):hash/);
});

test('Legacy Jira approval stays unavailable until all mandatory checks pass',()=>{
 const ui=source('media/start.js'),host=source('src/lib/runtime/extension-runtime.js');
 assert.match(host,/type:blockers\.length\?'brJiraPreflight':'brJiraPlan'/);
 assert.match(ui,/if\(m\.type==='brJiraPreflight'\)/);
 assert.match(ui,/Jira Preview has NOT been created/);
 assert.match(ui,/\$\('brJiraApprove'\)\.disabled=true;\$\('brJiraSync'\)\.disabled=true/);
 assert.match(ui,/jiraPreflightBlocked\?\x60Jira Preflight blocked:/);
});
