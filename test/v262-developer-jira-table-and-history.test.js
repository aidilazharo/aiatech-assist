'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const root=path.join(__dirname,'..');
const screen=fs.readFileSync(path.join(root,'test/generated/extension-source.txt'),'utf8');
const ui=fs.readFileSync(path.join(root,'media/start.js'),'utf8');
const css=fs.readFileSync(path.join(root,'media/start.css'),'utf8');
test('BR status is plain color text and separate ownership buttons are absent',()=>{
 const developer=screen.slice(screen.indexOf('<section id="developerTaskDashboard"'),screen.indexOf('<div id="developerManualTickets"'));
 assert.match(developer,/id="developerBrChangeBadge"/);
 assert.doesNotMatch(developer,/id="developerBrAssign"|id="developerBrUnassign"/);
 assert.match(ui,/new:'New',updated:'Updated',cancelled:'Cancelled'/);
 assert.doesNotMatch(ui,/🟢 New|🟠 Updated|🔴 Cancelled|● New/);
 assert.match(css,/developer-br-change-badge\{padding:0;border:0!important;background:transparent!important/);
});
test('selected BR defaults to History and only the tabs and delivery area hide without selection',()=>{
 assert.match(ui,/developerBrTab='logs';/);
 assert.match(ui,/developerBrTab='logs';renderDeveloperBrChoices\(\)/);
 assert.match(ui,/developerBrWorkArea'\)\.classList\.toggle\('hidden',!hasSelectedBr\)/);
 assert.match(ui,/developerBrDetails'\)\.classList\.remove\('hidden'\)/);
 assert.match(css,/developer-br-details\.hidden\{display:none!important/);
});
test('Developer Jira table offers scoped assign/unassign and retains the confirmation on backend',()=>{
 assert.match(ui,/const developer=selectedRole==='software-developer',designer=selectedRole==='ux-designer'/);
 assert.match(ui,/send\('developerBrAssignment',\{brId,key:item.key,action:item.mine\?'unassign':'assign',expectedUpdated:item.updated\}\)/);
 assert.match(ui,/send\('roleJiraUnassign',\{key:item.key,brId:item.brId,expectedUpdated:item.updated,roleId:selectedRole\}\)/);
 assert.match(screen,/Unassign & Delete Work/);
 assert.match(screen,/developerBRCleanup\.removeLocalDevelopment/);

 const roleId='software-developer',brId='BR-007',updated='2026-12-01T05:20:00Z';
 const task={brId,updated,status:'To Do',taskRole:roleId,roleMappingVerified:true};
 const cases=[
  [{key:'TC-1',brId,updated,brRoot:true,roleScopes:{[roleId]:{available:true}}},'Assign My Role Tasks','developerBrAssignment',{action:'assign'}],
  [{key:'TC-2',brId:'BR-008',updated,brRoot:true,roleScopes:{[roleId]:{mine:true,persistent:true}}},'Release My Role Tasks','developerBrAssignment',{action:'unassign'}],
  [{key:'TC-3',brId:'BR-009',updated,brRoot:true,roleScopes:{[roleId]:{available:false}}},'Assigned to Other / unavailable'],
  [{...task,key:'TC-4',unassigned:true},'Assign to Me','roleJiraAssign',{roleId}],
  [{...task,key:'TC-5',mine:true},'Release Task','roleJiraUnassign',{roleId}],
  [{...task,key:'TC-6',unassigned:true,roleMappingVerified:false},'View Only'],
  [{...task,key:'TC-7',unassigned:true,taskRole:'ux-designer'},'View Only'],
  [{...task,key:'TC-8',brId:'BR-008',mine:true},'View Only'],
  [{...task,key:'TC-9',status:'In Progress',mine:true},'Release Task'],
  [{...task,key:'TC-10',status:'Done',unassigned:true},'Assign to Me']
 ];
 const elements={roleJiraTable:{classList:{add(){}}},roleJiraWork:{hidden:false},roleJiraStatus:{}};
 const messages=[];
 let buttons;
 const context={
  $:id=>elements[id],selectedRole:roleId,activeId:'project',items:cases.map(([item])=>item),
  roleJiraItems:[],roleJiraIncomplete:false,developerBrSyncWarnings:[],developerBrAssignmentBusy:false,developerBrBusy:false,
  projectConnectionsSnapshot:{jira:{key:'TC'}},projects:[],extensionSettings:{},roleData:{roles:[]},
  ATGVBAJiraEpics:{projectRows:()=>[],roleName:()=>''},ATGVCompletedBRHistory:{group:()=>[]},completedBARecords:()=>[],
  showDeveloperAssignedTickets(){},visibleRoleLabel:role=>role.label,renderBRLink(){},
  document:{createElement:()=>({
   children:[],
   append(child){this.children.push(child);},
   setAttribute(){},
   addEventListener(_name,handler){this.click=handler;}
  })},
  ATGVDataTables:{mount(_root,rows,columns){
   const action=columns.find(column=>column.label==='Action');
   buttons=rows.map(row=>action.render(row).children[0]);
  }},
  send:(command,payload)=>messages.push({command,...payload})
 };
 const render=ui.slice(ui.indexOf('function renderRoleJiraIssues('),ui.indexOf("$('roleJiraRefresh').addEventListener"));
 vm.runInNewContext(render+'\nrenderRoleJiraIssues(items);',context);

 for(const [index,[item,label,command,scope]] of cases.entries()){
  const button=buttons[index];
  assert.equal(button.textContent,label,item.key);
  assert.equal(button.disabled,!command,item.key);
  messages.length=0;
  context.developerBrAssignmentBusy=false;
  button.click();
  const expected=command?[{command,key:item.key,brId:item.brId,expectedUpdated:item.updated,...scope}]:[];
  assert.deepEqual(messages,expected,item.key);
 }
});
