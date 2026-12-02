'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.join(__dirname,'..');
const source=fs.readFileSync(path.join(root,'media/start.js'),'utf8');
const start=source.indexOf('function uxTicketState('),end=source.indexOf('function renderUxTicketMenu(',start);
assert.ok(start>=0&&end>start);
const api=vm.runInNewContext(source.slice(start,end)+'\n({uxTicketState,uxPrerequisiteText})');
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
test('owned and available UI/UX work share the same prerequisite gate',()=>{
 const select=source.slice(source.indexOf('function renderUxTickets('),source.indexOf('function loadUxDrafts('));
 assert.match(select,/scoped\.some\(item=>uxTicketState\(item\)!=='Completed'&&\(item\.completionBlocked!==false/);
 assert.match(select,/option\.disabled=blocked&&!completed/);
 const host=fs.readFileSync(path.join(root,'src/lib/runtime/extension-runtime.js'),'utf8');
 const generation=host.slice(host.indexOf("case 'uxPipelineGenerate':"),host.indexOf("case 'uxPublishFrontend':"));
 assert.ok(generation.indexOf('order.liveRows(config,token)')<generation.indexOf('claim:true'));
 assert.match(generation,/jiraMove\(config,token,entry\.key,exact\[0\]\.id/);
});
