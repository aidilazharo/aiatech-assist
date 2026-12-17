'use strict';
// Report only source-owned screen identifiers and repository-relative source
// references. Never inspect project files, DOM text, URLs or user input.
const shared=['media/start.js','src/lib/webview/dashboard-html.js','media/start.css','src/lib/runtime/extension-runtime.js'];
const br=['src/ba-independent-cycle-workspace.js','src/ba-independent-cycle-store.js'];
const grill=[...br,'src/ba-independent-grill.js','src/ba-grilling-rubric.js','src/ba-grilling-decisions.js','src/ba-grilling-structure.js'];
const screens={
 overview:['Overview','src/overview-connections.js','media/overview-sdlc-phases.js'],
 landing:['Overview','src/overview-connections.js','media/overview-sdlc-phases.js'],
 start:['Start / prerequisites','src/lib/startup-setup.js','src/lib/startup-readiness.js','src/opening-flow.js'],
 gate:['Start / prerequisites','src/lib/startup-setup.js','src/lib/startup-readiness.js','src/opening-flow.js'],
 projectOpening:['Opening project','src/opening-flow.js','src/project-connection-validation.js'],
 settings:['Extension settings','src/workspace-connection-settings.js'],
 project:['Project settings','src/workspace-connection-settings.js','src/project-connection-validation.js'],
 work:['Role workspace','src/role-step-engine.js','src/role-jira-inventory.js'],
 workspace:['Role workspace','src/role-step-engine.js','src/role-jira-inventory.js'],
 myWork:['My Work / AI chat','media/atgv-mywork-ai.js','src/my-work-role-chat.js'],
 discovery:['Business Requirements workspace',...br,'media/ba-progress.js','src/ba-discovery.js'],
 baOverview:['Business Requirements overview',...br,'media/completed-br-history.js'],
 'br-sources':['Business Requirements / Sources',...br,'src/ba-independent-intake.js','media/ba-document-viewer.js','media/ba-jira-epics.js'],
 'br-complexity':['Business Requirements / Complexity',...grill],
 'br-grill':['Business Requirements / Grill questions and decisions',...grill],
 'br-discovery':['Business Requirements / Discovery',...br,'src/ba-discovery.js','src/ba-automatic-workflow.js'],
 'br-ai-review':['Business Requirements / AI review',...br,'src/discovery-review.js','src/ba-automatic-workflow.js'],
 'br-readiness':['Business Requirements / Readiness',...grill],
 'br-draft':['Business Requirements / Generated requirements',...br,'src/ba-automatic-workflow.js','src/br-workflow.js'],
 'br-jira-items':['Business Requirements / Jira work items',...br,'src/ba-independent-jira-preview.js','src/ba-independent-jira-preflight.js'],
 'br-completed':['Business Requirements / Completed requirements',...br,'media/completed-br-history.js'],
 'br-publication':['Business Requirements / Jira publication',...br,'src/ba-independent-publisher.js','src/ba-independent-jira-preflight.js','src/ba-independent-publication-intent.js'],
 architect:['Solution Architect workspace','src/architect-custom-workflow.js','src/architect-simple-workflow.js','src/architect-server.js'],
 design:['UI/UX Design workspace','src/ux-design-pipeline.js','src/ux-ticket-designs.js','media/ux-recovery.js'],
 uxPreview:['UI/UX design preview','src/ux-native-preview.js','src/project-ux-prototype.js','media/ux-recovery.js'],
 developer:['Developer workspace','src/developer-br-pipeline.js','src/developer-document-queue.js','media/developer-recovery.js'],
 operations:['Operation / Ownership workspace','src/ownership.js','src/offline-atlassian-ownership.js','media/ownership-filters.js','media/ownership-presentation.js'],
 testing:['Testing workspace','src/developer-test-runner.js','src/role-step-engine.js'],
 catalog:['Technology catalog','src/startup-catalog-inventory.js'],
 library:['Library Studio','media/library-studio.js','src/sdlc-library-studio.js'],
 artifacts:['Project artifacts','src/project-artifact-browser.js','src/project-artifact-content.js'],
 documents:['Documents','src/unified-document-repository.js','src/document-editor.js'],
 documentEditor:['Document editor','src/document-editor.js'],
 knowledge:['Knowledge workspace','src/knowledge-workspace.js'],
 planning:['Planning','src/planning.js','src/design-artifacts.js'],
 flow:['SDLC workflow','src/workflow-engine.js','media/overview-sdlc-phases.js'],
 issueLogs:['GitHub issue logs','src/github-user-issue-logs.js','src/github-user-issue-reporter.js'],
 other:['Unknown ATGV screen']
};
const SCREENS=new Set(Object.keys(screens));
function context(screen){
 const id=typeof screen==='string'&&SCREENS.has(screen)?screen:'other';
 const [label,...files]=screens[id];
 return {screen:id,label,files:[...new Set([...shared,...files])]};
}
module.exports={SCREENS,context};
