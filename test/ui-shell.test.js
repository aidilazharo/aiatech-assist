'use strict';
const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');
const vm=require('node:vm');
const {renderDashboardHtml}=require('./fixtures/render-dashboard-html');
const root=path.resolve(__dirname,'..');
const source=fs.readFileSync(path.join(root,'test/generated/extension-source.txt'),'utf8');
const css=fs.readFileSync(path.join(root,'media/start.css'),'utf8');
const script=fs.readFileSync(path.join(root,'media/start.js'),'utf8');
const html=renderDashboardHtml();
test('fixed header, scrollable navigation and independently scrollable content are included',()=>{
  for(const id of ['contentPane','navSettings','sidebarSwitchProject','headerModel','landingView','workView','documentsView','knowledgeView','settingsView','projectView'])assert.match(html,new RegExp('id="'+id+'"'));
  assert.doesNotMatch(html,/id="(?:headerVersion|gateVersion|version)"/);
  assert.match(css,/\.sidebar-scroll\{[^}]*overflow-y:auto/);
  assert.match(css,/\.content-pane\{[^}]*overflow-y:auto/);
  assert.match(css,/\.app-header\{[^}]*height:64px/);
  assert.match(css,/\.sidebar-footer\{[^}]*flex-shrink:0/);
});
test('roles are consolidated to one left navigation item and moved into the content pane',()=>{
  assert.match(html,/data-nav="sdlc-roles"/);
  assert.match(html,/id="sidebarRole"[^>]*aria-label="Active SDLC role"/);
  assert.match(html,/id="roleChecklist"[^>]*role="tabpanel"/);
  for(const id of ['business-analyst','project-manager','solution-architect','software-developer','qa-engineer','release-manager']){
    assert.ok(!html.includes('data-nav="'+id+'"'),id+' should not appear in left navigation');
  }
  const left=html.match(/<aside\b[^>]*\sid="atgvWorkspaceSidebar"[^>]*>[\s\S]*?<\/aside>/)?.[0];
  assert.ok(left,'The workspace sidebar must exist');
  assert.match(left,/^<aside\b[^>]*\sclass="sidebar"/);
  assert.deepEqual([...left.matchAll(/data-nav="([^"]+)"/g)].map(match=>match[1]),
    ['overview','sdlc-roles','flow','artifacts','library','settings']);
  assert.match(left,/data-nav="library"[^>]*\bhidden\b/);
  assert.match(html,/<main id="artifactsView"[^>]*aria-labelledby="projectArtifactsTitle"/);
  assert.doesNotMatch(left,/data-nav="(projects|discovery|tech|role-workspace|documents|planning|knowledge|operations)"/);
  assert.match(html,/id="sdlcWorkspaceShell"/);
  assert.match(html,/id="sdlcWorkspaceTabs"/);
  assert.doesNotMatch(html,/id="roleSwitcher"|id="activate"|id="scaffold"/);
  assert.doesNotMatch(html,/id="workDiscovery"/);
  assert.match(script,/textContent='Open Business Requirement'/);
  const ids=new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]));
  // The independent BR header mounts both resume and transfer controls.
  assert.match(html,/<button id="baNewRequirement"/);
  const headerStart=script.indexOf('let atgvIndependentBRHeaderOriginal');
  const headerEnd=script.indexOf('function atgvIndependentBRHeaderAction(',headerStart);
  assert.ok(headerStart>=0&&headerEnd>headerStart,'Missing independent BR header renderer');
  const mounted=new Map();
  const newRequirement={
    getAttribute(){return null;},
    setAttribute(){},
    after(control){mounted.set(control.id,control);}
  };
  const iconStart=script.indexOf('function sourceActionIcon(');
  const iconEnd=script.indexOf('function renderSourceDocuments(',iconStart);
  assert.ok(iconStart>=0&&iconEnd>iconStart,'Missing source action icon renderer');
  const element=tagName=>({tagName,dataset:{},children:[],setAttribute(){},addEventListener(){},
    append(...children){this.children.push(...children);},replaceChildren(...children){this.children=children;}});
  const renderHeader=vm.runInNewContext(script.slice(iconStart,iconEnd)+script.slice(headerStart,headerEnd)+'\natgvIndependentBRHeader',{
    $:id=>id==='baNewRequirement'?newRequirement:mounted.get(id),
    atgvIndependentBRDispatch:true,atgvIndependentBRStopping:false,
    document:{createElement:element,createElementNS(_namespace,tagName){return element(tagName);}}
  });
  const workflow={mine:true,publicationComplete:true,writable:true};
  const transferAction=[{action:'transfer'}];
  renderHeader(workflow,transferAction);
  const transfer=mounted.get('baIndependentTransferOwnership');
  assert.equal(transfer?.tagName,'button','The independent BR header must mount its transfer button');
  assert.equal(transfer.hidden,false);
  assert.equal(transfer.disabled,false);
  renderHeader({...workflow,mine:false},transferAction);
  assert.equal(transfer.hidden,true);
  assert.equal(transfer.disabled,true);
  const resume=mounted.get('baIndependentHeaderResume');
  assert.equal(resume?.tagName,'button','The independent BR header must mount its resume button');
  assert.equal(resume.children[0]?.tagName,'svg');
  assert.equal(resume.hidden,true);
  renderHeader(workflow,[...transferAction,{action:'resume-preparation'}]);
  assert.equal(resume.hidden,false);
  assert.equal(resume.disabled,false);
  renderHeader({...workflow,mine:false},[{action:'resume-preparation'}]);
  assert.equal(resume.hidden,true);
  assert.equal(resume.disabled,true);
  ids.add(resume.id);ids.add(transfer.id);
  // Requirement review creates its inputs only when the corresponding
  // modal step is rendered. Exercise the actual renderer rather than
  // treating dynamic IDs as removed or requiring them in static HTML.
  const stepStart=script.indexOf('function renderRequirementStep(');
  const stepEnd=script.indexOf('function hostDialogNext(',stepStart);
  assert.ok(stepStart>=0&&stepEnd>stepStart,'Missing requirement step renderer');
  const fields=element('div'),actions=element('div'),confirm=element('button');
  const stepControls={hostRequirementStepFields:fields,hostRequirementStepActions:actions,hostDialogConfirm:confirm};
  const renderStep=vm.runInNewContext(script.slice(stepStart,stepEnd)+'\nrenderRequirementStep',{
    $:id=>stepControls[id],document:{createElement:element}
  });
  renderStep({requirementStep:{kind:'draft',draft:'Reviewed requirements'}});
  const draft=fields.children.find(c=>c.id==='hostRequirementDraft');
  assert.equal(draft?.tagName,'textarea');
  assert.equal(draft.value,'Reviewed requirements');
  renderStep({requirementStep:{kind:'destination'}});
  const destination=fields.children.find(c=>c.id==='hostRequirementDestination');
  assert.equal(destination?.tagName,'input');
  assert.equal(fields.children.includes(draft),false,'Previous modal inputs must be cleared');
  assert.equal(destination.maxLength,2048);
  ids.add(draft.id);ids.add(destination.id);
  for(const found of script.matchAll(/\$\('([^']+)'\)/g)){const removed=new Set(['devSecondaryWorkspace','developerWorkbench','workGithub','devAssignedJiraStatus','devAssignedJiraList','devJiraKey','devRepoStatus','devTarget','devJiraInfo','devTransitionSelect','opsBranch','devExecutionStatus','processActivityRows','roleProcessRows']);assert.ok(ids.has(found[1])||removed.has(found[1]),'Missing webview element '+found[1]);}
  assert.deepEqual(require('../package.json').contributes.commands.map(c=>c.title),['ATGV: Start','ATGV: Workspace','ATGV: AI','ATGV: Refresh Shared Project Artifacts','ATGV: Restart','ATGV: Reset','ATGV: Report an Issue']);
});

test('ATGV Start is a search gate; full SDLC shell is only visible after verified open',()=>{
  for(const id of ['gateView','gateFinder','gateProjectsHeading','gateLocal','gateOpeningError','gateRecovery'])
    assert.match(html,new RegExp('id="'+id+'"'));
  assert.match(html,/<body class="gate-mode">/);
  assert.doesNotMatch(html,/id="gateSettings"/);
  assert.match(css,/body\.gate-mode \.app-header,body\.gate-mode \.sidebar\{display:none\}/);
  assert.doesNotMatch(html,/id="(?:gateSelection|gatePrimary|gateChange)"/);
  assert.match(script,/function launchFromGate\(/);
  assert.match(script,/send\('openingAuto',selection\)/);
  assert.match(html,/id="gateRecent"/);
  assert.match(html,/id="gateOffline"/);
  assert.match(html,/class="gate-identity gate-lead-identity"/);
  assert.doesNotMatch(html,/1\. Select project|2\. Test connections|3\. Initialize|4\. Open/);
  assert.match(source,/case 'openingAuto'/);
  assert.match(source,/case 'openingOffline'/);
  assert.match(source,/async function launchProject\(/);
  assert.match(source,/async function launchLocalOffline\(/);
  assert.match(script,/navigate\('sdlc-roles'\)/);
  assert.match(css,/\.gate-progress\{/);
});

test('Start lists projects without a search input; Settings searches Confluence on request',()=>{
  assert.doesNotMatch(html,/id="(?:gateSearch|gateQuery)"/);
  assert.match(html,/id="settingsSpaceQuery"/);
  assert.match(html,/id="settingsSpaceSearch"/);
  assert.doesNotMatch(html,/id="reloadSpaces"/);
  assert.doesNotMatch(source,/await discoverSpaces\(''\)/);
  assert.doesNotMatch(script,/send\('discover',\{[^}]*origin:'gate'/);
  assert.match(html,/id="gateProjectsHeading"[^>]*>Projects</);
  assert.match(script,/send\('discover',\{query,origin:'settings',requestId\}\)/);
  assert.match(source,/if\(term\.length<2\|\|term\.length>120\)/);
});

test('0.00.19 limits space results and discards stale query responses',()=>{
  assert.match(script,/spaces=\(m\.spaces\|\|\[\]\)\.slice\(0,10\)/);
  assert.doesNotMatch(script,/m\.requestId!==gateSearchId/);
  assert.match(script,/m\.requestId!==settingsSearchId/);
  assert.match(html,/id="gateSearchMessage"/);
  assert.match(source,/discoverConfluenceSpaces\(conf,token,term,10,\{onDiagnostic:/);
});

test('0.00.18 places Jira, GitHub, Confluence and role functions at one contextual destination',()=>{
  const view=(id,next)=>html.split(`<main id="${id}"`)[1]?.split(`<main id="${next}"`)[0]||'';
  assert.doesNotMatch(view('workView','documentsView'),/id="workDiscovery"/);
  assert.match(script,/className='discovery-entry-card'/);
  assert.doesNotMatch(view('workView','documentsView'),/id="opsBranchCreate"/);
  assert.match(view('documentsView','documentEditorView'),/id="opsConfluenceSync"/);
  assert.match(html,/id="discoveryView"[\s\S]*?id="opsJiraCreate"/);
  assert.match(view('operationsView','knowledgeView'),/id="opsClaim"/);
  for(const id of ['opsConfluenceSync','opsJiraCreate','sidebarRole','settingsSpaceSearch'])
    assert.equal((html.match(new RegExp(`id="${id}"`,'g'))||[]).length,1,`${id} must have one destination`);
  assert.match(html,/id="sidebarSwitchProject"/);
  assert.doesNotMatch(html,/id="headerSwitchProject"/);
  assert.doesNotMatch(html,/id="roleCards"|id="roleSwitcher"|id="activate"|id="scaffold"|id="reloadSpaces"/);
});
