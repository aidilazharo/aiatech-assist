'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.join(__dirname,'..'),read=name=>fs.readFileSync(path.join(root,name),'utf8');
const tokens=JSON.parse(read('design-system/atgv-ui-theme.json'));
const theme=read('media/atgv-ui-theme.css'),shared=read('media/atgv-consistency.css'),css=read('media/start.css');
test('shared compact control tokens have one canonical owner',()=>{
 assert.equal(tokens.spacing.controlHeightPx,32);
 assert.equal(tokens.spacing.cardRadiusPx,6);
 assert.equal(tokens.spacing.controlRadiusPx,4);
 assert.match(theme,/--atgv-ui-control-height: 32px/);
 assert.match(theme,/--atgv-ui-control-radius: 4px/);
 assert.equal((shared.match(/--atgv-consistency-control-height:/g)||[]).length,1);
 assert.match(shared,/--atgv-consistency-control-height:var\(--atgv-ui-control-height\)/);
});
test('overview linear progress does not inherit circular sizing or animation',()=>{
 assert.match(theme,/overview-phase-ring:not\(\.overview-phase-linear\)::before/);
 assert.match(theme,/overview-phase\[data-state="in-progress"\] \.overview-phase-ring:not\(\.overview-phase-linear\)::after/);
 assert.doesNotMatch(theme,/#landingView \.overview-phase-ring(?!:not\(\.overview-phase-linear\))(?=[, :{])/g);
 assert.match(theme,/overview-phase-grid\{[^}]*repeat\(auto-fit,minmax\(min\(100%,130px\),1fr\)\)/);
 assert.match(shared,/overview-phase-ring\.overview-phase-linear::before\{[^}]*inset:auto 0 0;height:4px/);
});
test('designer preview uses theme-adaptive chrome and width-safe gallery',()=>{
 assert.match(css,/\.ux-preview-hero\{padding:12px 16px;border:1px solid var\(--atgv-ui-line\)/);
 assert.match(css,/\.ux-design-preview\{display:grid;grid-template-columns:repeat\(auto-fit,minmax\(min\(100%,320px\),1fr\)\)/);
 assert.match(css,/\.ux-preview-context\{[^}]*background:var\(--atgv-ui-surface\)/);
 assert.match(css,/\.ux-preview-footer \.br-danger\{[^}]*color:var\(--atgv-ui-error\)/);
 assert.match(css,/\.ux-flow-viewport\{height:clamp\(240px,52vh,460px\)/);
 assert.match(css,/\.ux-visual-image\{[^}]*background:#e8eef7/);
});

test('UI/UX and Developer use one workspace shell, progress panel and BR control contract',()=>{
 const html=read('src/lib/webview/dashboard-html.js');
 const developer=html.slice(html.indexOf('<section id="developerTaskDashboard"'),html.indexOf('<div id="developerManualTickets"'));
 const ux=html.slice(html.indexOf('<section id="uxDesignWorkspace"'),html.indexOf('<section id="roleJiraWork"'));
 for(const role of [developer,ux]){
  for(const cls of ['atgv-role-workspace','atgv-role-workspace-heading','atgv-role-progress-panel','atgv-role-progress-heading','atgv-role-stepper','atgv-role-controls','atgv-role-br-field'])assert.ok(role.includes(cls),cls);
 }
 assert.match(developer,/<label for="developerBrSelect">Business Requirement<\/label>/);
 assert.equal((developer.match(/id="developerRoleJiraRefresh"/g)||[]).length,1);
 assert.ok(developer.indexOf('id="developerBrSelect"')<developer.indexOf('id="developerRoleJiraRefresh"'));
 assert.ok(developer.indexOf('id="developerRoleJiraRefresh"')<developer.indexOf('class="developer-br-actions"'));
 assert.equal((developer.match(/data-number="[1-9]"/g)||[]).length,9);
 assert.match(ux,/aria-label="UI\/UX design process: six steps"/);
 assert.match(shared,/\.atgv-role-progress-panel,\s*#workView \.atgv-role-workspace \.atgv-role-controls\{/);
 assert.match(shared,/\.atgv-role-stepper\.developer-br-steps\{grid-template-columns:repeat\(9,minmax\(0,1fr\)\)/);
 assert.match(shared,/\.atgv-role-stepper\.ux-design-workflow\{grid-template-columns:repeat\(6,minmax\(0,1fr\)\)/);
 assert.match(shared,/#workView \.atgv-task-picker-line>\.atgv-br-picker-progress\{display:none!important\}/);
 assert.match(shared,/\.atgv-role-controls[^\n]*\{\s*box-sizing:border-box;min-width:0;width:100%;height:var\(--atgv-ui-control-height\)/);
 assert.match(shared,/@keyframes atgvBrSpinner/);
});

test('shared workflow and BR picker chrome has a single CSS owner',()=>{
 for(const marker of ['@keyframes atgvBrSpinner','/* Shared My Work workspace shell','/* Compact in-field spinner replaces']){
  assert.equal(shared.split(marker).length-1,1,marker);
  assert.ok(!css.includes(marker),marker+' must not be duplicated in start.css');
 }
 assert.equal((shared.match(/#workView \.atgv-task-picker-line>\.atgv-br-picker-progress\{display:none!important\}/g)||[]).length,1);
 assert.doesNotMatch(css,/\.atgv-br-picker-progress\s*\{/);
 for(const token of ['--atgv-ui-card-radius','--atgv-ui-control-radius','--atgv-ui-control-height','--atgv-ui-title','--atgv-step-diameter']){
  assert.ok(shared.includes('var('+token+')'),token);
 }
});

test('ATGV webview text uses Verdana from the canonical font token',()=>{
 assert.equal(tokens.theme.fontFamily,'Verdana');
 assert.match(theme,/--atgv-ui-font: Verdana;/);
 assert.match(shared,/:root, body, body :where\(\*\):not\(:where\(\.codicon[^\n]+\)\)\s*\{\s*font-family:var\(--atgv-ui-font\)!important;/);
});

test('Architect Workspace reuses the shared shell and contains all seven independently collapsible SA sections',()=>{
 const html=read('src/lib/webview/dashboard-html.js');
 const start=html.indexOf('<div id="architectBootstrap"'),end=html.indexOf('<section id="developerTaskDashboard"',start);
 assert.ok(start>=0&&end>start);
 const architect=html.slice(start,end);
 assert.match(architect,/<div id="architectBootstrap" class="atgv-role-workspace hidden" role="region" aria-labelledby="architectWorkspaceHeading">/);
 assert.match(architect,/<div class="section-title atgv-role-workspace-heading"><h2 id="architectWorkspaceHeading">Architect Workspace<\/h2><\/div>/);
 assert.equal((architect.match(/<details class="architect-/g)||[]).length,6);
 assert.match(architect,/<section class="architect-simple-flow" aria-labelledby="architectTechnologyStackHeading">/);
 assert.match(architect,/<h2 id="architectTechnologyStackHeading">Technology Stack<\/h2>/);
 assert.doesNotMatch(architect,/<details class="architect-simple-flow/);
 assert.doesNotMatch(architect,/<details\b[^>]*\sopen(?:\s|=|>)/);
 const titles=['Technology Stack','System Architecture','Database Architecture','API &amp; Integration','Security Architecture','Deployment Architecture','Technical Readiness'];
 let previous=architect.indexOf('Architect Workspace');
 for(const title of titles){const position=architect.indexOf('>'+title+'<');assert.ok(position>previous,title);previous=position;}
 assert.equal((shared.match(/#workView :is\(#developerTaskDashboard,#uxDesignWorkspace,#architectBootstrap\)\.atgv-role-workspace\{/g)||[]).length,1);
 assert.match(shared,/#workView #architectBootstrap>\.architect-simple-flow\{margin:0 0 10px\}/);
});


test('primary role workspace wrappers are visually transparent without removing inner panels',()=>{
 const rule=shared.match(/#workView :is\(#developerTaskDashboard,#uxDesignWorkspace,#architectBootstrap\)\.atgv-role-workspace\{([^}]+)\}/)?.[1]||'';
 for(const property of ['margin:0','padding:0','border:0','border-radius:0','background:transparent','box-shadow:none'])assert.ok(rule.includes(property+'!important'),property);
 assert.match(shared,/\.atgv-role-progress-panel,\s*#workView \.atgv-role-workspace \.atgv-role-controls\{[^}]*border:1px solid/);
 assert.match(shared,/#architectBootstrap \.architect-evidence-section\{border:1px solid/);
});


test('primary role page titles use a shared top row with the sidebar WORKSPACE label',()=>{
 assert.match(shared,/--atgv-workspace-title-inset:23px/);
 assert.match(shared,/--atgv-workspace-title-line:28px/);
 assert.match(shared,/#atgvWorkspaceSidebar \.sidebar-scroll\s*\{\s*padding-top:var\(--atgv-workspace-title-inset\)!important/);
 assert.match(shared,/#contentPane:has\(> #workView:not\(\.hidden\):is\(\.ba-project-overview,\.role-solution-architect,\.role-ux-designer,\.role-software-developer\)\)\s*\{\s*padding-top:var\(--atgv-workspace-title-inset\)!important/);
 assert.match(shared,/> :is\(\.page-kicker,\.work-head,\.role-overview\)\s*\{\s*display:none!important/);
 assert.match(shared,/#workView\.ba-project-overview #baDocumentGroupsTitle\s*\{[^}]*line-height:var\(--atgv-workspace-title-line\)!important/);
 const script=read('media/start.js'),html=read('src/lib/webview/dashboard-html.js');
 assert.match(html,/<div class="nav-label">WORKSPACE<\/div>/);
 assert.match(script,/if\(destination==='overview'\)\{setView\('landing'\)/);
 assert.match(script,/setView\(openWorkspace\?\(baWorkspace\?'baOverview':'work'\):'myWork'\)/);
 assert.doesNotMatch(script,/overview-chat/);
});


test('Overview has a visible accessible page title aligned with the workspace navigation',()=>{
 const html=read('src/lib/webview/dashboard-html.js');
 const page=html.slice(html.indexOf('<main id="landingView"'),html.indexOf('<main id="settingsView"'));
 assert.match(page,/<main id="landingView"[^>]*aria-labelledby="overviewPageTitle"/);
 assert.equal((html.match(/id="overviewPageTitle"/g)||[]).length,1);
 assert.match(page,/<h1 id="overviewPageTitle">Overview<\/h1><p id="overviewHealthDetail"/);
 assert.match(shared,/#contentPane:has\(> #landingView:not\(\.hidden\)\)\s*\{\s*padding-top:var\(--atgv-workspace-title-inset\)!important/);
 assert.match(shared,/#landingView #overviewPageTitle\s*\{[^}]*line-height:var\(--atgv-workspace-title-line\)!important/);
});


test('remaining workspace pages share the title row while chat keeps its own scrolling surface',()=>{
 const html=read('src/lib/webview/dashboard-html.js'),chat=read('media/atgv-mywork-ai.css');
 for(const id of ['artifactsView','libraryView','documentsView','planningView','knowledgeView','operationsView','flowView','settingsView','issueLogsView','documentEditorView','uxPreviewView'])assert.ok(shared.includes('#'+id),id);
 for(const id of ['projectArtifactsTitle','libraryPageTitle','settingsPageTitle','issueLogsTitle','docEditorTitle','uxPreviewHeading','myWorkPageTitle'])assert.equal((html.match(new RegExp('id="'+id+'"','g'))||[]).length,1,id);
 assert.match(html,/<main id="settingsView"[^>]*><h1 id="settingsPageTitle">Settings<\/h1>/);
 assert.match(html,/<main id="issueLogsView"[^>]*>\s*<h1 id="issueLogsTitle">Reported Issue Logs<\/h1>/);
 assert.match(html,/<main id="uxPreviewView"[^>]*>\s*<div class="ux-preview-title-row"><h1 id="uxPreviewHeading">/);
 assert.match(html,/<div class="doc-editor-heading"><div><h1 id="docEditorTitle">/);
 assert.match(html,/<h1 id="myWorkPageTitle">My Work<\/h1>/);
 assert.match(chat,/#atgvMyWorkAi #myWorkPageTitle\s*\{[^}]*line-height:var\(--atgv-workspace-title-line,28px\)!important/);
 assert.match(shared,/#workView:not\(\.hidden\):has\(> #discoveryView:not\(\.hidden\)\)/);
 assert.match(shared,/#workView #discoveryView \.ba-single-heading\s*\{[^}]*line-height:var\(--atgv-workspace-title-line\)!important/);
 assert.doesNotMatch(shared,/#contentPane:has\(> :is\([^)]*(?:#gateView|#projectOpeningView)/);
});

test('dense circular workflows distribute tracks without horizontal scrolling',()=>{
 const dense=shared.slice(shared.indexOf('/* Fit the actual content pane'),shared.indexOf('/* Shared tracks are replaced'));
 assert.match(dense,/minmax\(0,1fr\)/);
 assert.match(dense,/overflow:visible!important/);
 assert.match(dense,/container-type:inline-size/);
 assert.doesNotMatch(dense,/overflow-x:auto/);
 assert.match(shared,/100cqi \/ var\(--atgv-dense-count\)/);
});
