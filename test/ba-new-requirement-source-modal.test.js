'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {openNewRequirement}=require('../src/ba-new-requirement-ui');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
test('New Requirement source modal contains two exclusive choices and an Epic URL field',()=>{
 const html=read('src/lib/webview/dashboard-html.js'),ui=read('media/start.js'),host=read('src/lib/runtime/extension-runtime.js');
 assert.match(html,/id="hostRequirementDocuments" value="documents"/);
 assert.match(html,/id="hostRequirementJira" value="jira"/);
 assert.match(html,/id="hostRequirementEpicUrl" type="url"/);
 assert.match(ui,/value=jira\?\{id:'jira',url\}:\{id:'documents'\}/);
 assert.match(host,/chooseSource:\(\)=>askHostDialog\('requirement-source'/);
});
test('canceling source modal never opens a native Quick Pick or creates artifacts',async()=>{
 await openNewRequirement({vscode:{window:{showQuickPick:()=>assert.fail('native source picker'),showOpenDialog:()=>assert.fail('file picker')}},root:'unused',chooseSource:async()=>undefined});
});
test('upload choice opens the native multi-file picker immediately; cancel preserves state',async()=>{
 let picked=0;
 await openNewRequirement({vscode:{window:{showQuickPick:()=>assert.fail('native source picker'),showOpenDialog:async options=>{picked++;assert.equal(options.canSelectMany,true);return undefined;}}},root:'unused',chooseSource:async()=>({id:'documents'})});
 assert.equal(picked,1);
});

test('dashboard document source opens the BR workspace without separate review or picker',async()=>{
 let opened=0;
 await openNewRequirement({vscode:{window:{showOpenDialog:()=>assert.fail('duplicate file picker')}},root:'unused',chooseSource:async()=>({id:'documents'}),openDocumentWorkspace:async()=>{opened++;},reviewSources:()=>assert.fail('separate source review')});
 assert.equal(opened,1);
});
test('dashboard upload binds to independent BR workspace and renders saved document before mapping',()=>{
 const host=read('src/lib/runtime/extension-runtime.js'),workspace=read('src/ba-independent-cycle-workspace.js'),ui=read('media/start.js');
 assert.match(host,/openDocumentWorkspace:\(\)=>\{check\(\);return openIndependentBACycles\(projectId,\{createImmediately:true,openUpload:true\}\);\}/);
 const initial=workspace.slice(workspace.indexOf(' if(createImmediately){'),workspace.indexOf(' let firstVisit=!createImmediately;'));
 assert.ok(initial.indexOf('if(!files?.length)return;')<initial.indexOf('await createBlankRecord()'));
 assert.match(initial,/await upload\(row,\{selectedFile,deferMapping:true\}\)/);
 assert.match(initial,/await workspace\(row,false,true\)/);
 assert.match(workspace,/if\(deferMapping\)return saved;/);
 assert.match(ui,/source\.closest\('details'\)\.open=true/);
});

test('Jira source uses the same inline BR workspace without requirement dialogs',async()=>{
 let opened=0;
 await openNewRequirement({vscode:{window:{}},root:'unused',chooseSource:async()=>({id:'jira',url:'https://example.atlassian.net/browse/TC-1'}),openJiraWorkspace:async choice=>{opened++;assert.equal(choice.id,'jira');},reviewSources:()=>assert.fail('separate source review'),requirementStep:()=>assert.fail('separate step')});
 assert.equal(opened,1);
 const host=read('src/lib/runtime/extension-runtime.js'),ui=read('media/start.js');
 assert.match(host,/openJiraWorkspace:async choice=>/);
 assert.match(host,/requirementStep:step=>ui\.guided\(step\)/);
 assert.doesNotMatch(host,/requirementStep:step=>askHostDialog\('requirement-step'/);
 assert.match(ui,/if\(message\.mode==='guided'\)/);
});
