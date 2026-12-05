'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {select}=require('../media/atgv-datatables');
const root=path.resolve(__dirname,'..');
const host=fs.readFileSync(path.join(root,'test/generated/extension-source.txt'),'utf8');
const ui=fs.readFileSync(path.join(root,'media/start.js'),'utf8');
const css=fs.readFileSync(path.join(root,'media/start.css'),'utf8');
const datatables=fs.readFileSync(path.join(root,'media/atgv-datatables.js'),'utf8');

test('Business Analyst overview displays the project Jira DataTable beside resumable work',()=>{
 const ids=['baJiraInventorySection','baJiraInventoryTable','baJiraInventoryRefresh','baJiraTypeFilter','baJiraStatusFilter','baJiraInventoryStatus'];
 for(const id of ids)assert.ok(host.includes('id="'+id+'"'),id);
 assert.match(host,/id="baMyWorkDashboard"/);assert.match(host,/id="baMyWorkMetrics"/);assert.doesNotMatch(host,/id="baMyWorkItems"/);
 const inventory=host.match(/<section id="baJiraInventorySection"[^>]*>[\s\S]*?<\/section>/)?.[0];
 assert.ok(inventory,'BA Jira inventory section');
 assert.match(inventory,/<h2 id="baJiraInventoryTitle">All Jira Project Items<\/h2>/);
 assert.doesNotMatch(inventory,/Current BR owner \(Jira Reporter\) and latest status\./);
 assert.match(inventory,/id="baJiraInventoryTable" aria-label="All Jira project issues"/);
 assert.match(ui,/\$\('baRequirementsOverview'\)\?\.classList\.toggle\('hidden',next!=='baOverview'\)/);
 assert.match(css,/\.ba-jira-inventory-panel/);
});

test('BA DataTable reuses project-scoped paginated Jira inventory and opens existing Jira details',()=>{
 assert.match(ui,/function ensureBAJiraInventory\(/);
 assert.match(ui,/projectConnectionsSnapshot\.jira\?\.key/);
 const start=ui.indexOf('function searchJiraInventory(){');
 const end=ui.indexOf('function openJiraInventory(){',start);
 assert.ok(start>=0&&end>start);
 const requests=[];
 const state=ui.slice(ui.indexOf('let jiraInventoryRequest='),ui.indexOf('let baJiraView='));
 const context={
  activeId:'demo',selectedRole:'business-analyst',view:'baOverview',
  projectConnectionsSnapshot:{jira:{key:'TC'}},$:()=>({}),
  renderJiraInventory(){},renderBAJiraInventory(){},renderPMDashboard(){},setHeaderReadSync(){},
  send:(command,payload)=>requests.push([command,{...payload}])
 };
 const ensureInventory=vm.runInNewContext(state+'\njiraInventoryRequest=10;\n'+ui.slice(start,end)+'\nensureBAJiraInventory',context);
 ensureInventory(true);
 ensureInventory(true);
 assert.deepEqual(requests,[['searchProjectJiraInventory',{
  projectId:'demo',roleId:'business-analyst',requestId:11
 }]]);
 assert.match(host,/jiraProjectInventory\.scanProject/);
 assert.match(ui,/baJiraTableInstance=ATGVDataTables\.mount\(root,rows/);
 const table=ui.slice(ui.indexOf('baJiraTableInstance=ATGVDataTables.mount(root,rows'),ui.indexOf('// Project Manager My Work shares'));
 for(const label of ['Jira key','Type','Status','BR owner','Created'])assert.ok(table.includes(`label:'${label}'`),label);
 assert.match(table,/pageSize:5,sortKey:'completionOrder',pinFirst:/);
 const handler=table.match(/onRowClick:(item=>\{[^\n]*?\})\}\);/)?.[1];
 assert.ok(handler,'BA table must handle row clicks');
 const opened=[];
 const click=vm.runInNewContext(handler,{
  openJiraIssueModal:key=>opened.push(['jira',key]),
  openBARequirementModal:br=>opened.push(['br',br])
 });
 click({key:'TC-1'});click({_isJiraIssue:false,_brRoots:['BR-001']});
 assert.deepEqual(opened,[['jira','TC-1'],['br','BR-001']]);
 assert.match(ui,/jiraInventoryItems\.push\(\.\.\.\(msg\.issues\|\|\[\]\)\)/);
 assert.match(ui,/renderJiraInventory\(\);renderBAJiraInventory\(\)/);
 assert.match(ui,/\$\('baJiraInventoryRefresh'\)\.addEventListener\('click',\(\)=>\{/);
 assert.match(ui,/jiraLinkReconcileAfterRefreshRequest=jiraInventoryRequest/);
});

test('DataTable supports incremental refresh without replacing search, sort or page controls',()=>{
 assert.match(datatables,/setRows\(nextRows\)/);
 const rows=[{key:'TC-2',type:'Task',creator:'Ali'},{key:'TC-11',type:'Story',creator:'Siti'},{key:'TC-1',type:'Bug',creator:'Ali'}];
 const result=select(rows,{sortKey:'key',term:'Ali',page:1,pageSize:20});
 assert.deepEqual(result.rows.map(row=>row.key),['TC-1','TC-2']);
 assert.equal(result.filtered,2);
});

test('BA Jira request respects project scope and loads in the BA overview',()=>{
 assert.match(ui,/view!=='baOverview'\|\|selectedRole!=='business-analyst'/);
 assert.match(ui,/jiraInventoryProject!==activeId\|\|jiraInventoryKey!==key/);
 assert.match(ui,/function updateBAJiraFilterOptions\(/);
 assert.match(ui,/jiraInventoryError/);
 assert.match(ui,/ensureBAJiraInventory\(true\);send\('roleHandoffOwners'\)/);
 assert.match(host,/validProjectKey\(config\.get\('jira\.projectKey'\)\)/);
});
