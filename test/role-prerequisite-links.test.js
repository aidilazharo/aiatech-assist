'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.join(__dirname,'..'),ui=fs.readFileSync(path.join(root,'media/start.js'),'utf8');
const markup=fs.readFileSync(path.join(root,'src/lib/webview/dashboard-html.js'),'utf8');
const order=require('../src/jira-completion-order');
function element(tag){return {tag,children:[],hidden:false,disabled:false,textContent:'',append(...x){this.children.push(...x)},replaceChildren(){this.children=[]},get childElementCount(){return this.children.length},setAttribute(k,v){this[k]=v},addEventListener(k,v){this[k]=v}};}
function harness(){
 const nodes=Object.fromEntries(['uxPrerequisiteLinks','uxTaskDetailsButton','developerBrPrerequisiteLinks','developerBrTaskDetailsButton'].map(id=>[id,element('div')]));
 const events=[],ctx={ATGVBAJiraEpics:require('../media/ba-jira-epics'),activeId:'p',roleJiraProject:'p',roleJiraRole:'ux-designer',$:id=>nodes[id],document:{createElement:element},openJiraIssueModal:key=>events.push(key)};
 vm.createContext(ctx);
 const api=vm.runInContext(ui.slice(ui.indexOf('function uxTicketState('),ui.indexOf('function uxPrerequisiteText('))+'\n({roleTaskPrerequisites,renderRoleTaskPrerequisites,roleBrAvailable})',ctx);
 return {nodes,events,ctx,api};
}
const ux='ux-designer',dev='software-developer';
const rows=[
 {key:'TC-100',brRoot:true,brId:'BR-012',roleScopes:{[ux]:{count:1,available:true,keys:['TC-101']},[dev]:{count:1,mine:true,keys:['TC-102']}}},
 {key:'TC-101',brId:'BR-012',unassigned:true,taskRole:ux,roleMappingVerified:true,completionBlocked:true,completionWaitingDependencies:['TC-99','TC-98'],completionBlockers:['Prerequisites must be completed: (TC-99)','BA mapping needs repair']},
 {key:'TC-102',brId:'BR-012',mine:true,taskRole:dev,roleMappingVerified:true,completionBlocked:true,completionWaitingDependencies:['TC-101']},
 {key:'TC-99',summary:'Prepare design',status:'In Progress',roleName:'BA',assigneeId:'a',assignee:'Owner'},
 {key:'TC-98',status:'Done',completionBlocked:true}
];
test('exact unfinished prerequisites are deduplicated without dropping other blocker messages',()=>{
 const {api}=harness(),p=api.roleTaskPrerequisites([rows[1],{...rows[1],key:'TC-103'}],rows);
 assert.equal(p.links.map(x=>x.key).join(),'TC-99,TC-98');assert.equal(p.reasons.join(),'BA mapping needs repair');
 assert.equal(api.roleTaskPrerequisites([{completionBlocked:true,completionDependencies:['TC-98']}],[{key:'TC-98',status:'Done',completionBlocked:false}]).links.length,0);
});
test('blocked UI/UX work keeps details accessible without rendering prerequisite lists',()=>{
 const {nodes,events,api}=harness();api.renderRoleTaskPrerequisites(ux,'TC-100',rows);
 assert.equal(nodes.uxPrerequisiteLinks.children.length,0);nodes.uxTaskDetailsButton.onclick();assert.equal(events.pop(),'TC-101');
});
test('developer details resolve to the current role task and stale project data is rejected',()=>{
 const {nodes,events,ctx,api}=harness();ctx.roleJiraRole=dev;api.renderRoleTaskPrerequisites(dev,'BR-012',rows);
 assert.equal(nodes.developerBrPrerequisiteLinks.children.length,0);nodes.developerBrTaskDetailsButton.onclick();assert.equal(events.pop(),'TC-102');
 ctx.roleJiraProject='another';api.renderRoleTaskPrerequisites(dev,'BR-012',rows);
 assert.equal(nodes.developerBrTaskDetailsButton.disabled,true);
});
test('availability excludes blocked, completed, unverified and other-owned role scopes',()=>{
 const {api}=harness();
 const ready={...rows[1],completionBlocked:false,roleMappingVerified:true,publishedSnapshotReady:true};
 assert.equal(api.roleBrAvailable(rows[0],ux,[rows[0],ready]),true);
 for(const task of [{...ready,completionBlocked:true,completionBlockers:['Missing order']},{...ready,status:'Done'},{...ready,roleMappingVerified:false},{...ready,unassigned:false,mine:false}])
  assert.equal(api.roleBrAvailable(rows[0],ux,[rows[0],task]),false);
});
test('both selector detail icons exist and current inventory emits no prerequisite waiting keys',()=>{
 for(const id of ['uxTaskDetailsButton','developerBrTaskDetailsButton'])assert.ok(markup.includes('id="'+id+'"'));
 for(const id of ['uxPrerequisiteLinks','developerBrPrerequisiteLinks','developerBrRevision'])assert.ok(!markup.includes('id="'+id+'"'));
 const live=[
  {key:'TC-100',type:'Epic',summary:'BR-012: Example'},
  {key:'TC-101',type:'Task',parentKey:'TC-100',statusCategory:'new'},
  {key:'TC-102',type:'Task',parentKey:'TC-100',statusCategory:'new',dependsOn:['TC-101']}
 ];
 const task=order.project(live).find(row=>row.key==='TC-102');
 assert.equal(task.completionBlocked,false);
 assert.deepEqual(task.completionWaitingDependencies,[]);
 assert.equal(order.project(live,{complete:false}).find(row=>row.key==='TC-102').completionBlocked,true);
});
