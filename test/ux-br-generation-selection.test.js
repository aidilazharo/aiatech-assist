'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
test('UI/UX generation verifies the selected Epic before and after design generation',()=>{
 const host=read('src/lib/runtime/extension-runtime.js');
 const gen=host.slice(host.indexOf("case 'uxPipelineGenerate':"),host.indexOf("case 'uxPipelineDecide':"));
 assert.equal((gen.match(/currentPublishedRoleRegister\(projectId,\{targetEpic:key,accountId:/g)||[]).length,2);
 assert.match(gen,/Verifying the selected Business Requirement/);
 assert.match(host,/async function currentPublishedRoleRegister\(projectId,options=\{\}\)/);
});
test('UX refresh does not restart draft reads for an unchanged loaded selection or interrupt generation',()=>{
 const ui=read('media/start.js');
 assert.match(ui,/if\(!uxPipelineBusy&&\(previous!==uxSelectedKey\|\|!uxPipeline\)\)loadUxDrafts\(\)/);
 assert.match(ui,/if\(selectedRole==='ux-designer'&&!uxPipelineBusy\)renderUxTickets\(rows\)/);
 const line=ui.split('\n').find(x=>x.includes('roleJiraRefreshAfterSave=true')&&x.includes('uxPipelineLoaded'));
 assert.ok(line);assert.doesNotMatch(line,/uxDesignError|uxPipelineStopped/);
});
