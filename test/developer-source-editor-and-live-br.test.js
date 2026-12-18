'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),fsp=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const source=require('../src/developer-source-editor');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
test('verified source launch arguments preserve spaced paths without a shell',()=>{
 const root=path.resolve('fixture with spaces');
 assert.deepEqual(source.launchArgs(root,root),['--new-window','--extensionDevelopmentPath='+root,'--',root]);
 assert.equal(source.isDevelopment({ExtensionMode:{Development:2}},{extensionMode:2}),true);
 assert.equal(source.isDevelopment({ExtensionMode:{Development:2}},{extensionMode:1}),false);
 assert.throws(()=>source.launchArgs('relative',root,root),/absolute/);
});
test('source entry is real local code, manifest identity is required',async t=>{
 const root=await fsp.mkdtemp(path.join(os.tmpdir(),'atgv-source-editor-'));
 t.after(()=>fsp.rm(root,{recursive:true,force:true}));
 const real=await fsp.realpath(root);await fsp.mkdir(path.join(real,'src'));
 await fsp.writeFile(path.join(real,'src','extension.js'),'module.exports={};');
 await fsp.writeFile(path.join(real,'package.json'),JSON.stringify({name:'atgv-aiatech-assist',publisher:'aia-my',main:'./src/extension.js'}));
 assert.equal(await source.sourceEntry(real,'extension'),path.join(real,'src','extension.js'));
 assert.equal(await source.extensionRoot(real),real);
 await fsp.writeFile(path.join(real,'package.json'),'{}');
 await assert.rejects(source.extensionRoot(real),/Unexpected/);
});
test('Developer source menu and actual development-mode banner are host guarded',()=>{
 const html=read('src/lib/webview/dashboard-html.js'),client=read('media/start.js'),host=read('src/lib/runtime/extension-runtime.js');
 for(const target of ['extension','library','project'])assert.ok(html.includes('data-developer-source="'+target+'"'));
 assert.match(client,/sourceNav.hidden=!\(workspaceOpened&&canUseLibraryStudio\(\)\)/);
 assert.match(host,/msg.roleId!=='software-developer'/);
 assert.match(host,/developerSourceEditor\.launch\(vscode,extension,workspace\)/);
 assert.match(host,/developerSourceEditor\.openFolder\(vscode,root\)/);
 assert.match(html,/id="developerSourceToggle"[^>]*aria-expanded="false"[^>]*aria-controls="developerSourceTargets"/);
 assert.match(html,/id="developerSourceTargets" hidden/);
 assert.match(html,/context.extensionMode===vscode.ExtensionMode.Development/);
 assert.match(html,/EXTENSION DEVELOPMENT/);
});
test('live BA progress is green, View BR does not dispatch stop or resume',()=>{
 const html=read('src/lib/webview/dashboard-html.js'),client=read('media/start.js'),css=read('media/atgv-consistency.css');
 assert.match(html,/id="baIndependentResumeView"[^>]*title="View BR"[^>]*aria-label="View BR"[^>]*><svg/);
 assert.doesNotMatch(html,/id="baIndependentResumeView"[^>]*>View BR/);
 assert.match(html,/id="baIndependentResumePercent"/);
 const start=client.indexOf("$('baIndependentResumeView')?.addEventListener"),end=client.indexOf("$('baIndependentResumeButton').addEventListener",start);
 assert.ok(start>=0&&end>start);const handler=client.slice(start,end);
 assert.match(handler,/navigate\('discovery'\)/);assert.doesNotMatch(handler,/atgvIndependentBRHeaderAction|atgvIndependentBRStop|atgvIndependentBRDispatch\(/);
 assert.match(css,/#baRequirementsOverview #baIndependentResumeProgress::-webkit-progress-value\{background:var\(--atgv-step-green\)/);
});

test('Source Code disclosure toggles all targets and refuses non-Developer access',()=>{
 const client=read('media/start.js'),start=client.indexOf('function setDeveloperSourceExpanded('),end=client.indexOf("for(const nav of document.querySelectorAll('[data-developer-source]'))",start);
 assert.ok(start>=0&&end>start);
 let expanded='false',handler,allowed=true;const targets={hidden:true},arrow={textContent:'▸'};
 const toggle={setAttribute:(_name,value)=>{expanded=value;},getAttribute:()=>expanded,querySelector:()=>arrow,addEventListener:(_name,callback)=>{handler=callback;}};
 const lookup=id=>id==='developerSourceToggle'?toggle:targets;
 const set=new Function('$','workspaceOpened','activeId','canUseLibraryStudio',client.slice(start,end)+';return setDeveloperSourceExpanded;')(lookup,true,'project',()=>allowed);
 handler();assert.equal(expanded,'true');assert.equal(targets.hidden,false);assert.equal(arrow.textContent,'▾');
 handler();assert.equal(expanded,'false');assert.equal(targets.hidden,true);
 allowed=false;handler();assert.equal(targets.hidden,true);set(false);assert.equal(expanded,'false');
});
test('source folder opens the entire real checkout without opening a text document',async t=>{
 const temp=await fsp.mkdtemp(path.join(os.tmpdir(),'atgv-source-folder-'));t.after(()=>fsp.rm(temp,{recursive:true,force:true}));
 const root=await fsp.realpath(temp),calls=[];
 const vscode={Uri:{file:x=>x},commands:{executeCommand:async(...args)=>calls.push(args)}};
 assert.equal(await source.openFolder(vscode,root),root);
 assert.deepEqual(calls,[['vscode.openFolder',root,{forceNewWindow:true}]]);
 const file=path.join(root,'entry.js');await fsp.writeFile(file,'');
 await assert.rejects(source.openFolder(vscode,file),/Unsafe/);
});

test('managed source clone falls back to a noninteractive GitHub.com project credential only',()=>{
 const host=read('src/lib/runtime/extension-runtime.js');
 const open=host.slice(host.indexOf('async function openDeveloperSourceEditor('),host.indexOf('let developerChatGitBusy='));
 assert.match(open,/effectiveConfig\(selected\.project\)\.get\('github.apiUrl'\)==='https:\/\/api\.github\.com'\?await getGithubToken\(selected\.project,false\):''/);
 assert.match(open,/repo:selected\.expectedRepo,token,clone:true/);
});
test('Git failure hints never include provider output or credentials',()=>{
 const {gitFailure}=require('../src/developer-my-work-git');
 const sample='https://secret-token@github.com/owner/example';
 for(const [stderr,re] of [
  ['fatal: could not resolve host '+sample,/DNS/],
  ['fatal: 403 SSO for '+sample,/organization SSO/],
  ['fatal: remote branch release not found in '+sample,/branch is unavailable/],
  ['fatal: destination path '+sample+' already exists and is not an empty directory',/Existing files were preserved/],
  [sample,/Review the repository/]
 ]){
  const message=gitFailure('clone',{code:128,stderr}).message;
  assert.match(message,re);assert.ok(!message.includes(sample));
 }
 assert.match(gitFailure('clone',{code:'ETIMEDOUT',stderr:sample}).message,/timed out/);
});
