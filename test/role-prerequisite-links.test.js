'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.join(__dirname,'..'),ui=fs.readFileSync(path.join(root,'media/start.js'),'utf8');
const markup=fs.readFileSync(path.join(root,'src/lib/webview/dashboard-html.js'),'utf8');
const order=fs.readFileSync(path.join(root,'src/jira-completion-order.js'),'utf8');
function element(tag){return {tag,children:[],hidden:false,disabled:false,textContent:'',append(...x){this.children.push(...x)},replaceChildren(){this.children=[]},get childElementCount(){return this.children.length},setAttribute(k,v){this[k]=v},addEventListener(k,v){this[k]=v}};}
function harness(){
 const nodes=Object.fromEntries(['uxPrerequisiteLinks','uxTaskDetailsButton','developerBrPrerequisiteLinks','developerBrTaskDetailsButton'].map(id=>[id,element('div')]));
 const events=[],ctx={activeId:'p',roleJiraProject:'p',roleJiraRole:'ux-designer',$:id=>nodes[id],document:{createElement:element},openJiraIssueModal:key=>events.push(key)};
 vm.createContext(ctx);
 const api=vm.runInContext(ui.slice(ui.indexOf('function uxTicketState('),ui.indexOf('function uxPrerequisiteText('))+'\n({roleTaskPrerequisites,renderRoleTaskPrerequisites})',ctx);
 return {nodes,events,ctx,api};
}
const ux='ux-designer',dev='software-developer';
const rows=[
 {key:'TC-100',brRoot:true,brId:'BR-012',roleScopes:{[ux]:{count:1,available:true,keys:['TC-101']},[dev]:{count:1,mine:true,keys:['TC-102']}}},
 {key:'TC-101',brId:'BR-012',unassigned:true,taskRole:ux,completionBlocked:true,completionWaitingDependencies:['TC-99','TC-98'],completionBlockers:['Prerequisites must be completed: (TC-99)','BA mapping needs repair']},
 {key:'TC-102',brId:'BR-012',mine:true,taskRole:dev,completionBlocked:true,completionWaitingDependencies:['TC-101']},
 {key:'TC-99',summary:'Prepare design',status:'In Progress',roleName:'BA',assigneeId:'a',assignee:'Owner'},
 {key:'TC-98',status:'Done',completionBlocked:true}
];
test('exact unfinished prerequisites are deduplicated without dropping other blocker messages',()=>{
 const {api}=harness(),p=api.roleTaskPrerequisites([rows[1],{...rows[1],key:'TC-103'}],rows);
 assert.equal(p.links.map(x=>x.key).join(),'TC-99,TC-98');assert.equal(p.reasons.join(),'BA mapping needs repair');
 assert.equal(api.roleTaskPrerequisites([{completionBlocked:true,completionDependencies:['TC-98']}],[{key:'TC-98',status:'Done',completionBlocked:false}]).links.length,0);
});
test('blocked UI/UX selection exposes prerequisite and task detail modal links without enabling generation',()=>{
 const {nodes,events,api}=harness();api.renderRoleTaskPrerequisites(ux,'',rows);
 assert.equal(nodes.uxPrerequisiteLinks.hidden,false);nodes.uxTaskDetailsButton.onclick();assert.equal(events.pop(),'TC-101');
 const flatten=x=>[x,...x.children.flatMap(flatten)];
 flatten(nodes.uxPrerequisiteLinks).find(x=>x.title==='View Jira TC-99 details').click();assert.equal(events.pop(),'TC-99');
 assert.match(ui,/option\.disabled=blocked&&!completed/);
});
test('developer details resolve to the current role task and stale project data is hidden',()=>{
 const {nodes,events,ctx,api}=harness();ctx.roleJiraRole=dev;api.renderRoleTaskPrerequisites(dev,'BR-012',rows);
 assert.equal(nodes.developerBrPrerequisiteLinks.hidden,false);nodes.developerBrTaskDetailsButton.onclick();assert.equal(events.pop(),'TC-102');
 ctx.roleJiraProject='another';api.renderRoleTaskPrerequisites(dev,'BR-012',rows);
 assert.equal(nodes.developerBrPrerequisiteLinks.hidden,true);assert.equal(nodes.developerBrTaskDetailsButton.disabled,true);
});
test('both selector detail icons and backend exact waiting keys exist',()=>{
 for(const id of ['uxTaskDetailsButton','developerBrTaskDetailsButton','uxPrerequisiteLinks','developerBrPrerequisiteLinks'])assert.ok(markup.includes('id="'+id+'"'));
 assert.match(order,/completionWaitingDependencies:waiting/);
});
