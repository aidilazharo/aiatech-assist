'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const ATGVBAJiraEpics=require('../media/ba-jira-epics');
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
 const epic={type:'Epic',updated,brRoot:true};
 const task={type:'Task',brId,updated,parentKey:'TC-1',status:'To Do',taskRole:roleId,roleMappingVerified:true,completionBlocked:false};
 const cases=[
  [{...epic,key:'TC-1',brId,roleScopes:{[roleId]:{count:6,available:true,keys:['TC-4','TC-5','TC-9','TC-10','TC-11','TC-12']}}},'Assign My Role Tasks','developerBrAssignment',{action:'assign'}],
  [{...epic,key:'TC-2',brId:'BR-008',roleScopes:{[roleId]:{count:1,mine:true,persistent:true,keys:['TC-8']}}},'Release My Role Tasks','developerBrAssignment',{action:'unassign'}],
  [{...epic,key:'TC-3',brId:'BR-009',roleScopes:{[roleId]:{count:1,available:false,keys:['TC-13']}}},'Assigned to Other / unavailable'],
  [{...task,key:'TC-4',unassigned:true},'Take Task','roleJiraAssign',{roleId}],
  [{...task,key:'TC-5',mine:true},'Release Task','roleJiraUnassign',{roleId}],
  [{...task,key:'TC-6',unassigned:true,roleMappingVerified:false},'View Only'],
  [{...task,key:'TC-7',type:'Story',unassigned:true,taskRole:'ux-designer'},'View Only'],
  [{...task,key:'TC-8',brId:'BR-008',parentKey:'TC-2',mine:true},'View Only'],
  [{...task,key:'TC-9',parentKey:'TC-7',status:'In Progress',mine:true},'Release Task'], // Active work cannot be released.
  [{...task,key:'TC-10',status:'Done',unassigned:true},'Take Task'], // Completed work cannot be claimed.
  [{...task,key:'TC-11',unassigned:true,completionBlocked:true},'Blocked'],
  [{...task,key:'TC-12',unassigned:true,completionBlocked:undefined},'Take Task'], // Readiness must be verified.
  [{...task,key:'TC-13',brId:'BR-009',parentKey:'TC-3',assignee:'Other user'},'View Only']
 ];
 const unrelated={...task,key:'TC-14',taskRole:'ux-designer',unassigned:true};
 const elements={roleJiraTable:{classList:{add(){}}},roleJiraWork:{hidden:false},roleJiraStatus:{}};
 const messages=[];
 let buttons;
 const context={
  $:id=>elements[id],selectedRole:roleId,activeId:'project',items:[...cases.map(([item])=>item),unrelated],
  roleJiraItems:[],roleJiraIncomplete:false,developerBrSyncWarnings:[],developerBrAssignmentBusy:false,developerBrBusy:false,
  projectConnectionsSnapshot:{jira:{key:'TC'}},projects:[],extensionSettings:{},roleData:{roles:[]},
  ATGVBAJiraEpics,ATGVCompletedBRHistory:{group:()=>[]},completedBARecords:()=>[],
  showDeveloperAssignedTickets(){},visibleRoleLabel:role=>role.label,renderBRLink(){},
  document:{createElement:()=>({
   children:[],
   append(child){this.children.push(child);},
   setAttribute(){},
   addEventListener(_name,handler){this.click=handler;}
  })},
  ATGVDataTables:{mount(_root,rows,columns){
   const action=columns.find(column=>column.label==='Action');
   buttons=new Map(rows.map(row=>[row.key,action.render(row).children[0]]));
  }},
  send:(command,payload)=>messages.push({command,...payload})
 };
 const picker=ui.slice(ui.indexOf('function renderRoleBrPicker('),ui.indexOf("$('roleBrSelect')?.addEventListener"));
 const render=ui.slice(ui.indexOf('function renderRoleJiraIssues('),ui.indexOf("$('roleJiraRefresh').addEventListener"));
 vm.runInNewContext(picker+'\n'+render+'\nrenderRoleJiraIssues(items);',context);

 assert.deepEqual([...buttons.keys()],cases.map(([item])=>item.key));
 for(const [item,label,command,scope] of cases){
  const button=buttons.get(item.key);
  assert.equal(button.textContent,label,item.key);
  assert.equal(button.disabled,!command,item.key);
  messages.length=0;
  context.developerBrAssignmentBusy=false;
  button.click();
  const expected=command?[{command,key:item.key,brId:item.brId,expectedUpdated:item.updated,...scope}]:[];
  assert.deepEqual(messages,expected,item.key);
 }
});
