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
 assert.match(ui,/send\('createBusinessRequirements',\{projectId:activeId,revision:brState\?\.revision\|\|'',resolveCurrent:fromChat\|\|!brState,openUploadImmediately:false\}\)/);
});

test('New BR always creates an empty record while legacy restart stays separate',()=>{
 const branch=host.slice(host.indexOf("case 'createBusinessRequirements':"),host.indexOf("case 'restartDiscoverySources':"));
 const fresh=branch.indexOf("if(msg.command==='createBusinessRequirements'){");
 assert.ok(fresh>=0&&fresh<branch.indexOf('await refreshBARegister'));
 assert.match(branch.slice(fresh,branch.indexOf('let identity;',fresh)),/await openIndependentBACycles\(projectId,\{createImmediately:true,openUpload:false\}\);\s*break;/);
 const click=ui.slice(ui.indexOf('function beginNewBusinessRequirement('),ui.indexOf("window.addEventListener('message'",ui.indexOf('function beginNewBusinessRequirement(')));
 assert.match(click,/openUploadImmediately:false/);
 assert.doesNotMatch(click,/openUploadImmediately:true/);
 assert.match(host,/brWorkflow\.startOrRestart\(registry,activeProject\.id,current\.revision/);
});
