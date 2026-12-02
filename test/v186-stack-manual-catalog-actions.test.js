'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const source=require('node:fs').readFileSync(path.join(__dirname,'../test/generated/extension-source.txt'),'utf8');
const ui=require('node:fs').readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
const route=(start,end)=>source.slice(source.indexOf(`case '${start}'`),source.indexOf(`case '${end}'`,source.indexOf(`case '${start}'`)+1));

test('catalog update controls remain after the Access & Testing Manual is removed',()=>{
 assert.doesNotMatch(source,/Access &amp; Testing Manual|architectGuideItems|architectGuideRefresh/);
 assert.match(source,/<button type="button" id="pullLibraryFiles" class="secondary">Pull Library Updates<\/button>/);
 assert.match(ui,/\$\('pullLibraryFiles'\)\.addEventListener\('click',\(\)=>\{[^}]+\}\);\s*send\('catalogPull'\);/);
 assert.match(source,/<button type="button" id="libraryUpdatePull">Pull Library<\/button>/);
 assert.match(ui,/\$\('libraryUpdatePull'\)\.addEventListener\('click',startLibraryUpdatePull\)/);
 assert.match(ui,/send\('libraryUpdateDecision',\{requestId,action:'Pull Library'\}\)/);
 assert.match(route('libraryUpdateDecision','libraryUpdateRetry'),/msg\.action==='Pull Library'[\s\S]*if\(!entry\)\{[\s\S]*?break;[\s\S]*await handleDashboardMessage\(\{command:'catalogPull'\}\)/);
 assert.match(route('architectCheckStackUpdates','architectPullStackUpdates'),/await catalogCheck\(\{interactive:true\}\)/);
 assert.match(route('architectPullStackUpdates','architectUseConfiguredRepo'),/confirmation!=='Pull & Update'[\s\S]*?break;[\s\S]*await sdlcCatalog\.syncGitWorkspace/);
 assert.match(source,/case 'catalogPull':[\s\S]*?await sdlcCatalog\.syncGitWorkspace\([^\n]*expectedSha:remote\.sha[^\n]*\);\s*const active=await sdlcCatalog\.activeRoot\(workspace\);\s*if\(active\.version!==remote\.version\|\|active\.sha!==remote\.sha\|\|!await verifiedActiveLibrary\(workspace,active\)\)/);
});
