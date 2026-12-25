'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {target,branchName,safeStaged,stage,summarize}=require('../src/developer-my-work-git');
test('repository selector rejects arbitrary paths and branch names',()=>{
 assert.equal(target('extension'),'extension');
 assert.throws(()=>target('../other'));
 assert.equal(branchName('fix/runtime-startup'),'fix/runtime-startup');
 assert.throws(()=>branchName('main'));
});
test('Git ring measures actual recorded branch, commit, PR and publication',()=>{
 const local={branch:'fix/runtime',sha:'a',clean:true};
 for(const [state,percent] of [[{},0],[{branch:local.branch},25],[{branch:local.branch,sha:'a'},50],[{branch:local.branch,sha:'a',pr:'url'},75],[{branch:local.branch,sha:'a',pr:'url',published:true},100]])assert.equal(stage(state,local).percent,percent);
 assert.equal(stage({branch:local.branch,sha:'a',pr:'url',published:true},{...local,sha:'b'}).percent,25);
 assert.equal(stage({branch:local.branch,sha:'a',pr:'url'},{...local,clean:false}).percent,25);
});
test('only safe staged paths and allowlisted diagnostic signatures are shared',()=>{
 assert.equal(safeStaged('src/app.js'),true);
 for(const name of ['.env','src/.env.local','private.pem','.atgv/private.json','node_modules/test.js'])assert.equal(safeStaged(name),false);
 const logs=summarize('npm ERR! ERESOLVE\nGitHub error 403\npassword=secret');
 assert.ok(logs.some(x=>x.label==='npm dependency / lockfile'));
 assert.ok(!JSON.stringify(logs).includes('secret'));
});

test('Developer source button uses the selected verified checkout in a separate VS Code window',()=>{
 const fs=require('node:fs'),path=require('node:path');
 const root=path.join(__dirname,'..');
 const html=fs.readFileSync(path.join(root,'src/lib/webview/dashboard-html.js'),'utf8');
 const client=fs.readFileSync(path.join(root,'media/atgv-mywork-wave-chat.js'),'utf8');
 const host=fs.readFileSync(path.join(root,'src/lib/runtime/extension-runtime.js'),'utf8');
 assert.match(html,/<button type="button" id="developerChatOpenSource"[^>]*disabled>Open Source Code<\/button>/);
 assert.match(client,/repoOpenSource\.disabled=gitBusy\|\|!folderReady/);
 assert.match(client,/repoOpenSource\.addEventListener\('click',\(\)=>requestGit\('open-source'\)\)/);
 assert.match(client,/repositoryTarget:repoSelect\.value,requestId:\+\+gitRequest,action/);
 const start=host.indexOf('async function developerChatGitAction(msg){');
 const end=host.indexOf('\nasync function ',start+1);
 assert.ok(start>=0&&end>start);
 const handler=host.slice(start,end);
 assert.match(handler,/msg\.projectId!==projectId\|\|msg\.roleId!=='software-developer'/);
 assert.match(handler,/selected=await developerChatRepository\(projectId,kind\)/);
 const open=handler.match(/else if\(msg\.action==='open-source'\)\{([\s\S]*?)\n  \}else if/);
 assert.ok(open);
 assert.match(open[1],/activeProject\?\.id!==projectId/);
 assert.match(open[1],/vscode\.commands\.executeCommand\('vscode\.openFolder',vscode\.Uri\.file\(selected\.root\),\{forceNewWindow:true\}\)/);
 assert.doesNotMatch(open[1],/getGithubToken|\.act\(|switch|commit|push|revealFileInOS/);
});

test('project folder scan lists real immediate folders and rejects arbitrary or removed selection',async t=>{
 const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
 const {projectFolders,selectProjectFolder}=require('../src/developer-my-work-git');
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'atgv-chat-folders-')));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const parent=path.join(root,'repository');
 for(const name of ['app-a','app-b','node_modules','.hidden'])await fs.mkdir(path.join(parent,name),{recursive:true});
 await fs.mkdir(path.join(parent,'app-a','.git'));
 await fs.symlink(root,path.join(parent,'outside'),'junction');
 const rows=await projectFolders(root);
 assert.deepEqual(rows.map(x=>x.label),['app-a','app-b']);
 assert.ok(rows.every(x=>/^project:[a-f0-9]{64}$/.test(x.target)));
 assert.equal((await selectProjectFolder(root,'project',['app-b'])).label,'app-b');
 assert.equal((await selectProjectFolder(root,rows[0].target)).root,path.join(parent,'app-a'));
 await assert.rejects(selectProjectFolder(root,'project:../../outside'),/supported Developer repository/);
 await fs.rm(path.join(parent,'app-a'),{recursive:true});
 await assert.rejects(selectProjectFolder(root,rows[0].target),/no longer available/);
});

test('Developer repository toolbar scans folders, preserves open-only access and responds to narrow widths',()=>{
 const fs=require('node:fs'),path=require('node:path'),root=path.join(__dirname,'..');
 const host=fs.readFileSync(path.join(root,'src/lib/runtime/extension-runtime.js'),'utf8');
 const client=fs.readFileSync(path.join(root,'media/atgv-mywork-wave-chat.js'),'utf8');
 const css=fs.readFileSync(path.join(root,'media/atgv-mywork-ai.css'),'utf8');
 const chat=fs.readFileSync(path.join(root,'src/my-work-role-chat.js'),'utf8');
 assert.match(host,/developerMyWorkGit\.projectFolders\(aiRoot\(\)\)/);
 assert.match(host,/developerMyWorkGit\.selectProjectFolder\(aiRoot\(\),kind/);
 assert.match(host,/selectedTarget:selected\.folder\?\.target\|\|kind,folderReady:true,gitReady:false/);
 assert.match(host,/if\(!selected\.repo\|\|!selected\.local\)throw Error/);
 assert.match(client,/updateRepoFolders\(msg\.projectFolders,msg\.selectedTarget/);
 assert.match(client,/repoNext\.disabled=gitBusy\|\|!gitReady/);
 assert.match(client,/repoOpenSource\.disabled=gitBusy\|\|!folderReady/);
 assert.match(css,/#atgvMyWorkAi \.developer-chat-repo-top\{width:100%;min-width:0;flex-wrap:wrap/);
 assert.match(css,/\.developer-chat-repo-panel:not\(\[hidden\]\)\{position:relative;pointer-events:auto;overflow:visible/);
 assert.ok(chat.includes('/^project:[a-f0-9]{64}$/'));
});

test('dev-tools is a local Developer chat command and the live toolbar appears inside the transcript',()=>{
 const fs=require('node:fs'),path=require('node:path'),root=path.join(__dirname,'..');
 const client=fs.readFileSync(path.join(root,'media/atgv-mywork-wave-chat.js'),'utf8');
 const html=fs.readFileSync(path.join(root,'src/lib/webview/dashboard-html.js'),'utf8');
 const css=fs.readFileSync(path.join(root,'media/atgv-mywork-ai.css'),'utf8');
 assert.match(html,/<div id="developerChatToolsHome" hidden>[\s\S]*?<div id="developerChatRepoPanel"[^>]*hidden>/);
 assert.equal((html.match(/id="developerChatRepoPanel"/g)||[]).length,1);
 assert.match(client,/toolsMessage\.appendChild\(repoPanel\);transcript\.appendChild\(toolsMessage\);repoPanel\.hidden=false/);
 assert.ok(client.includes("/^dev-tools?$/i.test(userText)&&role==='software-developer'"));
 const submit=client.slice(client.indexOf("form.addEventListener('submit'"),client.indexOf("input.addEventListener('keydown'"));
 assert.ok(submit.indexOf('showDevTools();return;')<submit.indexOf("send('roleAiChat'"));
 assert.match(client,/hideDevTools\(\);transcript\.replaceChildren\(\)/);
 assert.match(client,/if\(repoPanel\)\{hideDevTools\(\);updateRepoFolders/);
 assert.match(css,/\.developer-chat-tools-message/);
});

test('developer toolbar cannot collapse in a long flex chat and both command spellings work',()=>{
 const fs=require('node:fs'),path=require('node:path'),root=path.join(__dirname,'..');
 const css=fs.readFileSync(path.join(root,'media/atgv-mywork-ai.css'),'utf8');
 const client=fs.readFileSync(path.join(root,'media/atgv-mywork-wave-chat.js'),'utf8');
 assert.match(css,/\.atgv-mywork-ai-conversation\{[\s\S]*?flex:0 0 auto/);
 assert.match(css,/\.atgv-mywork-ai-conversation > \.atgv-mywork-ai-message\{flex:0 0 auto\}/);
 assert.match(css,/\.developer-chat-tools-message\{flex:0 0 auto;min-height:50px;[^}]*overflow:visible/);
 assert.match(css,/\.developer-chat-repo-panel:not\(\[hidden\]\)\{display:block!important;min-height:50px\}/);
 assert.match(client,/toolsMessage\.scrollIntoView\(\{block:'nearest',inline:'nearest'\}\)/);
 const command=/^dev-tools?$/i;
 for(const value of ['dev-tool','dev-tools','DEV-TOOLS'])assert.ok(command.test(value));
 assert.equal(command.test('describe dev-tools'),false);
});

test('managed source folders remain openable without Git and only one matching nested checkout is adopted',async t=>{
 const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
 const {managedSource}=require('../src/developer-my-work-git');
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'atgv-managed-source-')));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const expected={name:'owner/repo'},valid=new Set();
 const verify=async candidate=>{if(!valid.has(candidate))throw Error('not verified');return {root:candidate,branch:'main',sha:'abc'};};
 const empty=await managedSource(root,expected,{verify});assert.equal(empty.root,root);assert.equal(empty.repo,null);
 const child=path.join(root,'repo');await fs.mkdir(path.join(child,'.git'),{recursive:true});valid.add(child);
 assert.equal((await managedSource(root,expected,{verify})).root,child);
 const second=path.join(root,'other');await fs.mkdir(path.join(second,'.git'),{recursive:true});valid.add(second);
 assert.equal((await managedSource(root,expected,{verify})).repo,null);
 valid.clear();valid.add(root);assert.equal((await managedSource(root,expected,{verify})).root,root);
 const parent=path.dirname(root);const enclosing=await managedSource(root,expected,{verify:async()=>({root:parent})});assert.equal(enclosing.repo,null);
});
test('Git failures retain verified folder opening and toolbar omits duplicate stages and diagnostics',()=>{
 const fs=require('node:fs'),path=require('node:path'),root=path.join(__dirname,'..');
 const client=fs.readFileSync(path.join(root,'media/atgv-mywork-wave-chat.js'),'utf8');
 const host=fs.readFileSync(path.join(root,'src/lib/runtime/extension-runtime.js'),'utf8');
 const html=fs.readFileSync(path.join(root,'src/lib/webview/dashboard-html.js'),'utf8');
 assert.match(host,/developerMyWorkGit\.managedSource\(root,repo\)/);
 assert.match(host,/folderReady:!!selected\?\.root,gitReady:false/);
 assert.match(client,/folderReady=msg\.folderReady===true;gitReady=false/);
 assert.match(client,/repoOpen\.disabled=gitBusy\|\|!folderReady/);
 assert.doesNotMatch(html,/id="developerChatLogInfo"|data-dev-chat-step=/);
 assert.match(client,/info\.textContent=gitReady\?\(msg\.pullMessage\|\|'Ready'\):pullReady\?'Clone ready'/);
});

test('Git Pull uses fixed corporate source URLs and fast-forward only; rejects dirty and changed checkouts',async()=>{
 const {fixedSource,pull}=require('../src/developer-my-work-git');
 const repo=fixedSource('extension');
 assert.equal(repo.name,'aiamalaysia/my-fow-technology-app-techassists-dev-sdlc');
 assert.equal(fixedSource('library').name,'aiamalaysia/my-fow-technology-app-techassists-enterprise-skills');
 const root='/repo',local={root,sha:'a',branch:'main',clean:true};
 const calls=[];
 const run=async(_root,args)=>{calls.push(args);return args[0]==='remote'?repo.url:'';};
 const verify=async()=>local;
 assert.equal((await pull({root,repo,verify,run})).cancelled,true);
 assert.ok(!calls.some(a=>a[0]==='pull'));
 await pull({root,repo,verify,run,confirm:async()=>true});
 assert.deepEqual(calls.find(a=>a[0]==='pull'),['pull','--ff-only','--no-rebase','--no-autostash','--',repo.url,'refs/heads/main']);
 await assert.rejects(pull({root,repo,verify:async()=>({...local,clean:false}),run}),/local changes/);
 let checks=0;
 await assert.rejects(pull({root,repo,verify:async()=>({...local,sha:++checks===1?'a':'b'}),run,confirm:async()=>true}),/changed during confirmation/);
});
test('dev-tools exit is local and normal chat does not retain selected extension/library context',()=>{
 const fs=require('node:fs'),path=require('node:path'),root=path.join(__dirname,'..');
 const client=fs.readFileSync(path.join(root,'media/atgv-mywork-wave-chat.js'),'utf8');
 const html=fs.readFileSync(path.join(root,'src/lib/webview/dashboard-html.js'),'utf8');
 const css=fs.readFileSync(path.join(root,'media/atgv-mywork-ai.css'),'utf8');
 assert.match(client,/\/\^dev-tools\?\\s\+exit\$\/i\.test\(userText\)/);
 assert.match(client,/hideDevTools\(\);repoSelect\.value='project';setBusy\(false\);return/);
 assert.match(client,/repoSelect&&!repoPanel\.hidden\?\{repositoryTarget:repoSelect\.value\}/);
 assert.match(client,/repoPull\.addEventListener\('click',\(\)=>requestGit\('pull'\)\)/);
 assert.match(html,/id="developerChatPull"[^>]*>Git Pull<\/button>/);
 assert.match(css,/background:transparent!important;border:0!important;border-radius:0/);
 assert.match(css,/select\{[^}]*height:32px;min-height:32px/);
 assert.match(css,/button\{height:32px;min-height:32px/);
});

test('legacy diagnostic synchronization verifies and preserves the existing page',async()=>{
 const {syncLogs}=require('../src/developer-my-work-git');const {readJsonBlock}=require('../src/confluence-json-record');
 const payload={schema:1,sources:{}};
 let page={id:'42',spaceId:'12',status:'current',title:'ATGV Unified Diagnostic Log [TC]',version:{number:7},body:{storage:{value:'<p>Keep diagnostics notes</p><p>ATGV_DEVELOPER_LOG_V1:'+Buffer.from(JSON.stringify(payload)).toString('base64')+'</p>'}}},writes=0;
 const request=async(url,options={})=>{
  if(url.endsWith('/rest/api/3/myself'))return {accountId:'architect'};
  if(url.includes('/api/v2/pages?'))return {results:[{id:'42',title:page.title,status:'current'}]};
  if(url.includes('/api/v2/pages/42?'))return structuredClone(page);
  if(url.endsWith('/api/v2/pages/42')&&options.method==='PUT'){
   assert.equal(options.data.version.number,page.version.number+1);writes++;page.version.number++;page.body.storage.value=options.data.body.value;return {};
  }
  throw Error('Unexpected request '+url);
 };
 const config={get:k=>({'jira.baseUrl':'https://example.atlassian.net','jira.email':'person@example.invalid'})[k]||''};
 const args={config,token:'test',project:'TC',content:'npm ERR! ERESOLVE',source:'installation',request,spaceProvider:async()=>({id:'12'}),site:'https://example.atlassian.net/wiki'};
 const result=await syncLogs(args);assert.equal(result.uploaded,true);assert.equal(writes,2);
 assert.match(page.body.storage.value,/Keep diagnostics notes/);
 const data=JSON.parse(readJsonBlock(page.body.storage.value,'ATGV_DEVELOPER_LOG_V1:',37500));assert.equal(Object.keys(data.sources).length,1);
});

test('legacy diagnostic migration refuses an account change before writing',async()=>{
 const {syncLogs}=require('../src/developer-my-work-git');
 const payload={schema:1,sources:{}},title='ATGV Unified Diagnostic Log [TC]';let calls=0,writes=0;
 const page={id:'42',spaceId:'12',status:'current',title,version:{number:7},body:{storage:{value:'<p>ATGV_DEVELOPER_LOG_V1:'+Buffer.from(JSON.stringify(payload)).toString('base64')+'</p>'}}};
 const request=async(url,options={})=>{if(url.endsWith('/rest/api/3/myself'))return {accountId:++calls===1?'first':'other'};if(url.includes('/api/v2/pages?'))return {results:[{id:'42',title,status:'current'}]};if(url.includes('/api/v2/pages/42?'))return structuredClone(page);if(options.method==='PUT')writes++;throw Error('Unexpected request');};
 const config={get:k=>({'jira.baseUrl':'https://example.atlassian.net'})[k]||''};
 await assert.rejects(syncLogs({config,token:'test',project:'TC',content:'npm ERR! ERESOLVE',source:'installation',request,spaceProvider:async()=>({id:'12'}),site:'https://example.atlassian.net/wiki'}),/account changed/);
 assert.equal(writes,0);
});

test('diagnostic sync refreshes its generated summary while preserving team notes',async()=>{
 const {syncLogs}=require('../src/developer-my-work-git');const {encodeJsonBlock}=require('../src/confluence-json-record');
 const marker='ATGV_DEVELOPER_LOG_V1:',title='ATGV Unified Diagnostic Log [TC]',prefix='<p>Sanitized unified diagnostic signatures. Raw logs remain local.</p>';
 let page={id:'42',spaceId:'12',status:'current',title,version:{number:7},body:{storage:{value:prefix+'<p>Team notes remain</p>'+encodeJsonBlock(marker,JSON.stringify({schema:1,sources:{}}),37500)}}};
 const request=async(url,options={})=>{if(url.includes('/api/v2/pages?'))return {results:[{id:'42',title,status:'current'}]};if(url.includes('/api/v2/pages/42?'))return structuredClone(page);if(options.method==='PUT'){page.body.storage.value=options.data.body.value;page.version.number++;return {};}throw Error('Unexpected request '+url);};
 const config={get:k=>({'jira.baseUrl':'https://example.atlassian.net'})[k]||''};
 await syncLogs({config,token:'test',project:'TC',content:'npm ERR! ERESOLVE',source:'installation',request,spaceProvider:async()=>({id:'12'}),site:'https://example.atlassian.net/wiki'});
 assert.match(page.body.storage.value,/npm dependency \/ lockfile: 1/);assert.match(page.body.storage.value,/<p>Team notes remain<\/p>/);
});
