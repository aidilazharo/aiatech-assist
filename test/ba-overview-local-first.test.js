'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const runtime=fs.readFileSync(path.join(root,'src/lib/runtime/extension-runtime.js'),'utf8');
const ui=fs.readFileSync(path.join(root,'media/start.js'),'utf8');
const css=fs.readFileSync(path.join(root,'media/atgv-consistency.css'),'utf8');
function part(text,a,b){const i=text.indexOf(a),j=text.indexOf(b,i+1);assert.ok(i>=0&&j>i,a);return text.slice(i,j);}
test('Jira inventory reads a credential-bound, role-specific visible SQLite projection before network calls',()=>{
 const s=part(runtime,"case 'searchProjectJiraInventory':","case 'openAtgvAi':");
 assert.ok(s.indexOf('projectReadCache.read')<s.indexOf('await requestJson'));
 assert.ok(s.indexOf("type:'jiraInventoryCached'")<s.indexOf('requireOnline()'));
 assert.match(s,/projectReadCache.binding\(config,key,token\)/);
 assert.match(s,/scope=msg.roleId==='business-analyst'\?'ba-jira-inventory':'shared-jira-inventory'/);
 assert.match(s,/visibilityVerified/);
 assert.ok(s.indexOf('sharedBRVisibility(config,token)')<s.indexOf('projectReadCache.save'));
 assert.match(s,/if\(!result.truncated\)try\{/);
 assert.match(s,/items:completeItems/);
 assert.doesNotMatch(s,/jiraLocalStore.snapshot\(/);
});
test('BR overview uses a verified display projection and preserves it on partial or offline refresh',()=>{
 const s=part(runtime,"case 'baIndependentOverview':","case 'baIndependentVisibility':");
 assert.ok(s.indexOf('projectReadCache.read')<s.indexOf('openIndependentBACycles'));
 assert.match(s,/cached\?\.value\?\.visibilityVerified/);
 assert.match(s,/if\(openingOffline\)/);
 assert.match(s,/if\(result.incomplete&&cached\)/);
 assert.match(s,/if\(!result.incomplete\)try/);
 assert.match(s,/projectReadCache.binding\(config,validProjectKey/);
});
test('refresh retains same-scope rows, uses an atomic complete replacement and labels offline cache',()=>{
 const s=part(ui,'function searchJiraInventory(){','function ensureBAJiraInventory(');
 assert.match(s,/if\(!same\)\{jiraInventoryItems=\[\]/);
 assert.match(s,/jiraInventoryScope===inventoryRoleScope\(\)/);
 assert.match(ui,/if\(msg.type==='jiraInventoryCached'\)/);
 assert.match(ui,/if\(!jiraInventoryCached\)jiraInventoryItems.push/);
 assert.match(ui,/if\(Array.isArray\(msg.items\)\)jiraInventoryItems=msg.items/);
 assert.match(ui,/Saved SQLite records retained/);
 assert.match(ui,/jiraInventoryScope==='shared'/);
 assert.match(ui,/jiraInventoryScope==='ba'/);
 assert.match(ui,/remove.dataset.canDelete=String\(item.mine===true&&item.canDelete===true&&\(!m.cached\|\|item.localOnly===true\)\)/);
 assert.match(ui,/busy:pmKanbanPending\|\|jiraInventoryRunning\|\|jiraInventoryCached/);
 assert.match(ui,/Saved records retained:/);
});
test('background read uses the existing header and indeterminate progress',()=>{
 assert.match(ui,/setHeaderReadSync\('jira',true,activeId\)/);
 assert.match(ui,/setHeaderReadSync\('jira',false,activeId\)/);
 assert.match(ui,/setHeaderReadSync\('br',true,activeId\)/);
 assert.match(ui,/track.removeAttribute\('aria-valuenow'\)/);
 assert.match(css,/data-phase="local-first-sync"/);
 assert.match(css,/prefers-reduced-motion:reduce/);
});

 test('BA Jira colours distinguish verified problems from cached diagnostics',()=>{
 const start=ui.indexOf('function baJiraRowReview('),end=ui.indexOf('function renderBAJiraInventory()',start);
 const review=new Function(ui.slice(start,end)+';return baJiraRowReview;')();
 const jiraOnly={_brRefs:[{kind:'jira'}],_brRoots:[],status:'To Do',assignee:'',completionOrderProblems:[]};
 assert.deepEqual(review(jiraOnly,true),{problem:'',warning:'',pending:false,title:''});
 assert.equal(review({...jiraOnly,completionOrderProblems:['Missing order']},false).problem,'');
 assert.equal(review({...jiraOnly,completionOrderProblems:['Missing order']},false).pending,true);
 assert.equal(review({...jiraOnly,completionOrderProblems:['Missing order']},true).problem,'Missing order');
 assert.equal(review({...jiraOnly,_brRoots:[{},{}]},true).problem,'Multiple BR mappings for one Jira root');
 const missing='BA must create or migrate a unique BR-069 completion-order label.';
 const live={...jiraOnly,key:'COC-2808',labels:[],completionOrderProblems:[missing]};
 assert.deepEqual(review(live,true),{problem:'',warning:missing,pending:false,title:missing});
 assert.equal(review({...live,labels:['A1']},true).problem,'');
 assert.equal(review({...live,labels:['A1','B1']},true).problem,missing);
 assert.equal(review({...live,labels:['BR-070-A1']},true).problem,missing);
 assert.equal(review({...live,completionOrderProblems:[missing,'Circular or conflicting Jira completion order']},true).problem,'Circular or conflicting Jira completion order');
 assert.equal(review({...live,completionOrderProblems:[missing,'No unambiguous Jira BR root for COC-2808; automatic traceability repair requires verified publication evidence.']},true).warning,missing);
 assert.equal(review(live,false).warning,'');
 assert.match(ui,/node.textContent='Not set'/);
 assert.match(ui,/rowClass:item=>item.baReviewProblem\?'ba-jira-review-problem':item.baReviewPending\?'ba-jira-review-pending'/);
 assert.match(css,/ba-jira-review-pending/);
});
test('inventory waits for confirmed project opening and revalidates after startup recovery',()=>{
 const s=part(ui,'function searchJiraInventory(){','function ensureBAJiraInventory(');
 assert.match(s,/if\(!workspaceOpened\|\|opening.phase!=='open'\)/);
 assert.match(runtime,/openingPending:openingFlow.phase!=='open'/);
 assert.match(runtime,/type:'jiraInventoryRevalidated',projectId:project.id/);
 assert.match(ui,/jiraOpeningRetryCount<3/);
 assert.match(ui,/if\(msg.type==='jiraInventoryRevalidated'\)/);
});
