'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
function extract(name){
 const match=source.match(new RegExp('function '+name+'\\([^)]*\\)\\{[\\s\\S]*?\\n\\}'));
 assert.ok(match,name+' is present');return match[0];
}
function mock(){
 const controls=Object.fromEntries(['architectStackSelect','architectSaveStack','architectResetStack','architectTestStack','architectApproveStack'].map(id=>[id,{value:'',disabled:false,title:''}]));
 // New Saved Stack UI needs DOM class/ARIA stubs and its project-scoped state.
 controls.architectSaveStack.classList={toggle(){}};
 controls.architectSaveStack.setAttribute=()=>{};
 const context=vm.createContext({
  activeId:'project-a',techStacks:[{id:'react'},{id:'angular'}],
  architectStackDraft:{projectId:'',stackId:'',manual:false},architectSharedStatus:null,architectActionBusy:false,architectCustomBusy:false,
  architectSaveSelectionProjectId:'project-a',architectSaveSelectionChanged:false,
  $:id=>controls[id]
 });
 vm.runInContext(extract('approvedArchitectStackId')+'\n'+extract('architectStackSelection')+'\n'+extract('syncArchitectStackButtons'),context);
 return {controls,context,call(name,project){return vm.runInContext(name+'(project)',vm.createContext({...context,project}));}};
}
test('unapproved saved stack and reset both default to the empty placeholder',()=>{
 const {controls,context}=mock();
 const select=project=>{context.project=project;return vm.runInContext('architectStackSelection(project)',context);};
 const sha='a'.repeat(40),saved={techStackId:'react',techStackPrepared:{stackId:'react',sha}};
 assert.equal(select(saved),'');
 assert.equal(select({...saved,techStackApproval:{status:'approved',stackId:'react',sha}}),'react');
 assert.equal(select({techStackId:'',techStackPrepared:null}),'');
 controls.architectStackSelect.value='';
 vm.runInContext('syncArchitectStackButtons(project)',context);
 assert.equal(controls.architectSaveStack.disabled,true);
 assert.equal(controls.architectApproveStack.disabled,true);
});
test('only current verified shared approval defaults the picker and manual selection survives refresh',()=>{
 const {context}=mock();
 const select=()=>vm.runInContext('architectStackSelection({})',context);
 context.architectSharedStatus={projectId:'project-a',value:{stackId:'custom',saved:true,approved:false}};
 assert.equal(select(),'');
 context.architectSharedStatus.value.approved=true;
 assert.equal(select(),'custom');
 context.architectSharedStatus.cached=true;
 assert.equal(select(),'');
 context.architectSharedStatus.cached=false;
 context.architectStackDraft={projectId:'project-a',stackId:'angular',manual:true};
 assert.equal(select(),'custom');
 context.activeId='project-b';
 assert.equal(select(),'');
});
test('after reset, changing selection allows Save; blank selections and active operations do not',()=>{
 const {controls,context}=mock();
 const project={techStackId:'',techStackPrepared:null};
 context.architectStackDraft={projectId:'project-a',stackId:'angular'};
 controls.architectStackSelect.value='angular';
 vm.runInContext('syncArchitectStackButtons(project)',vm.createContext({...context,project}));
 assert.equal(controls.architectSaveStack.disabled,false);
 controls.architectStackSelect.value='';
 vm.runInContext('syncArchitectStackButtons(project)',vm.createContext({...context,project}));
 assert.equal(controls.architectSaveStack.disabled,true);
 controls.architectStackSelect.value='angular';context.architectActionBusy=true;
 vm.runInContext('syncArchitectStackButtons(project)',vm.createContext({...context,project}));
 assert.equal(controls.architectSaveStack.disabled,true);
 context.architectActionBusy=false;context.architectCustomBusy=true;
 vm.runInContext('syncArchitectStackButtons(project)',vm.createContext({...context,project}));
 assert.equal(controls.architectSaveStack.disabled,true);
});
test('selecting another prepared stack offers a confirmed Switch & Save action',()=>{
 const {controls,context}=mock();
 controls.architectStackSelect.value='angular';
 const project={techStackId:'react',techStackPrepared:{stackId:'react'}};
 vm.runInContext('syncArchitectStackButtons(project)',vm.createContext({...context,project}));
 assert.equal(controls.architectSaveStack.disabled,false);
 assert.equal(controls.architectSaveStack.textContent,'Switch & Save Stack');
 assert.match(controls.architectSaveStack.title,/confirm switching/);
});
test('switch action is disabled only while busy and never bypasses the guarded Git reset',()=>{
 const {controls,context}=mock();
 controls.architectStackSelect.value='angular';
 const project={techStackId:'react',techStackPrepared:{stackId:'react',branch:'bootstrap/react-initial'}};
 context.architectActionBusy=true;
 vm.runInContext('syncArchitectStackButtons(project)',vm.createContext({...context,project}));
 assert.equal(controls.architectSaveStack.disabled,true);
 context.architectActionBusy=false;
 vm.runInContext('syncArchitectStackButtons(project)',vm.createContext({...context,project}));
 assert.equal(controls.architectSaveStack.disabled,false);
 const host=fs.readFileSync(path.join(__dirname,'../test/generated/extension-source.txt'),'utf8');
 const handler=host.slice(host.indexOf("case 'architectSaveStack':{"),host.indexOf("case 'architectTestStack':{"));
 assert.match(handler,/resetService\.plan\(\{root,project:priorPrepared,baseBranch\}\)/);
 assert.match(handler,/uiWarning\('Switch technology stack/);
 assert.match(handler,/if\(proceed!==action\).*?break;/);
 assert.match(handler,/resetService\.resetWithProjectArchive\(\{root,project:priorPrepared,baseBranch,expectedPlan:plan,/);
 assert.match(handler,/expectedArchivePlan:archivePlan/);
 assert.match(handler,/techStackGeneration:result\.nextGeneration/);
 assert.match(handler,/orchestrator\.bootstrap\(\{root,stackId:id,generation:preparedProject\.techStackGeneration/);
});
test('dashboard render and response handlers recalculate Save state after reset',()=>{
 assert.match(source,/picker\.value=architectStackSelection\(project\);[\s\S]*?syncArchitectStackButtons\(project\);/);
 assert.match(source,/architectActionBusy=false;renderRoleWork\(\);/);
 assert.match(source,/architectStackSelect'\)\.addEventListener\('change'/);
 assert.match(source,/if\(msg\.type==='architectStackCancelled'\|\|msg\.type==='architectStackError'\)[\s\S]*?syncArchitectStackButtons/);
});

test('approved local or live shared stack locks selection, unapproved stack remains selectable',()=>{
 const {controls,context}=mock(),sha='a'.repeat(40);
 context.project={techStackId:'react',techStackPrepared:{stackId:'react',sha},techStackApproval:{status:'approved',stackId:'react',sha}};
 controls.architectStackSelect.value='angular';
 vm.runInContext('syncArchitectStackButtons(project)',context);
 assert.equal(controls.architectStackSelect.value,'react');assert.equal(controls.architectStackSelect.disabled,true);
 context.project={};vm.runInContext('syncArchitectStackButtons(project)',context);assert.equal(controls.architectStackSelect.disabled,false);
 context.architectSharedStatus={projectId:'project-a',value:{approved:true,stackId:'react'}};
 controls.architectStackSelect.value='angular';vm.runInContext('syncArchitectStackButtons(project)',context);
 assert.equal(controls.architectStackSelect.value,'react');assert.equal(controls.architectStackSelect.disabled,true);
});
