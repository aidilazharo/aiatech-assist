'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const setup=require('../src/lib/startup-setup'),routes=require('../src/lib/updates/repository-routes');
const releaseUpdater=require('../src/lib/updates/github-release-updater');
const libraryReleaseUpdater=require('../src/lib/updates/library-release-updater');
const root=path.resolve(__dirname,'..');
test('production sources stay canonical for current and existing account owners',()=>{
 for(const owner of ['aidilazharo','aiamalaysia']){
  const r=routes.forOwner(owner);
  assert.equal(r.librarySource,setup.RELEASES.library);
  assert.equal(r.extensionSource,setup.RELEASES.extension);
  assert.equal(setup.validate({...setup.DEFAULTS,githubUrl:'github.com/'+owner}).libraryRepoUrl,setup.RELEASES.library);
 }
 assert.equal(setup.FIXED_LIBRARY_REPOSITORY,setup.RELEASES.library);
 assert.equal(routes.forOwner('unknown-owner'),null);
});
test('installed runtime and package metadata contain no legacy hardcoded URL',()=>{
 for(const f of ['src/lib/startup-setup.js','src/lib/runtime/extension-runtime.js','src/lib/webview/dashboard-html.js','media/start.js','package.json']){
  const s=fs.readFileSync(path.join(root,f),'utf8');
  assert.doesNotMatch(s,/https:\/\/github\.com\/aidilazharo\//i,f);
 }
 const host=fs.readFileSync(path.join(root,'src/lib/runtime/extension-runtime.js'),'utf8');
 assert.match(host,/function startupLibraryRepository\(\)\{\s*return startupSetup\.FIXED_LIBRARY_REPOSITORY;/);
 assert.match(host,/const extensionSourceRepository=startupSetup\.RELEASES\.extension/);
});
test('project checkout rejects development and distribution repositories before accessing Git or credentials',async()=>{
 const host=fs.readFileSync(path.join(root,'src/lib/runtime/extension-runtime.js'),'utf8');
 const start=host.indexOf('async function prepareOpeningProjectRepository(');
 const end=host.indexOf('async function initializeOpeningProject()',start);
 assert.ok(start>=0&&end>start);
 const prepare=vm.runInNewContext('('+host.slice(start,end).trim()+')',{
  vscode:{workspace:{isTrusted:true}},releaseUpdater,libraryReleaseUpdater,
  effectiveConfig:project=>({get:key=>project[key]})
 });
 for(const [owner,repo] of [
  ['Aidilazharo','AIATech-Assist'],['aidilazharo','tech-stacks-skills'],
  ...Object.values(setup.RELEASES).map(url=>routes.asRepository(url).split('/'))
 ]){
  await assert.rejects(prepare({id:'sample','github.owner':owner,'github.repo':repo,'github.apiUrl':'https://api.github.com'}),
   /Select a project repository distinct from the ATGV extension and SDLC Library/);
 }
});
