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
