'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.join(__dirname,'..');
const source=fs.readFileSync(path.join(root,'media/start.js'),'utf8');
const functions=['uxTicketState','uxPrerequisiteText'].map(name=>{
 const start=source.indexOf('function '+name+'('),end=source.indexOf('\n}',start);
 assert.ok(start>=0&&end>start,name);
 return source.slice(start,end+2);
});
const api=vm.runInNewContext(functions.join('\n')+'\n({uxTicketState,uxPrerequisiteText})');
test('UI/UX status follows real Jira categories, excluding cancelled work',()=>{
 assert.equal(api.uxTicketState({statusCategory:'new',status:'To Do'}),'Ready');
 assert.equal(api.uxTicketState({statusCategory:'indeterminate',status:'In Progress'}),'In Progress');
 assert.equal(api.uxTicketState({statusCategory:'done',status:'Done'}),'Completed');
 assert.equal(api.uxTicketState({statusCategory:'done',status:'Cancelled'}),'Cancelled');
});
test('blocked prerequisite includes order, status, role and optional assignee',()=>{
 const blocked={completionBlocked:true,completionDependencies:['TC-3']};
 const prerequisite={key:'TC-3',completionOrder:'BR-001-A3',statusCategory:'indeterminate',roleName:'UI/UX Designer',assigneeId:'abc',assignee:'Aidil Azhar'};
 assert.equal(api.uxPrerequisiteText([blocked],[prerequisite])[0],'prerequisite : BR-001-A3 (In Progress) UI/UX Designer - Aidil Azhar');
 assert.equal(api.uxPrerequisiteText([blocked],[{...prerequisite,assigneeId:'',assignee:''}])[0],'prerequisite : BR-001-A3 (In Progress) UI/UX Designer');
 assert.equal(api.uxPrerequisiteText([blocked],[{...prerequisite,statusCategory:'done',completionBlocked:false}]).length,0);
});
test('UI/UX discovery preserves availability metadata and host revalidates the scope',()=>{
 const select=source.slice(source.indexOf('function renderUxTickets('),source.indexOf('function loadUxDrafts('));
 assert.match(select,/scoped\.some\(item=>uxTicketState\(item\)!=='Completed'&&\(item\.completionBlocked!==false/);
 assert.match(select,/option\.disabled=false/);
 const host=fs.readFileSync(path.join(root,'src/lib/runtime/extension-runtime.js'),'utf8');
 const generation=host.slice(host.indexOf("case 'uxPipelineGenerate':"),host.indexOf("case 'uxPublishFrontend':"));
 assert.ok(generation.indexOf('order.liveRows(config,token)')<generation.indexOf('claim:true'));
 assert.match(generation,/jiraMove\(config,token,entry\.key,exact\[0\]\.id/);
});

test('UI/UX BR discovery lists Jira-only Epics and identifies duplicate BR numbers without treating them as ready',()=>{
 const start=source.indexOf('function uxBrCandidates('),end=source.indexOf('function renderUxTickets(',start);
 const api=require('../media/ba-jira-epics');
 const list=vm.runInNewContext(source.slice(start,end)+'\nuxBrCandidates',{visibleRoleBrRoots:api.visibleRoleBrRoots});
 const rows=[{key:'TC-1',type:'Epic',summary:'BR-020: Audit history'},{key:'TC-2',type:'Epic',summary:'BR-019: Access'},{key:'TC-3',type:'Task',summary:'BR-018: Task'},{key:'OTHER-1',type:'Epic',summary:'BR-017: Other'},{key:'TC-4',type:'Epic',summary:'BR-020: Duplicate'}];
 rows.push({key:'TC-10',type:'UI/UX Design',parentKey:'TC-1'},{key:'TC-11',type:'UI/UX Design',parentKey:'TC-4'},{key:'TC-12',type:'Development Task',parentKey:'TC-2'});
 const result=list(rows,{brs:[]},'TC');
 assert.equal(result.length,2);assert.equal(result[0].br.id,'BR-020');assert.equal(result[0].duplicate,true);assert.equal(result[1].duplicate,true);
 assert.match(source,/Jira BR exists; verified publication mapping required/);
 assert.match(source,/No ready Business Requirements/);
});

test('Generate UI/UX stays available for a selected BR regardless of stale completion metadata',()=>{
 const start=source.indexOf('function uxGenerateActionDisabled('),end=source.indexOf('\n}',start);
 const disabled=vm.runInNewContext(source.slice(start,end+2)+'\nuxGenerateActionDisabled');
 const base={key:'TC-10',option:{disabled:false,dataset:{canStart:'false',state:'Completed'}},waiting:false,busy:false,stopping:false,canStop:true};
 assert.equal(disabled(base),false);
 assert.equal(disabled({...base,option:{disabled:false,dataset:{canStart:'true'}}}),false);
 assert.equal(disabled({...base,key:''}),true);
 assert.equal(disabled({...base,option:null}),true);
 assert.equal(disabled({...base,waiting:true}),true);
 assert.equal(disabled({...base,busy:true}),false);
 assert.equal(disabled({...base,busy:true,stopping:true}),true);
 assert.equal(disabled({...base,busy:true,canStop:false}),true);
 const actions=source.slice(source.indexOf('function renderUxActions('),source.indexOf('function uxTicketState('));
 assert.doesNotMatch(actions,/dataset\?\.canStart|dataset\?\.state==='Completed'/);
 const begin=source.slice(source.indexOf('function beginUxGeneration('),source.indexOf("$('uxGenerateUIUX').addEventListener"));
 assert.match(begin,/if\(!uxPipeline\)\{loadUxDrafts\(\)/);
 assert.match(begin,/if\(!uxFramework\)\{send\('uxFrameworkRead'/);
});
