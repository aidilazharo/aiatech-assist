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


test('selected UI/UX BR has a read-only repair action independent of generation',()=>{
 const html=read('src/lib/webview/dashboard-html.js'),ui=read('media/start.js'),host=read('src/lib/runtime/extension-runtime.js');
 assert.match(html,/id="uxRepairBrMapping"[^>]*title="Repair BR Mapping"/);
 assert.match(ui,/send\('uxRepairBrMapping',\{key:uxSelectedKey,roleId:'ux-designer'\}\)/);
 assert.match(ui,/if\(!uxSelectedKey\|\|uxBrRepairBusy\(\)\)return/);
 const repair=host.slice(host.indexOf("case 'uxRepairBrMapping':"),host.indexOf("case 'uxPipelineGenerate':"));
 assert.match(repair,/currentPublishedRoleRegister\(projectId,\{config,token,targetEpic:key,accountId:self.accountId,repairRoles:false\}\)/);
 assert.match(repair,/saveMappings\(registry,projectId,\{site,register:repaired,onlyBrId:brId\}\)/);
 assert.doesNotMatch(repair,/jiraMove\(|claimBrRoleForRun\(|aiAnswer\(|uxDesignPipeline\.generate\(/);
});
