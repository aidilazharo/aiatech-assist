'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const updater=require('../src/lib/updates/github-release-updater');
const root=path.resolve(__dirname,'..');
const read=relative=>fs.readFileSync(path.join(root,relative),'utf8');
function release(version,build,assets=true){
 const tag=`v${version}-build.${build}`;
 return {tag_name:tag,html_url:`https://github.com/aiamalaysia/my-fow-technology-app-techassists-dev-sdlc/releases/tag/${tag}`,draft:false,
 assets:assets?[`atgv-aiatech-assist-${version}.vsix`,'vsix.sha256'].map(name=>({name,url:`https://api.github.com/repos/aiamalaysia/my-fow-technology-app-techassists-dev-sdlc/releases/assets/${build}${name.length}`,size:name==='vsix.sha256'?90:300})):[]};
}
test('release detection selects most recent newer semver, including prerelease build tags',()=>{
 const found=updater.selectRelease([release('0.3.48',7),release('0.3.49',5),release('0.3.49',6),release('0.3.50',7,false)],'0.3.48');
 assert.equal(found.tag,'v0.3.49-build.6');assert.equal(found.version,'0.3.49');
 assert.equal(updater.compareVersion('v0.3.49-build.19','0.3.48'),1);
 assert.equal(updater.compareVersion('0.3.49','0.3.49'),0);
 assert.equal(updater.selectRelease([release('0.3.48',6)],'0.3.49'),null);
});
test('rejects releases without both trusted assets and malformed release URLs',()=>{
 const item=release('0.3.49',12);item.assets[0].url='https://other.example.org/malware.vsix';
 assert.equal(updater.selectRelease([item],'0.3.48'),null);
 item.assets[0].url='https://api.github.com/repos/aiamalaysia/my-fow-technology-app-techassists-dev-sdlc/releases/assets/12';
 item.html_url='https://phishing.test/upgrade';
 assert.equal(updater.selectRelease([item],'0.3.48'),null);
});
test('checksum verification accepts exact release asset bytes and rejects tampering',()=>{
 const filename='atgv-aiatech-assist-0.3.49.vsix',bytes=Buffer.from('test-vsix');
 const sha=crypto.createHash('sha256').update(bytes).digest('hex');
 assert.equal(updater.verifyChecksum(Buffer.from(sha+'  '+filename+'\n'),bytes,filename),sha);
 assert.throws(()=>updater.verifyChecksum(Buffer.from(sha+'  '+filename+'\n'),Buffer.from('modified'),filename),/checksum verification/);
 assert.throws(()=>updater.verifyChecksum(Buffer.from(sha+'  different.vsix\n'),bytes,filename),/checksum verification/);
});
test('settings and runtime expose dual update checks, safe prompts and verified installation',()=>{
 const pkg=require('../package.json');assert.match(pkg.version,/^\d+\.\d+\.\d+$/);
 for(const key of ['autoCheckExtension','autoCheckLibrary','promptForUpdates','checkOnStartup']){
  assert.equal(pkg.contributes.configuration.properties['atgvAssist.updates.'+key].default,true);
 }
 const html=read('src/lib/webview/dashboard-html.js'),ui=read('media/start.js'),runtime=read('src/lib/runtime/extension-runtime.js');
 for(const id of ['settingsSoftwareUpdateGroup','checkSoftwareUpdates','pullLibraryFiles','viewExtensionRelease','viewLibraryRelease'])assert.ok(html.includes(`id="${id}"`));
 for(const type of ['checkSoftwareUpdates','catalogPull','viewExtensionRelease','viewLibraryRelease']){
  assert.ok(runtime.includes(`case '${type}':`));assert.ok(ui.includes(`'${type}'`));
 }
 assert.match(runtime,/scheduleSoftwareUpdates\(\)/);
 assert.match(runtime,/downloadVerified/);
 assert.match(runtime,/context\.globalState\.update\(key,promptId\)/);
  assert.match(runtime,/libraryReleaseUpdater\.latest/);
  assert.doesNotMatch(runtime,/libraryReleaseUpdater\.downloadVerified/);
  assert.match(runtime,/sdlcCatalog\.syncGitWorkspace/);
});

test('Updates contains four default update buttons and a conditional verified install action',()=>{
 const html=read('src/lib/webview/dashboard-html.js'),ui=read('media/start.js'),host=read('src/lib/runtime/extension-runtime.js');
 const section=html.match(/<details\b[^>]*\bid="settingsSoftwareUpdateGroup"[^>]*>[\s\S]*?<\/section>\s*<\/div>\s*<\/details>/)?.[0];
 assert.ok(section,'Updates accordion exists');
 const buttons=[...section.matchAll(/<button[^>]*>([^<]+)<\/button>/g)].map(x=>x[1]);
 assert.deepEqual(buttons,['Check Extension Updates','Install Latest VSIX','Pull Library Updates','Extension Release','Library Release']);
 assert.match(section,/<button[^>]*id="installExtensionRelease"[^>]*class="hidden"[^>]*disabled/);
 assert.match(ui,/installExtensionRelease'\)\.classList\.toggle\('hidden',!data\.latest\)/);
 assert.match(ui,/send\('installExtensionRelease'\)/);
 assert.match(ui,/send\('checkSoftwareUpdates',\{extensionOnly:true\}\)/);
 assert.match(host,/case 'viewExtensionRelease':\{\s*await openLatestReleaseFile\('extension'\)/);
 assert.match(host,/case 'viewLibraryRelease':\{\s*await openLatestReleaseFile\('library'\)/);
});
test('startup and manual prompts override dismissal without bypassing version verification',async()=>{
 const host=read('src/lib/runtime/extension-runtime.js');
 const deferredCheck=host.slice(host.indexOf('function resumeDeferredLibraryCheck()'),host.indexOf('function updatePreferences()'));
 const source=host.slice(host.indexOf('async function checkSoftwareUpdates('),host.indexOf('function scheduleSoftwareUpdates()'));
 const calls=[];
 const fn=new Function('calls',`
 let softwareCheckBusy=false,pendingStartupUpdateCheck=false,pendingLibraryReleaseCheck=false,catalogBusy=false;
 const extensionRelease={version:'2.0.0'},libraryRelease={version:'2.0.0'};
 const publishUpdateStatus=async()=>{},updatePreferences=()=>({autoCheckExtension:true,autoCheckLibrary:true});
 const catalogCheck=async()=>calls.push('catalog');
 const checkExtensionRelease=async()=>calls.push('extension-check'),checkLibraryRelease=async()=>calls.push('library-check');
 const promptExtensionRelease=async(_,options)=>calls.push(['extension-prompt',options.force]);
 const promptLibraryRelease=async(_,options)=>calls.push(['library-prompt',options.force]);
 const report=()=>{};
 ${deferredCheck}
 ${source}
 return checkSoftwareUpdates;
 `)(calls);
 await fn({prompt:true,force:true,startup:true});
 assert.deepEqual(calls,['catalog','extension-check','library-check',['extension-prompt',true],['library-prompt',true]]);
 calls.length=0;
 await fn({prompt:true,force:true,interactive:true,extensionOnly:true});
 assert.deepEqual(calls,['extension-check',['extension-prompt',true]]);
 calls.length=0;
 await fn({prompt:true});
 assert.deepEqual(calls,['extension-check','library-check',['extension-prompt',false],['library-prompt',false]]);
 assert.match(host,/const comparison=result\?releaseUpdater\.compareVersion\(result\.version,installed\):null/);
 assert.match(host,/else if\(comparison===0\)\{\s*const remote=await releaseUpdater\.inspectReleaseBuild\(result,\{request\}\);\s*if\(buildIdentity\.eligibleBuild\(manifest,remote\)\)extensionRelease=/);
 assert.match(host,/if\(!comparison\.available\|\|!updatePreferences\(\)\.promptForUpdates/);
});

test('latest release links open only accessible versioned files, never unchecked fallback URLs',async()=>{
 const host=read('src/lib/runtime/extension-runtime.js');
 const source=host.slice(host.indexOf('async function openLatestReleaseFile('),host.indexOf('// Project GitHub actions continue',host.indexOf('async function openLatestReleaseFile(')));
 const opened=[],ext='aiamalaysia/my-fow-technology-app-techassists-dev-sdlc',lib='aiamalaysia/my-fow-technology-app-techassists-enterprise-skills';
 const mk=(repository,tag,assetKey,name)=>{const latest={repository,tag,version:'2.0.0'};return {latest,release:{...latest,[assetKey]:{name}}};};
 const extension=mk(ext,'v2.0.0-package-build.20261206','asset','atgv-aiatech-assist-2.0.0.vsix');
 const library=mk(lib,'v2.0.0-source-build.3','archive','tech-stacks-skills-2.0.0-source.zip');
 const releaseUpdater={REPO:ext,authorizedRequest:()=>null,assertReleaseAccessible:async()=>true,latestAcrossRepositories:async()=>extension};
 const libraryReleaseUpdater={REPO:lib,latestAcrossRepositories:async()=>library};
 const notices=[];const vscode={Uri:{parse:x=>x},env:{openExternal:async url=>opened.push(url)},window:{showInformationMessage:async msg=>notices.push(msg)}};
 const run=new Function('releaseUpdater','libraryReleaseUpdater','vscode','githubIssueAccessToken','report','require',source+';return openLatestReleaseFile;')(releaseUpdater,libraryReleaseUpdater,vscode,async()=>'',()=>{},()=>({version:'1.0.0'}));
 await run('extension');await run('library');
 assert.deepEqual(opened,['https://github.com/'+ext+'/releases/download/v2.0.0-package-build.20261206/atgv-aiatech-assist-2.0.0.vsix','https://github.com/'+lib+'/releases/download/v2.0.0-source-build.3/tech-stacks-skills-2.0.0-source.zip']);
 library.release=null;await run('library');assert.equal(opened.length,2);
 releaseUpdater.latestAcrossRepositories=async()=>{throw Error('403');};await run('extension');assert.equal(opened.length,2);
 releaseUpdater.latestAcrossRepositories=async()=>extension;releaseUpdater.assertReleaseAccessible=async()=>{throw Error('404');};await run('extension');assert.equal(opened.length,2);assert.equal(notices.length,3);
});

test('updater accepts local release with GitHub digest but not an unverified binary',()=>{
 const repository=updater.REPO,tag='v0.1.41-local.4a9c252fe25f',name='atgv-aiatech-assist-0.1.41.vsix';
 const asset={name,url:'https://api.github.com/repos/'+repository+'/releases/assets/1',size:8,digest:'sha256:'+'a'.repeat(64)};
 const row={tag_name:tag,draft:false,html_url:'https://github.com/'+repository+'/releases/tag/'+tag,assets:[asset]};
 assert.equal(updater.selectRelease([row],'0.1.40').tag,tag);
 assert.equal(updater.selectRelease([row],'0.1.41'),null);
 assert.equal(updater.selectRelease([{...row,assets:[{...asset,digest:''}]}],'0.1.40'),null);
});
test('local VSIX download verifies GitHub digest without separate checksum',async t=>{
 const fsp=require('node:fs/promises'),os=require('node:os');
 const directory=await fsp.mkdtemp(path.join(os.tmpdir(),'atgv-local-vsix-'));
 t.after(()=>fsp.rm(directory,{recursive:true,force:true}));
 const bytes=Buffer.from('local-vsix'),repository=updater.REPO,tag='v0.1.41-local.4a9c252fe25f',name='atgv-aiatech-assist-0.1.41.vsix';
 const asset={name,url:'https://api.github.com/repos/'+repository+'/releases/assets/1',size:bytes.length,digest:'sha256:'+crypto.createHash('sha256').update(bytes).digest('hex')};
 const row={tag_name:tag,html_url:'https://github.com/'+repository+'/releases/tag/'+tag,assets:[asset]};
 const selected=updater.selectRelease([row],'0.1.40');
 const file=await updater.downloadVerified(selected,{directory,request:async()=>bytes});
 assert.deepEqual(await fsp.readFile(file),bytes);
 await assert.rejects(updater.downloadVerified(selected,{directory,request:async()=>Buffer.alloc(bytes.length)}),/digest verification/);
});

test('release preflight rejects 403/404, HTML/JSON and missing checksums before an update offer',async()=>{
 const r=updater.selectRelease([release('0.3.49',7)],'0.3.48');
 const prefix=Buffer.from([80,75,3,4]);
 const checksum=Buffer.from('a'.repeat(64)+'  '+r.asset.name+'\n');
 const request=async(url,options)=>{if(url===r.asset.url){assert.equal(options.probe,true);return prefix;}return checksum;};
 assert.equal(await updater.assertReleaseAccessible(r,{request}),true);
 for(const status of [403,404]){
  await assert.rejects(updater.assertReleaseAccessible(r,{request:async(url,options)=>{if(url===r.asset.url)throw Error('HTTP '+status);return request(url,options);}}),new RegExp(String(status)));
  await assert.rejects(updater.assertReleaseAccessible(r,{request:async(url,options)=>{if(url===r.checksum.url)throw Error('HTTP '+status);return request(url,options);}}),new RegExp(String(status)));
 }
 await assert.rejects(updater.assertReleaseAccessible(r,{request:async(url)=>url===r.asset.url?Buffer.from('{"id'):checksum}),/ZIP package/);
 await assert.rejects(updater.assertReleaseAccessible(r,{request:async(url)=>url===r.asset.url?prefix:Buffer.from('not a checksum')}),/checksum file/);
});
test('Library offer preflight validates the configured Git source with its own credentials and rejects inaccessible source',async()=>{
 const librarySourceFallback=require('../src/lib/updates/library-source-fallback');
 const {normalizeConfig}=require('../src/github-sdlc-catalog');
 const libraryUpdateVersion=require('../src/library-update-version');
 const host=read('src/lib/runtime/extension-runtime.js');
 const source=host.slice(host.indexOf('async function checkLibraryRelease('),host.indexOf('async function checkSoftwareUpdates('));
 const resolver=host.slice(host.indexOf('async function resolveLibrarySource('),host.indexOf('async function refreshUxFrameworkCatalog('));
 const {PRIMARY,FALLBACK,FALLBACK_REPO}=librarySourceFallback;
 const config={repositoryUrl:PRIMARY,authentication:'token',ref:'main'};
 const primary={repository:new URL(PRIMARY).pathname.slice(1),private:true,sha:'a'.repeat(40),version:'0.0.12'};
 const fallback={repository:FALLBACK_REPO,private:false,sha:'b'.repeat(40),version:primary.version};
 const calls=[];
 const createCheck=new Function('dependencies',`
  const {calls,config,primaryStatus,fallbackStatus,librarySourceFallback,normalizeConfig,libraryUpdateVersion}=dependencies;
  let catalogBusy=false,catalogRemote=null,libraryRelease=null,libraryLatest=null,libraryReleaseWarnings=[],
   libraryReleaseAvailable=false,catalogLastCheck='',catalogLastError='',libraryUpdateError='';
  const release={version:'0.0.12'};
  const libraryReleaseUpdater={latestAcrossRepositories:async()=>({release,latest:release,errors:[]})};
  const releaseUpdater={authorizedRequest:()=>null,assertReleaseAccessible:async candidate=>calls.push(['asset',candidate.sourceRepository,candidate.sha])};
  const githubIssueAccessToken=async()=>'';
  const catalogUiState=async()=>({installed:{version:'0.0.11'}});
  const catalogConfig=()=>config;
  const catalogTokenCandidates=async(candidate,{interactive})=>{
   calls.push(['credentials',candidate.repositoryUrl,interactive]);
   return ['configured-token'];
  };
  const sdlcCatalog={normalizeConfig,remoteVersion:async(candidate,token)=>{
   calls.push([candidate.repositoryUrl,candidate.ref,candidate.authentication,token]);
   const status=candidate.repositoryUrl===config.repositoryUrl?primaryStatus:fallbackStatus;
   if(status instanceof Error)throw status;
   return status;
  }};
  const promptLibraryRelease=async()=>calls.push('offer');
  const report=()=>{};
  const publishUpdateStatus=async()=>{};
  ${resolver}
  ${source}
  return checkLibraryRelease;
 `);
 const run=(primaryStatus,fallbackStatus,options)=>{
  calls.length=0;
  return createCheck({calls,config,primaryStatus,fallbackStatus,librarySourceFallback,normalizeConfig,libraryUpdateVersion})({prompt:true,...options});
 };
 const privateCalls=[['credentials',PRIMARY,false],[PRIMARY,'main','token','configured-token']];
 const publicCalls=[['credentials',FALLBACK,false],[FALLBACK,'main','public','configured-token']];
 const anonymous=[FALLBACK,'main','public',''];
 for(const status of [403,404]){
  assert.equal(await run(Error('HTTP '+status),Error('HTTP 404')),null);
  assert.deepEqual(calls,[...publicCalls,anonymous,...privateCalls]);
 }
 assert.equal(await run(primary,{...fallback,version:'0.0.11'}),null);
 assert.deepEqual(calls,publicCalls);
 assert.equal(await run(primary,fallback,{interactive:true}),'0.0.12');
 assert.deepEqual(calls,[...publicCalls,['asset',fallback.repository,fallback.sha],'offer']);
 assert.equal(await run(primary,{...fallback,private:true}),'0.0.12');
 assert.deepEqual(calls,[...publicCalls,...privateCalls,['asset',primary.repository,primary.sha],'offer']);
 assert.equal(await run(primary,Error('HTTP 403')),'0.0.12');
 assert.deepEqual(calls,[...publicCalls,anonymous,...privateCalls,['asset',primary.repository,primary.sha],'offer']);
});
