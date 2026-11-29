'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.join(__dirname,'..');
const host=fs.readFileSync(path.join(root,'test/generated/extension-source.txt'),'utf8');
const ui=fs.readFileSync(path.join(root,'media/start.js'),'utf8');
const progress=require('../media/ba-progress');

test('Start never shows Next Step Upload and navigation uses a standalone section for subsequent steps',()=>{
 assert.doesNotMatch(host,/id="baStartNextActions"/);
 assert.doesNotMatch(ui,/start:\$\('baStartNextActions'\)/);
 assert.match(host,/id="baStepNavigation"/);
 assert.match(host,/id="baPreviousStep"/);
 assert.match(ui,/navigation.classList.toggle\('hidden',displayed==='start'\)/);
 assert.match(ui,/previousButton.disabled=!previousDefinition\?.selectable\|\|navigatingBusy/);
 assert.match(host,/id="baNextStep"/);
 assert.equal(progress.definitions.length,10);
});
test('New Business Requirement is enabled at Start with an active project even without a local register',()=>{
 assert.match(ui,/\$\('baNewRequirement'\)\.classList\.toggle\('hidden',displayed!=='start'\)/);
 assert.match(ui,/\$\('baNewRequirement'\)\.disabled=displayed!=='start'\|\|!activeId;/);
 assert.doesNotMatch(ui,/canBeginOrResume|const canStartNew/);
 assert.doesNotMatch(host,/id="baNewRequirement"[^>]*\sdisabled\b/);
 assert.match(ui,/send\('createBusinessRequirements',\{projectId:activeId,revision:brState\?\.revision\|\|'',resolveCurrent:fromChat\|\|!brState,openUploadImmediately:true\}\)/);
});

test('Starting a legacy cycle requires confirmation and busy Start requests use an independent cycle',()=>{
 assert.match(host,/const hasPrior=existing\.length>0/);
 assert.match(host,/uiWarning\(`Start a new independent Business Requirements cycle\?[^\n]*\n\s*if\(answer!==action\)\{cancelled=true;break;\}/);
 assert.match(host,/brWorkflow\.startOrRestart\(registry,activeProject\.id,current\.revision/);
 const busyBranch=ui.match(/if\(baBusyTask\|\|discoveryImportBusy\|\|brEditorSaving\|\|discoveryDirty\|\|brEditorDirty\|\|window\.ATGVBusinessRequirements\?\.dirty\(\)\|\|Object\.keys\(brState\?\.pending\|\|\{\}\)\.length\)\{([\s\S]*?)\n \}/);
 assert.ok(busyBranch,'Expected the Start click guard for unsaved or in-progress work');
 assert.match(busyBranch[1],/send\('createBusinessRequirements',\{projectId:activeId,revision:brState\?\.revision\|\|'',resolveCurrent:true,openUploadImmediately:true,independentOnly:true\}\);\s*return;\s*$/);
 const independentBranch=host.match(/if\(msg\.command==='createBusinessRequirements'&&msg\.independentOnly===true&&coordinationProvider\(\)==='jira-confluence'\)\{([\s\S]*?)\n\s*\}/);
 assert.ok(independentBranch,'Expected the host route for independent creation');
 assert.match(independentBranch[1],/await openIndependentBACycles\(projectId,\{createImmediately:true,openUpload:!!msg\.openUploadImmediately\}\);\s*break;\s*$/);
 assert.match(host,/if\(msg\.openUploadImmediately\)\{/);
 assert.match(host,/await importDiscoveryDocument\('business-analyst'\)/);
});
