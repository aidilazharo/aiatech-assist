'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');

test('only one visible main Business Requirements progress meter while processing',()=>{
 const host=read('test/generated/extension-source.txt'),css=read('media/start.css'),ui=read('media/start.js');
 assert.equal((host.match(/id="baRunning"/g)||[]).length,1);
 assert.equal((host.match(/id="baRunningText"/g)||[]).length,1);
 assert.doesNotMatch(host,/id="reviewHeadingProgress"|id="reviewHeadingProgressFill"/);
 assert.doesNotMatch(ui,/reviewHeadingProgress|reviewHeadingProgressFill/);
 assert.match(css,/#discoveryView:has\(#baRunning:not\(\.hidden\)\) #brGenerationProgress \.ba-stage-track/);
 assert.match(host,/id="jiraStageProgress"[^>]+role="progressbar"/); // Dedicated confirmed Jira progress in Step 10
 assert.match(host,/id="baReviewStageMessage"/);
});

test('Change Source Documents is absent; source stages and header Restart remain',()=>{
 const host=read('test/generated/extension-source.txt'),ui=read('media/start.js');
 assert.doesNotMatch(host,/id="sourceChangeActions"|id="baRestartSources"|Change Source Documents/);
 assert.doesNotMatch(ui,/baRestartSources|sourceChangeActions|showSourceChange/);
 assert.match(host,/id="baNewRequirement"/);
 assert.match(ui,/createBusinessRequirements/);
 assert.match(ui,/const showSources=displayed==='upload'/);
 assert.match(ui,/\$\('discoveryImport'\)\.disabled=sourceLocked/);
});

test('BA live progress remains visible and distinguishes section progress from navigation',()=>{
 const ui=read('media/start.js'),css=read('media/start.css'),host=read('src/lib/runtime/extension-runtime.js');
 assert.doesNotMatch(ui,/if\(task==='jiraSync'\|\|task==='generate'\)\$\('baRunning'\)\.classList\.add\('hidden'\)/);
 assert.match(ui,/setDiscoveryImportBusy\(true,m\.message\|\|'Processing…',m\.percent\)/);
 assert.match(ui,/classList\.toggle\('ba-processing',!!baBusyTask&&step\.key===runningStep\)/);
 assert.match(css,/\.workflow-step\.ba-processing \.milestone-circle::after/);
 assert.match(host,/percent:Math\.round\(\(part\+1\)\/sections\.length\*100\)/);
});
