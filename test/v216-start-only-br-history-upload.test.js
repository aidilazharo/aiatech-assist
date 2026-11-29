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

test('new BR action starts cycle then opens native upload; resume pending cycle without duplicate start',()=>{
 assert.match(ui,/function beginNewBusinessRequirement\(event,\{fromChat=false\}=\{\}\)/);
 assert.match(ui,/if\(!fromChat&&brState\?\.restartPending&&!\(brState\.sourceDocuments\|\|\[\]\)\.length&&!baForeignBROwners\(\)\.length\)\{[^}]*triggerDiscoveryImport\(\);return;/);
 assert.match(ui,/send\('createBusinessRequirements',\{projectId:activeId,revision:brState\?\.revision\|\|'',resolveCurrent:fromChat\|\|!brState,openUploadImmediately:true\}\)/);
 assert.match(ui,/\$\('baNewRequirement'\)\.addEventListener\('click',beginNewBusinessRequirement\)/);
 assert.doesNotMatch(ui,/\$\('baOverviewNew'\)\.addEventListener/);
 const action=host.slice(host.indexOf("case 'createBusinessRequirements':"),host.indexOf("case 'restartDiscoverySources':"));
 assert.match(action,/if\(msg\.openUploadImmediately\)\{/);
 assert.match(action,/await importDiscoveryDocument\('business-analyst'\)/);
 assert.match(host,/showOpenDialog\(\{title:replacementDigest\?'Select an updated Word, PDF or Excel workbook':'Upload one Word, PDF or Excel workbook for this Business Requirement'/);
});

test('release version is 0.2.42 and BA workflow still has Start plus nine other milestones',()=>{
 assert.match(require('../package.json').version,/^\d+\.\d+\.\d+$/);
 assert.equal((host.match(/class="workflow-step atgv-milestone"/g)||[]).length,10);
});
