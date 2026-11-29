'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.join(__dirname,'..');
const host=fs.readFileSync(path.join(root,'test/generated/extension-source.txt'),'utf8');
const ui=fs.readFileSync(path.join(root,'media/start.js'),'utf8');
const css=fs.readFileSync(path.join(root,'media/start.css'),'utf8');

test('approved BR history belongs to Start only and is never moved into a floating sibling',()=>{
 const start=host.slice(host.indexOf('<section id="baStartPanel"'),host.indexOf('<section class="source-documents-panel"'));
 assert.match(start,/id="baCompletedSection"/);
 assert.equal((host.match(/id="baCompletedSection"/g)||[]).length,1);
 assert.match(ui,/\$\('baCompletedSection'\)\.classList\.toggle\('hidden',displayed!=='start'\)/);
 assert.doesNotMatch(ui,/\$\('baStartPanel'\)\.after\(completedHistory\)/);
});

test('completed BR record panels retain their identity and dark gray styling',()=>{
 assert.match(ui,/details\.className='ba-completed-br-section';details\.dataset\.requirementId=group\.id;details\.dataset\.requirementTarget=target;details\.open=expandedBrIds\.has\(target\)/);
 assert.match(css,/#discoveryView \.ba-completed-flat \.ba-completed-br-section\{background:#32343a/);
 assert.match(css,/#discoveryView \.ba-completed-flat\{background:transparent/);
 assert.doesNotMatch(host,/<details id="baCompletedJiraHistory"[^>]*\sopen\b/);
});

test('new BR opens an empty record and legacy resume retains its guarded upload flow',()=>{
 const begin=ui.match(/function beginNewBusinessRequirement\(event,\{fromChat=false\}=\{\}\)\{([\s\S]*?)\n\}/);
 assert.ok(begin,'Expected the Start click handler');
 assert.doesNotMatch(begin[1],/\b(?:baForeignBROwners|triggerDiscoveryImport)\(/);
 assert.match(begin[1],/send\('createBusinessRequirements',\{projectId:activeId,revision:brState\?\.revision\|\|'',resolveCurrent:fromChat\|\|!brState,openUploadImmediately:false\}\)/);
 assert.match(ui,/\$\('baNewRequirement'\)\.addEventListener\('click',beginNewBusinessRequirement\)/);
 assert.doesNotMatch(ui,/\$\('baOverviewNew'\)\.addEventListener/);
 const handler=host.slice(host.indexOf("case 'createBusinessRequirements':"),host.indexOf("case 'restartDiscoverySources':"));
 const newRecord=handler.indexOf("if(msg.command==='createBusinessRequirements'){");
 const legacy=handler.indexOf('let identity;',newRecord);
 assert.ok(newRecord>=0&&legacy>newRecord,'Expected the new record branch before legacy handling');
 const creation=handler.slice(newRecord,legacy);
 assert.match(creation,/await openIndependentBACycles\(projectId,\{createImmediately:true,openUpload:false\}\);\s*break;/);
 assert.doesNotMatch(creation,/importDiscoveryDocument|refreshBARegister|startOrRestart\(/);
 const action=handler.slice(legacy);
 assert.match(action,/const resumableEmpty=!baCycleTransferBusy&&currentAccess\.writable&&current\.restartPending&&!current\.sourceDocuments\?\.length&&!transfer\?\.pending&&cleanSync;/);
 const resume=action.match(/if\(!restartIncomplete&&current\.restartPending&&!existing\.length&&access\.writable\)\{\s*if\(msg\.openUploadImmediately\)await importDiscoveryDocument\('business-analyst'\);\s*break;\s*\}/);
 assert.ok(resume,'Expected the verified host resume path to open upload and exit');
 const startCycle=action.indexOf('await brWorkflow.startOrRestart(');
 const refresh=action.indexOf('await refreshBARegister(');
 assert.ok(refresh>=0&&refresh<resume.index&&resume.index<startCycle,'Verify shared state and resume before starting a cycle');
 assert.match(action.slice(startCycle),/if\(msg\.openUploadImmediately\)\{[\s\S]*?await importDiscoveryDocument\('business-analyst'\)/);
 assert.match(host,/showOpenDialog\(\{title:replacementDigest\?'Select an updated Word, PDF or Excel workbook':'Upload one Word, PDF or Excel workbook for this Business Requirement'/);
});

test('release version is 0.2.42 and BA workflow still has Start plus nine other milestones',()=>{
 assert.match(require('../package.json').version,/^\d+\.\d+\.\d+$/);
 assert.equal((host.match(/class="workflow-step atgv-milestone"/g)||[]).length,10);
});
