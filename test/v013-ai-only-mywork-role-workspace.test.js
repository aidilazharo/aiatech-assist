'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const read=file=>fs.readFileSync(path.join(root,file),'utf8');
const html=read('src/lib/webview/dashboard-html.js');
const script=read('media/start.js');
const css=read('media/atgv-mywork-ai.css');
const actions=read('media/atgv-mywork-ai.js');
const routes=require('../media/workspace-breadcrumbs');
const roles=[...require('../src/sdlc-work').ROLES,...require('../src/sdlc-catalog').OPTIONAL_ROLES];

test('My Work has isolated chat and suggestions with shared top-header AI animation',()=>{
 const start=html.indexOf('<main id="myWorkView"');
 const end=html.indexOf('</main>',start);
 const work=html.indexOf('<main id="workView"',end);
 assert.ok(start>0&&end>start&&work>end);
 const ai=html.slice(start,end),workspace=html.slice(work,html.indexOf('</main>',work));
 assert.match(ai,/id="atgvMyWorkAi"/);
 const header=html.slice(html.indexOf('<header class="app-header"'),html.indexOf('</header>')+9);
 assert.match(header,/id="atgvMyWorkAiOrb"/);
 assert.doesNotMatch(ai,/id="atgvMyWorkAiOrb"/);
 assert.equal(html.match(/id="atgvMyWorkAiOrb"/g)?.length,1);
 assert.match(ai,/id="atgvMyWorkAiChatForm"/);
 assert.match(ai,/id="atgvMyWorkAiInput"/);
 assert.match(ai,/id="atgvMyWorkAiConversation"/);
 assert.doesNotMatch(ai,/id="(?:baMyWorkDashboard|discoveryView|pmDailyCockpit|developerTaskDashboard|architectBootstrap|uxDesignWorkspace|roleJiraWork|roleStepFlow)"/);
 assert.doesNotMatch(workspace,/id="atgvMyWorkAi"/);
 assert.match(workspace,/id="baMyWorkDashboard"/);
 assert.match(workspace,/id="discoveryView"/);
 assert.match(workspace,/id="pmDailyCockpit"/);
 assert.match(workspace,/id="developerTaskDashboard"/);
 assert.match(workspace,/id="architectBootstrap"/);
 assert.match(workspace,/id="uxDesignWorkspace"/);
 assert.match(workspace,/id="roleJiraWork"/);
 assert.match(workspace,/id="roleStepFlow"/);
 assert.equal(html.match(/id="atgvMyWorkAiInput"/g)?.length,1);
 assert.doesNotMatch(html,/data-nav="role-workspace"/);
 assert.match(script,/atgv:mywork-open-task/);
 assert.match(script,/navigate\(target\)/);
 assert.equal(html.match(/data-nav="sdlc-roles"/g)?.length,1);
});

test('primary role selection opens its workspace; explicit My Work retains AI chat',()=>{
 assert.equal(roles.length,18);
 assert.equal(new Set(roles.map(role=>role.id)).size,18);
 assert.doesNotMatch(script,/keepingWorkspace/);
 assert.match(script,/const openWorkspace=destination==='role-workspace'\|\|\(isRole&&\['business-analyst','solution-architect','ux-designer','software-developer'\]\.includes\(selectedRole\)\);/);
 assert.match(script,/setView\(openWorkspace\?\(baWorkspace\?'baOverview':'work'\):'myWork'\)/);
 assert.match(script,/if\(view==='myWork'\)window\.ATGVMyWorkAI\?\.update/);
 assert.match(script,/if\(destination==='ba-overview'\|\|destination==='discovery'\)/);
 assert.match(script,/baBreadcrumbAtRequirements=destination==='discovery'/);
 assert.match(actions,/atgv:mywork-open-task/);
 assert.match(actions,/workspace&&!workspace\.classList\.contains\('hidden'\)/);
});

test('new pages are styled and navigable; no role workflows moved into AI page',()=>{
 assert.match(css,/#myWorkView > #atgvMyWorkAi/);
 assert.match(css,/#myWorkView\.atgv-mywork-ai-page/);
 assert.doesNotMatch(css,/#workView > #atgvMyWorkAi/);
 assert.match(html,/SDLC DELIVERY \/ ROLE WORKSPACE/);
 assert.deepEqual(routes.trail({view:'myWork'}).map(x=>x.label),['My Work']);
 assert.deepEqual(routes.trail({view:'work',roleId:'software-developer'}).map(x=>x.label),
  ['My Work','Role Workspace','Developer']);
 assert.deepEqual(routes.trail({view:'discovery',stage:'generate',brId:'BR-01'}).map(x=>x.label),
  ['My Work','Role Workspace','Business Requirement','BR-01']);
 assert.equal(routes.trail({view:'work',roleId:'software-developer'})[0].action,'my-work');
});

test('switching primary roles opens their exact workspace from every page',()=>{
 const vm=require('node:vm');
 const navigate=script.slice(script.indexOf('function navigate(destination){'),script.indexOf("\nfor(const nav of document.querySelectorAll('.sidebar [data-nav]'))nav.addEventListener"));
 const visible=roles.map(({id})=>({id}));
 const primary=new Set(['business-analyst','solution-architect','ux-designer','software-developer']);
 const context={visibleRoles:()=>visible,SDLC_WORKSPACE_VIEWS:new Set(),gateBusy:false,roleSettingsDirty:false,discoveryDirty:false,roleTimelineDirty:false,docDirty:false,designDirty:false,diagramDirty:false,workspaceOpened:true,activeId:'project',selectedRole:'business-analyst',selectedHandoffBrId:'BR-001',selectedNav:'',view:'work',usedRoleIds:new Set(),window:{ATGVBusinessRequirements:{dirty:()=>false}},document:{querySelectorAll:()=>[]},send:()=>{},renderSidebarRole:()=>{},renderRoleWork:()=>{},renderRoleTimeline:()=>{},ensurePMJiraInventory:()=>{},ensureBAJiraInventory:()=>{},requestRoleConnectionAccess:()=>{},renderRoleCredentialBanner:()=>{},renderBAUncompleted:()=>{},setView:next=>{context.view=next}};
 vm.createContext(context);vm.runInContext(navigate,context);
 for(const page of ['landing','work','baOverview','discovery','uxPreview','myWork']){
  for(const role of visible){
   context.view=page;context.selectedRole=role.id==='business-analyst'?'software-developer':'business-analyst';
   context.navigate(role.id);
   const expected=role.id==='business-analyst'?'baOverview':primary.has(role.id)?'work':'myWork';
   assert.equal(context.view,expected,page+' to '+role.id);assert.equal(context.selectedRole,role.id);assert.equal(context.selectedNav,'sdlc-roles');
  }
 }
 context.selectedRole='software-developer';context.navigate('role-workspace');assert.equal(context.view,'work');
 context.selectedRole='business-analyst';context.navigate('role-workspace');assert.equal(context.view,'baOverview');
 for(const role of primary){context.selectedRole=role;context.navigate('sdlc-roles');assert.equal(context.view,'myWork');assert.equal(context.selectedRole,role);}
 context.timelineData={};context.renderGantt=()=>{};context.selectedRole='ux-designer';
 context.navigate('overview-chat');assert.equal(context.view,'myWork');assert.equal(context.selectedNav,'overview');assert.equal(context.selectedRole,'ux-designer');
 context.navigate('overview');assert.equal(context.view,'landing');assert.equal(context.selectedNav,'overview');assert.equal(context.selectedRole,'ux-designer');
});


test('Overview sidebar opens chat first with a peer action in the existing AI button row',()=>{
 assert.match(script,/nav\.dataset\.nav==='overview'\?'overview-chat':nav\.dataset\.nav/);
 assert.match(script,/overviewAction\.hidden=!\(next==='myWork'&&selectedNav==='overview'\)/);
 assert.match(script,/\$\('atgvMyWorkOpenOverview'\)\?\.addEventListener\('click',\(\)=>\{if\(workspaceOpened&&activeId&&view==='myWork'&&selectedNav==='overview'\)navigate\('overview'\)/);
 assert.doesNotMatch(html,/id="atgvMyWorkOverviewAction"/);
 assert.match(html,/id="atgvMyWorkAiActions"[^>]*>\s*<button[^>]*id="atgvMyWorkOpenOverview"[^>]*hidden>Open Overview<\/button>/);
 assert.match(actions,/const overview=list\.querySelector\?\.\('#atgvMyWorkOpenOverview'\)/);
 assert.match(actions,/if\(overview\)list\.prepend\(overview\)/);
 assert.match(css,/#atgvMyWorkOpenOverview\[hidden\]\{display:none!important\}/);
});
