'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..');
const read=name=>fs.readFileSync(path.join(root,name),'utf8');
const page=read('src/lib/webview/dashboard-html.js');
const ui=read('media/start.js');
const styles=read('media/start.css');
const host=read('src/lib/runtime/extension-runtime.js');
const extension=require('../src/lib/updates/github-release-updater');
const library=require('../src/lib/updates/library-release-updater');

test('release discovery queries four fixed repositories',()=>{
 assert.deepEqual(extension.RELEASE_REPOSITORIES,['aidilazharo/aiatech-assist','aiamalaysia/my-fow-technology-app-techassists-dev-sdlc']);
 assert.deepEqual(library.RELEASE_REPOSITORIES,['aidilazharo/tech-stacks-skills','aiamalaysia/my-fow-technology-app-techassists-enterprise-skills']);
 assert.ok(extension.RELEASE_REPOSITORIES.includes('aidilazharo/aiatech-assist'));
 assert.ok(library.RELEASE_REPOSITORIES.includes('aidilazharo/tech-stacks-skills'));
 assert.equal(extension.PINNED_RELEASE_URL,'https://github.com/aiamalaysia/my-fow-technology-app-techassists-dev-sdlc/releases/latest');
 assert.equal(library.LATEST_URL,'https://github.com/aiamalaysia/my-fow-technology-app-techassists-enterprise-skills/releases/latest');
});
test('startup runs prerequisites when setup needs them and hides optional Copilot SDK',()=>{
 assert.match(host,/type:'startupSavedFields'/);
 assert.match(ui,/message\.type==='startupSavedFields'/);
 assert.match(ui,/startupPrereqRequested=true;/);
 assert.match(ui,/if\(required&&startupPage===0\)requestStartupReadiness\(\)/);
 assert.match(ui,/send\('startupReadiness'\);/);
 assert.match(page,/id="startupCopilotCard"[^>]*class="[^"]*startup-copilot-card" hidden/);
 assert.match(styles,/#startupCopilotCard\{display:none!important\}/);
 assert.doesNotMatch(page,/<p>Checking permissions…<\/p>/);
});
test('project opening checks Jira and Confluence concurrently',()=>{
 assert.match(host,/\[account,space\]=await Promise\.all\(/);
 assert.match(host,/testJiraConnection\(config,token\),getConfluenceSpace\(config,token\)/);
 assert.match(styles,/#gateFinder \.gate-result button:disabled/);
 assert.match(page,/id="gateProgress"/);
});
test('AI review findings remain ordered by question number',()=>{
 assert.match(ui,/const sortedFindings=\[/);
 assert.match(ui,/BA_QUESTIONS\.findIndex/);
 assert.match(ui,/for\(const item of sortedFindings\)/);
});
test('generation preview/save and approval have separate stage content and no approval on unsaved draft',()=>{
 for(const id of ['brStageTitle','brStageDescription','brGenerateSummary'])assert.ok(page.includes('id="'+id+'"'),id);
 assert.match(ui,/documentStageCopy=\{/);
 assert.match(ui,/documentsPanel\.dataset\.step=displayed/);
 assert.match(styles,/\.br-workflow-panel\[data-step="generate"\] #brCards/);
 assert.match(ui,/editorMilestone==='save'/);
 assert.match(ui,/editorMilestone==='approve'/);
 assert.match(ui,/draftSavedAt\)add\('draftSaved'/);
});

test('saved-fields handshake automatically starts prerequisites before dashboard hydration, only once',()=>{
 const a=ui.indexOf("if(message.type==='startupSavedFields')"),b=ui.indexOf("if(message.type==='state'&&message.startupSetup)",a);
 assert.ok(a>=0&&b>a);
 const handler=ui.slice(a,b);
 const sent=[];
 const run=new Function('message','requestStartupReadiness',`let startupFormInitialized=true,startupSetupRequired=true,startupPage=0,workspaceOpened=false,gateBusy=false;`+handler);
 run({type:'startupSavedFields'},()=>sent.push('startupReadiness'));
 assert.deepEqual(sent,['startupReadiness']);
 const request=ui.slice(ui.indexOf('function requestStartupReadiness(){'),ui.indexOf('function requestStartupProceed(){'));
 assert.match(request,/if\(startupPrereqRequested\)return;/);
});
