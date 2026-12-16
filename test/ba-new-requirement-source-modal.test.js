'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {openNewRequirement}=require('../src/ba-new-requirement-ui');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
test('New Requirement source choice is modal; import and Grill stay inline',()=>{
 const ui=read('media/start.js'),host=read('src/lib/runtime/extension-runtime.js'),html=read('src/lib/webview/dashboard-html.js');
 assert.match(host,/const choice=await askHostDialog\('requirement-source'/);
 assert.match(html,/id="hostDialogRequirementSource"/);
 assert.match(html,/id="hostRequirementEpicUrl" type="url"/);
 assert.doesNotMatch(ui,/atgvInlineEpicUrl/);
 assert.match(host,/await service\.run\(\{record,store,ui/);
 assert.match(host,/await ui\.startGuided\(record\.sourceType==='documents'/);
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
test('dashboard upload selects multiple documents and reuses the guided BR workspace',()=>{
 const host=read('src/lib/runtime/extension-runtime.js'),workspace=read('src/ba-independent-cycle-workspace.js'),ui=read('media/start.js');
 assert.match(host,/if\(choice\.id==='documents'\)\{[\s\S]*?const files=await vscode\.window\.showOpenDialog\(\{title:'Upload Business Requirements documents',canSelectMany:true/);
 assert.match(host,/await openEpicBRDraft\(projectId,\{files\}\)/);
 assert.match(workspace,/step\.sourceType==='documents'\?/);
 assert.match(ui,/primary\('Add documents'/);
 assert.match(ui,/primary\('Save and revise sources'/);
});

test('Jira source uses the same inline BR workspace without requirement dialogs',async()=>{
 let opened=0;
 await openNewRequirement({vscode:{window:{}},root:'unused',chooseSource:async()=>({id:'jira',url:'https://example.atlassian.net/browse/TC-1'}),openJiraWorkspace:async choice=>{opened++;assert.equal(choice.id,'jira');},reviewSources:()=>assert.fail('separate source review'),requirementStep:()=>assert.fail('separate step')});
 assert.equal(opened,1);
 const host=read('src/lib/runtime/extension-runtime.js'),ui=read('media/start.js');
 assert.match(host,/await ui\.startGuided\(record\.sourceType==='documents'/);
 assert.match(host,/await service\.run\(\{record,store,ui/);
 assert.doesNotMatch(host,/requirementStep:step=>askHostDialog\('requirement-step'/);
 assert.match(ui,/if\(message\.mode==='guided'\)/);
});

test('only two source options; both new sources use the same full BR pipeline',()=>{
 const host=read('src/lib/runtime/extension-runtime.js'),ui=read('media/start.js'),html=read('src/lib/webview/dashboard-html.js'),drafts=read('src/ba-epic-drafts.js'),workspace=read('src/ba-independent-cycle-workspace.js');
 assert.doesNotMatch(html,/hostRequirementFullWorkflow/);assert.doesNotMatch(ui,/hostRequirementFullWorkflow/);
 assert.match(host,/store\.createDocuments\(files,\{fullBR:true\}\)/);assert.match(host,/store\.create\(url,\{fullBR:true\}\)/);
 assert.match(host,/openIndependentBACycles\(projectId,\{sourceBundle:/);
 assert.match(drafts,/if\(d\.fullBR&&d\.stage==='questions'\)return d/);
 assert.match(workspace,/await onAttached\(row\.pageId\);await mirrorArtifacts\(row\);await workspace\(row,false,true\)/);
});
