'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.join(__dirname,'..');
const host=fs.readFileSync(path.join(root,'test/generated/extension-source.txt'),'utf8');
const client=fs.readFileSync(path.join(root,'media/start.js'),'utf8');
const css=fs.readFileSync(path.join(root,'media/start.css'),'utf8');
const plans=require('../src/role-step-engine');
test('circle steps are at the top of My Work with no duplicate progress displays',()=>{
 const view=host.slice(host.indexOf('<main id="workView"'),host.indexOf('<main id="discoveryView"'));
 const head=view.indexOf('id="workTitle"'),circles=view.indexOf('id="roleStepButtons"'),delivery=view.indexOf('id="deliveryWorkspace"');
 assert.ok(head>=0&&circles>head&&delivery>circles,'the progress circles appear above My Work');
 assert.equal((host.match(/id="roleStepButtons"/g)||[]).length,1);
 assert.equal((host.match(/id="roleStepStatus"/g)||[]).length,1);
 assert.match(view,/id="roleStepButtons" class="role-circle-steps"/);
 assert.match(view,/id="roleStepProgress"/);
 assert.match(view,/class="progress-track hidden"/);
});
test('circle UI is status-aware, keyboard accessible, selectable and scoped',()=>{
 for(const token of ['role-circle-step-marker','role-circle-step-title','role-circle-step-count','aria-pressed','aria-label','button.dataset.status=step.status','scrollIntoView','roleStepsForScope()','selectedRoleStepScope'])assert.ok(client.includes(token),token);
 for(const token of ['role-circle-step[data-status="completed"]','role-circle-step[data-status="blocked"]','role-circle-step[data-status="review"]','role-circle-step.selected','role-circle-step:focus-visible','overflow-x:auto'])assert.ok(css.includes(token),token);
 assert.match(client,/button\.addEventListener\('click',\(\)=>\{/);
 assert.match(client,/button\.title=step\.title/);
});
test('each standard and optional SDLC role has configured step plan',()=>{
 const expected=['business-analyst','product-owner','project-manager','solution-architect','ux-designer','software-developer','qa-engineer','uat-tester','release-manager','operations-support','security-engineer','data-engineer','scrum-master','technical-writer','technical-lead','business-owner','ai-ml-engineer','compliance-officer'];
 for(const id of expected){const plan=plans.getPlan({id,tasks:[]});assert.ok(plan.length>=3&&plan.length<=4,id);for(const step of plan)assert.ok(step.title&&step.requiredCount>0,id);}
});

test('shared rotating arc covers actual execution without rotating numbers',()=>{
 const shared=fs.readFileSync(path.join(root,'media/atgv-consistency.css'),'utf8');
 for(const token of ['@keyframes atgvStageOrbit','@keyframes atgvStageCenteredOrbit','role-circle-step[data-active="true"]','ux-workflow-step.running:not(.complete):not(.skipped)','architect-stepper>span.running','developer-workflow-step.running','developer-br-stage:is(.complete,.preview-complete)','design-milestone[data-running="true"]','data-progress-state="running"','prefers-reduced-motion:reduce'])assert.ok(shared.includes(token),token);
 assert.ok(client.includes("button.dataset.active=String(step.status==='running'||step.status==='in-progress')"));
 assert.ok(client.includes("step.classList.toggle('running',running)"));
 assert.ok(client.includes('installAtgvStageOrbits()'));
 assert.match(shared,/--atgv-step-diameter:46px;--atgv-step-border:2px;--atgv-step-ring:58px/);
 assert.match(shared,/--atgv-step-duration:\.9s;--atgv-step-number:17px/);
 assert.match(shared,/--atgv-step-diameter:34px;--atgv-step-ring:46px/);
 assert.match(shared,/--atgv-tdd-circle:var\(--atgv-step-diameter\)/);
 assert.match(shared,/--atgv-step-duration:0s/);
 assert.doesNotMatch(shared,/ux-workflow-step:is\(\.running,\.current,\.review\)/);
});

test('BR section progress uses all remaining space rather than native intrinsic width',()=>{
 const shared=fs.readFileSync(path.join(root,'media/atgv-consistency.css'),'utf8');
 assert.match(shared,/grid-template-columns:minmax\(0,clamp\(180px,26%,300px\)\) minmax\(0,1fr\) 42px 116px!important/);
 assert.match(shared,/summary>progress\.atgv-independent-section-progress\{[^}]*justify-self:stretch!important;[^}]*width:100%!important;inline-size:100%!important;max-width:none!important/);
 assert.doesNotMatch(shared,/\.atgv-independent-section-progress\{[^}]*width:160px/);
});

test('BR workflow keeps an inset, single-line status and requirement traceability',()=>{
 const shared=fs.readFileSync(path.join(root,'media/atgv-consistency.css'),'utf8');
 assert.match(shared,/#discoveryView #atgvIndependentBR\{[^}]*padding:16px!important/);
 assert.match(shared,/summary>\.ba-auto-badge\{[^}]*white-space:nowrap!important;[^}]*min-width:116px/);
 for(const token of ['data-br-spec-match="mapped"','data-br-spec-match="support"','atgv-br-spec-marker','atgv-br-spec-note'])assert.ok(shared.includes(token),token);
 for(const token of ['FR-01–05','FR-10.1–10.5','FR-12–13','FR-06–09, FR-13','Requirement text (excerpts)','not an acceptance-test result','showBRSpec(key,detail,title,bodies[key])','showBRSpec(specKey,d,name,body,true)'])assert.ok(client.includes(token),token);
});

test('requirement text and FR reference numbers are hidden by default and share a header toggle',()=>{
 const shared=fs.readFileSync(path.join(root,'media/atgv-consistency.css'),'utf8');
 const html=fs.readFileSync(path.join(root,'src/lib/webview/dashboard-html.js'),'utf8');
 assert.match(html,/id="baRequirementVisibilityToggle"[^>]*class="secondary ba-heading-icon"[^>]*aria-pressed="false"[^>]*hidden><svg class="ba-requirement-eye"/);
 assert.match(html,/<svg class="ba-requirement-eye-off"/);
 assert.match(client,/toggle.setAttribute\('aria-label',toggle.title\)/);
 assert.match(shared,/\[aria-pressed="false"\] \.ba-requirement-eye-off/);
 assert.match(shared,/\[aria-pressed="true"\] \.ba-requirement-eye/);
 assert.doesNotMatch(client,/toggle\.textContent=atgvBRSpecVisible/);
 assert.match(client,/let atgvBRSpecVisible=false/);
 assert.match(client,/if\(!sameSession\)atgvBRSpecVisible=false/);
 assert.match(client,/atgvBRSpecVisible=!atgvBRSpecVisible;syncBRSpecToggle\(true\)/);
 assert.match(client,/root\.dataset\.brSpecVisible=String\(atgvBRSpecVisible\)/);
 assert.match(shared,/#atgvIndependentBR:not\(\[data-br-spec-visible="true"\]\) :is\(\.atgv-br-spec-marker,\.atgv-br-spec-note\)\{display:none!important\}/);
 assert.doesNotMatch(client,/Latest requirement text \(excerpts\)/);
});
