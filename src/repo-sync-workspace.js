'use strict';
// Independent ATGV: Workspace webview for Source main -> Destination pull request.
const crypto=require('node:crypto');
const fs=require('node:fs/promises');
const path=require('node:path');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const gitExec=promisify(execFile);
const repoSync=require('./repo-sync-pr');
const branchBatch=require('./repo-sync-branch-batch');
const brDevelopment=require('./repo-sync-br-development');
const repoCredentials=require('./repo-sync-credentials');
const releasePublisher=require('./repo-sync-release-publisher');
const {createQueue}=require('./repo-sync-release-queue');
let releaseQueue=null,releaseQueueTimer=null,releasePanelPost=null;
function startReleaseSync({preferences,secrets,sharedCredential,workspaceScope,onLog=()=>{}}){
 if(releaseQueueTimer)clearInterval(releaseQueueTimer);
 releaseQueue=createQueue({preferences,secrets,sharedCredential,workspaceScope,onLog,onChange:items=>{void releasePanelPost?.({type:'releaseQueueStatus',items});}});
 const tick=()=>releaseQueue.tick().catch(error=>onLog('Workspace release queue: '+String(error?.message||error).slice(0,160)));
 void tick();releaseQueueTimer=setInterval(tick,60*60*1000);releaseQueueTimer.unref?.();
 return {dispose(){clearInterval(releaseQueueTimer);releaseQueueTimer=null;releaseQueue=null;}};
}
const SAVED_URL_KEYS=Object.freeze({Source:'atgvAssist.repoSync.lastSourceUrl',Destination:'atgvAssist.repoSync.lastDestinationUrl'});
const SAVED_LIST_KEYS=Object.freeze({Source:'atgvAssist.repoSync.savedSourceUrls',Destination:'atgvAssist.repoSync.savedDestinationUrls'});
const MAX_SAVED_REPOS=30;
const SAVED_FOLDER_KEY='atgvAssist.repoSync.lastDestinationFolder';
const PROFILES=Object.freeze(['extension','library','project']);
const LIBRARY_SOURCE='https://github.com/aidilazharo/tech-stacks-skills';
const profileKey=(key,profile)=>profile==='extension'?key:key+'.'+profile;
async function managedCheckout(folder){
 if(await fs.realpath(folder)!==folder)throw Error('Selected folder changed. Choose it again.');
 const root=await fs.lstat(folder);
 if(!root.isDirectory()||root.isSymbolicLink())throw Error('Selected folder is no longer a real directory.');
 if((await fs.readdir(folder)).length)return null;
 const dir=await fs.mkdtemp(path.join(folder,'.atgv-sync-'));
 const stat=await fs.lstat(dir);
 return {folder,dir,dev:stat.dev,ino:stat.ino,rootDev:root.dev,rootIno:root.ino};
}
async function cleanManagedCheckout(checkout,outcome,{git=async(args,cwd)=>(await gitExec('git',args,{cwd,encoding:'utf8',maxBuffer:4*1024*1024,timeout:30000})).stdout.trim()}={}){
 if(!checkout||!outcome?.prUrl||outcome.unchanged)return false;
 const {folder,dir}=checkout;
 const root=await fs.lstat(folder),stat=await fs.lstat(dir);
 if(root.isSymbolicLink()||!root.isDirectory()||root.dev!==checkout.rootDev||root.ino!==checkout.rootIno||
    stat.isSymbolicLink()||!stat.isDirectory()||stat.dev!==checkout.dev||stat.ino!==checkout.ino||
    await fs.realpath(dir)!==dir||path.dirname(dir)!==folder||!path.basename(dir).startsWith('.atgv-sync-'))throw Error('Temporary checkout identity changed; preserved for review.');
 const pr=new URL(outcome.prUrl);
 if(pr.protocol!=='https:'||pr.hostname!=='github.com'||pr.username||pr.password||pr.search||pr.hash||
    !/^\/[^/]+\/[^/]+\/pull\/[1-9][0-9]*$/.test(pr.pathname)||pr.pathname.split('/').slice(1,3).join('/').toLowerCase()!==String(outcome.destinationRepo||'').toLowerCase())
  throw Error('PR identity could not be verified; temporary checkout preserved.');
 const dotGit=await fs.lstat(path.join(dir,'.git'));
 if(!dotGit.isDirectory()||dotGit.isSymbolicLink())throw Error('Temporary Git metadata changed; preserved for review.');
 const gitRoot=await git(['rev-parse','--show-toplevel'],dir);
 // Git for Windows prints forward slashes. Resolve the actual absolute path
 // without weakening the checkout identity and cleanliness guards.
 if(!path.isAbsolute(gitRoot)||await fs.realpath(gitRoot)!==dir||
    await git(['symbolic-ref','--quiet','--short','HEAD'],dir)!==outcome.branch||
    await git(['status','--porcelain','--untracked-files=all','--ignored'],dir))
  throw Error('Temporary checkout contains unexpected changes or files; preserved for review.');
 const latest=await fs.lstat(dir);
 if(latest.dev!==checkout.dev||latest.ino!==checkout.ino||latest.isSymbolicLink())throw Error('Temporary checkout changed during cleanup.');
 await fs.rm(dir,{recursive:true,force:false});
 return true;
}
// Creates separate persistent source and destination folders without overwriting existing content.
async function persistentCheckouts(folder){
 if(await fs.realpath(folder)!==folder)throw Error('Workspace folder changed. Choose it again.');
 const root=await fs.lstat(folder);
 if(!root.isDirectory()||root.isSymbolicLink())throw Error('Choose a real workspace folder.');
 try{
  await gitExec('git',['rev-parse','--show-toplevel'],{cwd:folder,encoding:'utf8',timeout:10000});
  throw Error('Choose a parent folder outside an existing Git checkout.');
 }catch(error){if(!/not a git repository/i.test(String(error.stderr||error.message)))throw error;}
 const dirs={};
 for(const name of ['A','B']){
  const dir=path.join(folder,name);
  await fs.mkdir(dir,{recursive:true});
  const stat=await fs.lstat(dir);
  if(!stat.isDirectory()||stat.isSymbolicLink()||await fs.realpath(dir)!==dir)throw Error('Unsafe checkout folder '+name+'.');
  dirs[name]=dir;
 }
 return dirs;
}
function safeStoredRepo(input){
 if(typeof input!=='string')return null;
 try{
  const repo=repoCredentials.parseCredentialUrl(input);
  // No credential-bearing values are ever adopted from non-secret storage.
  return repo.token?null:repo;
 }catch{return null;}
}
let panel=null;
function escapeHtml(value){return String(value).replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));}
function workspaceHtml({nonce,version,cspSource}){
 const csp="default-src 'none'; img-src "+cspSource+" data:; style-src 'nonce-"+nonce+"'; script-src 'nonce-"+nonce+"'; form-action 'none'; connect-src 'none'";
 const html=`<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="__CSP__">
<title>ATGV: Workspace</title>
<style nonce="__NONCE__">
:root{color-scheme:light dark;font:13px var(--vscode-font-family,system-ui)}
*{box-sizing:border-box}
body{margin:0;background:var(--vscode-editor-background,#202124);color:var(--vscode-foreground,#e8eaf0)}
header{display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap;padding:21px clamp(16px,4vw,40px);background:var(--vscode-sideBar-background,#252933);border-bottom:1px solid var(--vscode-panel-border,#50535b)}
h1{font-size:23px;margin:0 0 5px}h2{font-size:15px;margin:0 0 10px}p{line-height:1.55}
.muted{color:var(--vscode-descriptionForeground,#afb5bd);font-size:12px}
main{max-width:1500px;margin:auto;padding:25px clamp(16px,4vw,40px) 45px}
.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
.card{min-width:0;padding:18px 20px;border:1px solid var(--vscode-panel-border,#50535b);border-radius:10px;background:var(--vscode-editorWidget-background,var(--vscode-editor-background,#25282d))}
.card.full{grid-column:1/-1}
label{font-weight:650;font-size:12px;display:block;margin:14px 0 6px}
input,select,textarea{width:100%;min-width:0;padding:10px;color:var(--vscode-input-foreground,var(--vscode-foreground));background:var(--vscode-input-background,#30343b);border:1px solid var(--vscode-input-border,var(--vscode-panel-border,#555));border-radius:5px;font:inherit}
input:focus-visible,select:focus-visible,textarea:focus-visible,button:focus-visible{outline:2px solid var(--vscode-focusBorder,#6ab5ff);outline-offset:2px}
button{background:var(--vscode-button-background,#096db5);color:var(--vscode-button-foreground,#fff);border:0;border-radius:5px;min-height:37px;padding:10px 14px;font:inherit;cursor:pointer}
button.secondary{background:var(--vscode-button-secondaryBackground,#454c58);color:var(--vscode-button-secondaryForeground,#fff)}
button:hover:not(:disabled){filter:brightness(1.1)}button:disabled{opacity:.52;cursor:not-allowed}
.folder,.actions{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
#destinationLabel,#library-destinationLabel,#project-destinationLabel{font-size:11px;font-weight:500;overflow-wrap:anywhere;min-width:0;flex:1}
.actions{margin:19px 0 13px}.note{line-height:1.55}
.connection-action{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:10px}
.connection-status{font-size:12px;color:var(--vscode-descriptionForeground,#afb5bd)}
.connection-status[data-state=success]{color:var(--vscode-testing-iconPassed,#49c18b)}
.connection-status[data-state=error]{color:var(--vscode-errorForeground,#e4787d)}
ol{line-height:1.85;padding-left:20px}
.status{min-height:49px;border:1px solid var(--vscode-panel-border,#50535b);border-radius:6px;padding:13px;white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.55}
.status[data-state=success]{border-color:var(--vscode-testing-iconPassed,#3aaf80)}
.status[data-state=error]{border-color:var(--vscode-errorForeground,#e4787d)}
#reviewPanel[hidden],#library-reviewPanel[hidden],#project-reviewPanel[hidden],#project-releaseQueueCard[hidden]{display:none}
#reviewPanel textarea,#library-reviewPanel textarea,#project-reviewPanel textarea{resize:vertical;min-height:82px}
#sourceAnalysis,#library-sourceAnalysis,#project-sourceAnalysis{white-space:pre-wrap;font-size:12px}
.review-help{margin:8px 0 15px}
.sync-profile{margin-bottom:28px}.sync-profile>h2{font-size:19px;margin:0 0 12px;padding-bottom:8px;border-bottom:1px solid var(--vscode-panel-border,#50535b)}
@media(max-width:680px){.grid{grid-template-columns:1fr}.card.full{grid-column:auto}}
</style></head>
<body>
<header><div><h1>ATGV: Workspace</h1></div><div class="muted">AIATECH ASSIST v__VERSION__</div></header>
<main>
<form id="repoSyncForm"><div class="grid">
<section class="card"><h2>1. Source</h2>

<label for="sourceSavedRepos">Saved Source connections</label><select id="sourceSavedRepos" aria-label="Saved Source GitHub repositories"><option value="">+ Add another repository...</option></select>
<div class="connection-action"><button id="forgetSource" type="button" class="secondary" disabled>Forget selected</button></div>
<label for="sourceUrl">GitHub repository URL with PAT</label><input id="sourceUrl" type="password" required placeholder="https://USERNAME:TOKEN@github.com/OWNER/repo-a" autocomplete="off" spellcheck="false">
<div class="connection-action"><button id="testSource" type="button" class="secondary">Test Connection</button><span id="sourceConnection" class="connection-status" role="status" aria-live="polite">Not tested</span></div>
<label for="sourceBranch">Source branch (optional)</label><input id="sourceBranch" type="text" maxlength="110" placeholder="Auto: GitHub default branch, or choose another branch">
<label for="sourcePrNumber">Source PR number (optional)</label><input id="sourcePrNumber" type="number" min="1" step="1" placeholder="e.g. 2 · use original PR metadata as the initial suggestion">

<label for="copyScope">Copy scope</label><input id="copyScope" type="text" maxlength="280" value="." placeholder="src/components or .">

</section>
<section class="card"><h2>2. Destination</h2>

<label for="destinationSavedRepos">Saved Destination connections</label><select id="destinationSavedRepos" aria-label="Saved Destination GitHub repositories"><option value="">+ Add another repository...</option></select>
<div class="connection-action"><button id="forgetDestination" type="button" class="secondary" disabled>Forget selected</button></div>
<label for="destinationRepo">Destination GitHub URL with PAT</label><input id="destinationRepo" type="password" required placeholder="https://USERNAME:TOKEN@github.com/OWNER/repo-b" autocomplete="off" spellcheck="false">
<div class="connection-action"><button id="testDestination" type="button" class="secondary">Test Connection</button><span id="destinationConnection" class="connection-status" role="status" aria-live="polite">Not tested</span></div>
<label>Local Workspace parent folder (outside ATGV workspace and existing Git checkouts)</label>
<p class="muted">Pull & Study clones or refreshes source in A. Inspect A and delete unwanted tracked files before publishing. B is the destination checkout. Both folders are retained.</p><div class="folder"><button id="selectRepoB" type="button" class="secondary">Choose Workspace folder</button><strong id="destinationLabel">No folder selected</strong></div>
<label for="baseBranch">Initial development base / optional PR target</label><input id="baseBranch" type="text" maxlength="110" placeholder="GitHub default branch (auto)"><p class="muted">Project Repository pushes to the selected source branch. Official release profiles use development. Existing branch history is retained.</p>

</section>
<section class="card full"><h2>3. Pull & Study Source</h2>

<div class="actions"><button id="createPr" type="submit">Pull & Study Source Code</button><button id="openPr" type="button" class="secondary" hidden disabled>Open Created PR</button></div>
<div id="syncStatus" class="status" role="status" aria-live="polite" data-state="ready">Paste username:PAT URLs, test both connections and select an existing Destination checkout or an empty external folder. Git is required; pull requests use GitHub HTTPS API with the Destination PAT. GitHub CLI (gh) is not needed.</div>
</section>
<section class="card full" id="reviewPanel" hidden aria-label="Review proposed source sync">
<h2>4. Review suggested Git and PR details</h2>

<div id="sourceAnalysis" class="status" role="status"></div>
<label for="reviewBranch">Destination push branch</label><input id="reviewBranch" type="text" maxlength="110" value="development" readonly>
<label for="reviewCommit">Commit message</label><textarea id="reviewCommit" rows="3" maxlength="12000"></textarea>
<label><input id="copilotContributed" type="checkbox"> GitHub Copilot contributed to the reviewed code (adds co-author trailer for Project Repository)</label><label for="reviewTitle">PR title (for pull requests)</label><input id="reviewTitle" type="text" maxlength="110">
<label for="reviewDescription">PR description (for pull requests)</label><textarea id="reviewDescription" rows="4" maxlength="4000"></textarea>
<div class="actions"><button id="pushBranchOnly" type="button">Push Reviewed Branch</button><button id="publishReviewed" type="button" class="secondary">Push & Create PR</button><button id="redoReview" type="button" class="secondary">Pull & Study Again</button></div>
</section>
<section class="card full" id="releaseQueueCard"><h2>5. Release Synchronization</h2><p class="muted">The reviewed source commit and verified release are pinned. New source commits do not invalidate an unchanged Folder A. Missing or invalid mandatory release files block distribution publication. Destination GitHub Actions remain disabled.</p><div id="releaseQueueStatus" class="status" role="status" aria-live="polite">No queued release.</div><div class="actions"><button id="checkReleaseSync" type="button" class="secondary">Check Release Status</button></div></section></div></form>

</main>
<script nonce="__NONCE__">
'use strict';
const vscode=acquireVsCodeApi();
function initProfile(profile){
const get=id=>document.getElementById((profile==='extension'?'':profile+'-')+id);
const send=message=>vscode.postMessage({...message,profile});
let folder='',busy=false,createdPr='',reviewReady=false,publishedRelease='',batchRunning=false;
function invalidateReview(){
 if(!reviewReady)return;
 reviewReady=false;get('reviewPanel').hidden=true;buttons();
 show('Inputs changed. Pull & Study Source again to refresh the review. No Destination files were changed.');
}
function show(message,state){get('syncStatus').textContent=String(message||'');get('syncStatus').dataset.state=state||'ready';}
function buttons(){
 get('createPr').disabled=busy||!folder;
 get('publishReviewed').disabled=busy||!reviewReady;
 get('pushBranchOnly').disabled=busy||!reviewReady;
 get('redoReview').disabled=busy;
 get('selectRepoB').disabled=busy;
 get('testSource').disabled=busy;get('testDestination').disabled=busy;
 for(const kind of ['Source','Destination']){
  const select=get(kind==='Source'?'sourceSavedRepos':'destinationSavedRepos');
  select.disabled=busy;
  get(kind==='Source'?'forgetSource':'forgetDestination').disabled=busy||!select.value;
 }
 get('openPr').disabled=busy||!createdPr;get('openPr').hidden=!createdPr;
 get('checkReleaseSync').disabled=busy;
 if(profile==='project'){get('batchStart').disabled=busy||!folder;get('batchStop').disabled=!batchRunning;get('brDevelopStart').disabled=busy||!folder;get('brDevelopStop').disabled=!batchRunning;}
 get('repoSyncForm').setAttribute('aria-busy',String(busy));
}
function consumeUrl(id){
 const field=get(id),raw=field.value.trim();
 // Strip a credential-bearing URL immediately; retain only credential-free URL.
 try{
  const u=new URL(raw);
  field.value=u.protocol==='https:'&&u.hostname==='github.com'&&!u.search&&!u.hash?'https://github.com'+u.pathname:'';
 }catch{field.value='';}
 return raw;
}
const connectionNode=kind=>get(kind==='Source'?'sourceConnection':'destinationConnection');
const repoField=kind=>get(kind==='Source'?'sourceUrl':'destinationRepo');
const savedSelect=kind=>get(kind==='Source'?'sourceSavedRepos':'destinationSavedRepos');
function showSavedRepos(kind,entries){
 const select=savedSelect(kind),preferred=repoField(kind).value.trim()||select.value;
 select.replaceChildren();
 const add=document.createElement('option');add.value='';add.textContent='+ Add another repository...';select.append(add);
 for(const row of Array.isArray(entries)?entries:[]){
  let uri=null;
  try{uri=new URL(String(row?.safeUrl||''));}catch{continue;}
  if(uri.protocol!=='https:'||uri.hostname!=='github.com'||uri.username||uri.password||uri.port||uri.search||uri.hash||uri.pathname.split('/').filter(Boolean).length!==2)continue;
  const option=document.createElement('option');option.value=row.safeUrl;
  option.textContent=String(row.repo||row.safeUrl)+(row.credentialSaved?' · PAT saved':' · PAT required');
  select.append(option);
 }
 select.value=[...select.options].some(item=>item.value===preferred)?preferred:'';
 buttons();
}
function selectSavedRepo(kind){
 invalidateReview();
 const selection=savedSelect(kind).value;
 repoField(kind).value=selection;
 if(selection)send({command:'selectSavedRepo',kind,url:selection});
 const node=connectionNode(kind);
 node.textContent=selection?'Saved repository selected · Test to verify permissions':'New connection · Enter GitHub URL and PAT';
 node.dataset.state='ready';
 buttons();
}
for(const kind of ['Source','Destination']){
 savedSelect(kind).addEventListener('change',()=>selectSavedRepo(kind));
 get(kind==='Source'?'forgetSource':'forgetDestination').addEventListener('click',()=>{
  if(busy||!savedSelect(kind).value)return;
  busy=true;buttons();
  send({command:'forgetRepoConnection',kind,url:savedSelect(kind).value});
 });
}
function testRepository(kind){
 if(busy)return;
 invalidateReview();
 const raw=consumeUrl(kind==='Source'?'sourceUrl':'destinationRepo');
 busy=true;buttons();
 const node=connectionNode(kind);node.textContent='Testing GitHub permissions…';node.dataset.state='ready';
 send({command:'testRepoConnection',kind,url:raw});
}
get('testSource').addEventListener('click',()=>testRepository('Source'));
get('testDestination').addEventListener('click',()=>testRepository('Destination'));
for(const id of ['sourceUrl','sourceBranch','sourcePrNumber','destinationRepo','copyScope','baseBranch'])
 get(id).addEventListener('input',invalidateReview);
for(const id of ['sourceUrl','destinationRepo'])get(id).addEventListener('input',()=>{
 const kind=id==='sourceUrl'?'Source':'Destination';
 const node=connectionNode(kind);node.textContent='Not tested';node.dataset.state='ready';
 const select=savedSelect(kind);const value=get(id).value.trim();
 select.value=[...select.options].some(item=>item.value===value)?value:'';buttons();
});
get('selectRepoB').addEventListener('click',()=>{invalidateReview();send({command:'selectRepoB'});});
get('repoSyncForm').addEventListener('submit',e=>{
 e.preventDefault();
 if(busy||!folder||!get('repoSyncForm').reportValidity())return;
 busy=true;createdPr='';reviewReady=false;get('reviewPanel').hidden=true;buttons();show('Refreshing and studying Source; a clean Destination base may be fast-forwarded.');
 send({command:'prepareSyncReview',sourceUrl:consumeUrl('sourceUrl'),sourceBranch:get('sourceBranch').value.trim(),sourcePrNumber:get('sourcePrNumber').value.trim(),destinationUrl:consumeUrl('destinationRepo'),copyScope:get('copyScope').value.trim()||'.',baseBranch:get('baseBranch').value.trim()});
});
function publishReviewed(branchOnly){
 if(busy||!reviewReady)return;
 const fields=branchOnly?['reviewBranch','reviewCommit']:['reviewBranch','reviewCommit','reviewTitle','reviewDescription'];
 if(!fields.every(id=>get(id).value.trim()&&get(id).reportValidity())){
  show(branchOnly?'Enter a branch and commit message before pushing.':'Enter a branch, commit message, PR title and PR description before publishing.','error');return;
 }
 busy=true;buttons();show('Confirm final publication in VS Code. Source SHA is pinned to your review.');
 send({command:'publishReviewedSync',branchOnly,branch:get('reviewBranch').value.trim(),
  commitMessage:get('reviewCommit').value.trim(),copilotContributed:get('copilotContributed').checked,prTitle:get('reviewTitle').value.trim(),
  prDescription:get('reviewDescription').value.trim()});
}
get('publishReviewed').addEventListener('click',()=>publishReviewed(false));
get('pushBranchOnly').addEventListener('click',()=>publishReviewed(true));
if(profile==='project'){
 get('batchStart').addEventListener('click',()=>{if(busy||!folder||!get('repoSyncForm').reportValidity())return;busy=true;batchRunning=true;invalidateReview();buttons();show('Discovering non-main branches…');send({command:'transferBranchBatch',sourceUrl:consumeUrl('sourceUrl'),destinationUrl:consumeUrl('destinationRepo'),copilotContributed:get('batchCopilot').checked});});
 get('batchStop').addEventListener('click',()=>{get('batchStop').disabled=true;send({command:'stopBranchBatch'});});
 get('batchOpenLogs').addEventListener('click',()=>send({command:'openBranchBatchLogs'}));
 get('batchRefreshLogs').addEventListener('click',()=>send({command:'getBranchBatchHistory'}));
 get('brDevelopStart').addEventListener('click',()=>{if(busy||!folder)return;const selection=get('brDevelopSelection').value.trim().toUpperCase();if(!/^(ALL|BR-[0-9]{1,6})$/.test(selection)){show('Enter a published BR number or ALL.','error');return;}busy=true;batchRunning=true;invalidateReview();buttons();get('brDevelopStatus').textContent='Loading published requirements and live Jira items…';get('brDevelopLog').textContent='';send({command:'developProjectBR',selection,sourceUrl:consumeUrl('sourceUrl'),destinationUrl:consumeUrl('destinationRepo')});});
 get('brDevelopStop').addEventListener('click',()=>send({command:'stopBranchBatch'}));
}
get('redoReview').addEventListener('click',()=>get('repoSyncForm').requestSubmit());
get('openPr').addEventListener('click',()=>{if(createdPr)send({command:'openCreatedPr'});});
get('checkReleaseSync').addEventListener('click',()=>send({command:'checkReleaseSync'}));
window.addEventListener('message',e=>{
 const data=e.data||{};
 if(data.type==='releaseQueueStatus'&&profile==='project')return;
 if(data.type!=='releaseQueueStatus'&&(data.profile||'extension')!==profile)return;
 if(data.type==='repoSyncSavedList')showSavedRepos(data.kind,data.entries);
 if(data.type==='repoSyncSaved'){
  const id=data.kind==='Source'?'sourceUrl':'destinationRepo';
  if(data.safeUrl){
   get(id).value=String(data.safeUrl);
   const select=savedSelect(data.kind);
   if([...select.options].some(item=>item.value===data.safeUrl))select.value=data.safeUrl;
  }
  const node=connectionNode(data.kind);
  node.textContent=data.credentialSaved
   ?'Saved · '+String(data.repo||'repository')+' · PAT available in VS Code SecretStorage'
   :'Saved · '+String(data.repo||'repository')+' · PAT required';
  // A saved credential is not proof of a currently live connection.
  node.dataset.state='ready';
 }
 if(data.type==='repoBSelected'){folder=String(data.folder||'');get('destinationLabel').textContent=folder||'No folder selected';buttons();}
 if(data.type==='repoSyncFolderUnavailable'){
  folder='';get('destinationLabel').textContent='Saved folder unavailable · choose again';
  buttons();show(data.message||'Previously selected folder is unavailable. Choose another folder.','error');
 }
 if(data.type==='repoSyncProgress')show(data.message||'Synchronising…');
 if(data.type==='brDevelopProgress'&&profile==='project'){get('brDevelopStatus').textContent=String(data.message||'');get('brDevelopLog').textContent=String(data.log||'');get('brDevelopLog').scrollTop=get('brDevelopLog').scrollHeight;}
 if(data.type==='brDevelopFinished'&&profile==='project'){batchRunning=false;busy=false;buttons();get('brDevelopStatus').textContent=String(data.message||'');show(data.message,data.success?'success':'error');}
 if(data.type==='branchBatchProgress'&&profile==='project'){get('batchProgress').textContent=data.message;show(data.message);}
 if(data.type==='branchBatchHistory'&&profile==='project'){
  const rows=get('batchRows');rows.replaceChildren();
  for(const row of Array.isArray(data.rows)?data.rows:[]){
   const item=document.createElement('tr');
   for(const value of [row.branch,row.status,row.stage,row.reason||'—']){
    const cell=document.createElement('td');cell.textContent=String(value||'');item.append(cell);
   }
   rows.append(item);
  }
  const log=get('batchLog');log.textContent=String(data.log||'No transfer logs yet.');log.scrollTop=log.scrollHeight;
  get('batchLogContext').textContent=String(data.context||'');
 }
 if(data.type==='branchBatchFinished'&&profile==='project'){batchRunning=false;busy=false;buttons();get('batchProgress').textContent=data.message;show(data.message,data.success?'success':'error');}
 if(data.type==='sourceReviewReady'){
  busy=false;reviewReady=true;createdPr='';get('reviewPanel').hidden=false;
  const review=data.review||{};
  get('reviewBranch').value=review.branch||'';
  get('copilotContributed').checked=review.copilotContributed===true;
  get('reviewCommit').value=review.commitMessage||'';
  get('reviewTitle').value=review.prTitle||'';
  get('reviewDescription').value=review.prDescription||'';
  const analysis=review.sourceCode||{};
  get('sourceAnalysis').textContent='Source: '+String(review.sourceRepo||'')+' / '+String(review.sourceBranch||'')+
   ' @ '+String(review.sourceSha||'').slice(0,12)+'\\nFiles inspected: '+String(review.fileCount||0)+
   '\\nSource files: '+(analysis.keyFiles||[]).slice(0,8).join(', ')+
   '\\nSymbols inspected: '+(analysis.symbols||[]).slice(0,8).map(x=>x.name).join(', ')+
   '\\nDependencies: '+(analysis.dependencies||[]).slice(0,12).join(', ')+
   '\\nExcluded from copy: .github/ and GitHub Action manifests.'+
   '\\nExcluded commit paths: '+(review.excludedSourceCommitFiles||[]).slice(0,8).join(', ')+
   '\\nDestination base: '+String(review.base||'');
  get('sourceAnalysis').textContent += '\\nSource folder A: '+(review.sourceFolder||'')+'\\nDestination folder B: '+(review.destinationFolder||'')+'\\nLocal deletions: '+(review.deletedSourceFiles||[]).length;
  if(review.mirrorMode)get('sourceAnalysis').textContent += '\\nMirror A → B: '+(review.mirrorDeletes||[]).length+' tracked paths to remove or replace in B\\n'+(review.mirrorDeletes||[]).slice(0,30).join('\\n');
  get('sourceAnalysis').textContent +=
   '\\nCopied code version: '+String(review.codeVersion||'Not declared')+
   '\\nReviewed release: '+String(review.release?.tag||'None published')+
   '\\nRelease assets to include: '+String(review.release?.assets?.length||0)+
   (review.sourceReleasePaths?.length?'\\nVerified Folder A release files: '+review.sourceReleasePaths.join(', '):'')+
   (review.release?.assets?.length?' ('+review.release.assets.slice(0,8).map(a=>a.name).join(', ')+')':'')+
   (review.release?.skippedAssetCount?'\\nSkipped oversized or unsupported assets: '+review.release.skippedAssetCount:'')+
   (review.releaseNotice?'\\n'+review.releaseNotice:'')+
   (review.release?.targetCommitish&&review.release.targetCommitish!==review.sourceSha
    ?'\\nNote: latest release targets a different commit; both revisions will be recorded.':'');
  buttons();show('Source study completed. Folder A is pinned to the reviewed commit until Pull & Study Again. Inspect A before publishing.','success');
 }
 if(data.type==='repoConnectionResult'){
  const id=data.kind==='Source'?'sourceUrl':'destinationRepo',node=connectionNode(data.kind);
  if(data.safeUrl){
   get(id).value=String(data.safeUrl);
   const select=savedSelect(data.kind);
   if([...select.options].some(item=>item.value===data.safeUrl))select.value=data.safeUrl;
  }
  node.textContent=String(data.message||'Connection test finished.');node.dataset.state=data.success?'success':'error';
  if(!data.duringSync){busy=false;buttons();}
 }
 if(data.type==='repoSyncForgot'){
  const kind=data.kind,field=repoField(kind);
  if(field.value===data.safeUrl){field.value='';savedSelect(kind).value='';}
  const node=connectionNode(kind);node.textContent='Saved connection forgotten';node.dataset.state='ready';
 }
 if(data.type==='repoSyncForgetResult'){
  busy=false;buttons();show(data.message||'Saved connection action finished.',data.success?'success':'ready');
 }
 if(data.type==='releaseQueueStatus'){const items=(Array.isArray(data.items)?data.items:[]).filter(x=>x.status!=='closed-unmerged');get('releaseQueueStatus').textContent=items.length?items.slice(-10).map(x=>x.destination+' #'+x.prNumber+' · '+x.tag+' · '+x.status+(x.detail?' — '+x.detail:'')+(x.url?' — '+x.url:'')).join('\\n'):'No queued release.';}
 if(data.type==='repoSyncResult'){busy=false;createdPr=data.success?String(data.prUrl||''):'';if(data.success||data.reviewInvalidated){reviewReady=false;get('reviewPanel').hidden=true;}buttons();show(data.message||'Sync finished.',data.success?'success':'error');}
});
buttons();
send({command:'getRepoSyncSaved'});
}
initProfile('extension');initProfile('library');initProfile('project');
</script></body></html>`;
 const form=html.match(/<form id="repoSyncForm">[\s\S]*?<\/form>/)?.[0];
 if(!form)throw Error('Workspace sync form is unavailable.');
 const library=form.replace(/\b(id|for)="([^"]+)"/g,(_match,attr,id)=>attr+'="library-'+id+'"');
 const project=form.replace(/\b(id|for)="([^"]+)"/g,(_match,attr,id)=>attr+'="project-'+id+'"').replace('id="project-releaseQueueCard"','id="project-releaseQueueCard" hidden').replace('</div></form>','<section class="card full"><h2>Transfer all branches (exclude main)</h2><p class="muted">Copies each complete eligible tracked tree into its own destination branch with a new destination-native commit. Source remains read-only; main is never pushed. Protected files remain untouched. No merge, install or project test.</p><label><input type="checkbox" id="project-batchCopilot"> Confirm Copilot contributed to code on all transferred branches</label><div class="actions"><button id="project-batchStart" type="button">Transfer All Branches / Resume</button><button id="project-batchStop" type="button" class="secondary" disabled>Stop</button></div><div id="project-batchProgress" class="status" role="status" aria-live="polite">Not started.</div><h3>Branch transfer results</h3><p id="project-batchLogContext" class="muted"></p><div style="overflow:auto;max-height:420px"><table style="width:100%;border-collapse:collapse;text-align:left;overflow-wrap:anywhere"><thead><tr><th>Branch</th><th>Status</th><th>Stage</th><th>Failure reason</th></tr></thead><tbody id="project-batchRows"></tbody></table></div><h3>Transfer logs</h3><div class="actions"><button id="project-batchOpenLogs" type="button" class="secondary">Open Logs</button><button id="project-batchRefreshLogs" type="button" class="secondary">Refresh Logs</button></div><pre id="project-batchLog" class="status" style="max-height:340px;overflow:auto">No transfer logs yet.</pre></section><section class="card full"><h2>Study BR &amp; Jira / Develop Destination</h2><p class="muted">Study the active project&#39;s approved BR, live mapped Jira items and existing source/destination code. Update only the destination BR branch, commit and create or reuse a PR into development. No automatic merge, project tests, dependency installation or source writes.</p><label for="project-brDevelopSelection">Published BR number or ALL</label><input id="project-brDevelopSelection" type="text" placeholder="BR-001 or ALL" maxlength="16"><div class="actions"><button id="project-brDevelopStart" type="button">Study BR &amp; Jira / Develop &amp; Create PR</button><button id="project-brDevelopStop" type="button" class="secondary" disabled>Stop</button></div><div id="project-brDevelopStatus" role="status" class="status" aria-live="polite">Not started.</div><pre id="project-brDevelopLog" class="status" style="max-height:420px;overflow:auto;white-space:pre-wrap"></pre></section></div></form>');
 const profiles=html.replace(form,'<section class="sync-profile"><h2>ATGV Extension</h2>'+form+'</section><section class="sync-profile"><h2>SDLC Library</h2>'+library+'</section><section class="sync-profile"><h2>Project Repository</h2>'+project+'</section>');
 return profiles.replaceAll('__CSP__',escapeHtml(csp).replaceAll('&#39;',"'")).replaceAll('__NONCE__',escapeHtml(nonce)).replaceAll('__VERSION__',escapeHtml(version));
}
function open(vscode,{version='0.0.0',onLog=()=>{},secrets=null,preferences=null,workspaceRoot='',sharedCredential=async()=>'',describePr=async()=>'',planSync=async()=>null,loadProjectRequirements=async()=>{throw Error('Open an ATGV project and connect Jira first.');},developProjectCode=async()=>{throw Error('AI development is unavailable.');},testConnection=repoCredentials.verifyConnection,onWorkflowEvent=async()=>null}={}){
 if(panel){panel.reveal();return panel;}
 const current=vscode.window.createWebviewPanel('atgvAssist.workspace','ATGV: Workspace',vscode.ViewColumn.One,{enableScripts:true,retainContextWhenHidden:true});
 panel=current;
 let busy=false;
 const broadcast=async data=>{if(panel===current)await current.webview.postMessage(data);};
 releasePanelPost=broadcast;
 current.onDidDispose(()=>{if(panel===current){panel=null;releasePanelPost=null;}});
 function createProfile(profile){
 const urlKeys=Object.fromEntries(Object.entries(SAVED_URL_KEYS).map(([kind,key])=>[kind,profileKey(key,profile)]));
 const listKeys=Object.fromEntries(Object.entries(SAVED_LIST_KEYS).map(([kind,key])=>[kind,profileKey(key,profile)]));
 const folderKey=profileKey(SAVED_FOLDER_KEY,profile);
 let selectedFolder='',createdPr='',pendingReview=null,batchController=null,batchHistory=null;
 const batchHistoryKey=(source,destination)=>'atgvAssist.branchBatch.'+crypto.createHash('sha256').update(source.name.toLowerCase()+'|'+destination.name.toLowerCase()+'|'+selectedFolder).digest('hex');
 function savedBatchHistory(){
  const source=safeStoredRepo(preferences?.get?.(urlKeys.Source,''));
  const destination=safeStoredRepo(preferences?.get?.(urlKeys.Destination,''));
  if(!source||!destination||!selectedFolder)return null;
  const key=batchHistoryKey(source,destination);
  return {key,context:source.name+' → '+destination.name,rows:preferences?.get?.(key+'.display',preferences?.get?.(key,{}))||{},lines:preferences?.get?.(key+'.logs',[])||[]};
 }
 function historyText(history){
  if(!history)return {context:'',rows:[],log:'No transfer logs yet.'};
  const rows=Object.entries(history.rows||{}).filter(([branch])=>branch.toLowerCase()!=='main').map(([branch,row])=>({branch,status:row?.status||'Queued',stage:row?.stage||'',reason:row?.reason||''}));
  return {context:history.context,rows,log:history.lines.join('\n')};
 }
 async function showBatchHistory(){if(profile==='project')await post({type:'branchBatchHistory',...historyText(batchHistory||savedBatchHistory())});}
 async function appendBatchLog(history,entry){
  const line=new Date().toISOString()+' ['+(entry.level||'INFO')+'] '+(entry.branch?entry.branch+' · ':'')+(entry.stage?entry.stage+' · ':'')+entry.message;
  history.lines.push(line);
  // Keep the latest 1000 entries, with a total bound of 1 MiB.
  while(history.lines.length>1000||history.lines.join('\n').length>1024*1024)history.lines.shift();
  await preferences?.update?.(history.key+'.logs',history.lines.slice());
  await showBatchHistory();
 }
 async function eligibleFolder(candidate){
  if(typeof candidate!=='string'||!path.isAbsolute(candidate))return '';
  const stat=await fs.lstat(candidate).catch(error=>error.code==='ENOENT'?null:Promise.reject(error));
  if(!stat?.isDirectory()||stat.isSymbolicLink())return '';
  const resolved=await fs.realpath(candidate);
  if(workspaceRoot){
   const workspace=await fs.realpath(workspaceRoot).catch(()=>null);
   if(workspace&&(resolved===workspace||resolved.startsWith(workspace+path.sep)||
     workspace.startsWith(resolved+path.sep)))return '';
  }
  return resolved;
 }
 async function restoreSelectedFolder(){
  const stored=preferences?.get?.(folderKey,'');
  if(!stored)return;
  const resolved=await eligibleFolder(stored);
  if(!resolved){
   await post({type:'repoSyncFolderUnavailable',message:'Saved Destination folder is missing, invalid or overlaps ATGV. Choose a new folder.'});
   return;
  }
  selectedFolder=resolved;
  await post({type:'repoBSelected',folder:selectedFolder});
 }
 async function rememberSelectedFolder(folder){
  if(preferences?.update)await preferences.update(folderKey,folder);
 }
 const patKey=(kind,repo)=>'atgvAssist.repoSync.'+kind+'.'+crypto.createHash('sha256').update(repo.name.toLowerCase()).digest('hex');
 function knownRepos(kind){
  const previous=preferences?.get?.(urlKeys[kind],'');
  const raw=preferences?.get?.(listKeys[kind],[]);
  const values=[...(Array.isArray(raw)?raw:[]),previous,...(kind==='Source'&&profile==='library'&&preferences?.get?.(listKeys[kind],null)===null?[LIBRARY_SOURCE]:[])];
  const unique=[],seen=new Set();
  for(const value of values){
   const repo=safeStoredRepo(value);
   if(!repo||seen.has(repo.name.toLowerCase()))continue;
   unique.push(repo);seen.add(repo.name.toLowerCase());
   if(unique.length>=MAX_SAVED_REPOS)break;
  }
  return unique;
 }
 async function postSavedRepos(kind){
  const entries=[];
  for(const repo of knownRepos(kind)){
   entries.push({safeUrl:repo.webUrl,repo:repo.name,credentialSaved:!!(await secrets?.get?.(patKey(kind,repo))||await sharedCredential())});
  }
  await post({type:'repoSyncSavedList',kind,entries});
 }
 async function rememberRepo(kind,repo){
  // GlobalState stores URL metadata only; tokens remain independently in SecretStorage.
  if(!preferences?.update)return;
  const list=[repo,...knownRepos(kind).filter(item=>item.name.toLowerCase()!==repo.name.toLowerCase())].slice(0,MAX_SAVED_REPOS);
  await preferences.update(listKeys[kind],list.map(item=>item.webUrl));
  await preferences.update(urlKeys[kind],repo.webUrl);
  await postSavedRepos(kind);
 }
 async function restoreRepos(){
  for(const kind of ['Source','Destination']){
   await postSavedRepos(kind);
   const repo=safeStoredRepo(preferences?.get?.(urlKeys[kind],''))||(kind==='Source'&&profile==='library'&&preferences?.get?.(listKeys[kind],null)===null?safeStoredRepo(LIBRARY_SOURCE):null);
   if(!repo)continue;
   const credentialSaved=!!(await secrets?.get?.(patKey(kind,repo))||await sharedCredential());
   await post({type:'repoSyncSaved',kind,safeUrl:repo.webUrl,repo:repo.name,credentialSaved});
  }
 }
 async function forgetRepo(kind,input){
  if(!['Source','Destination'].includes(kind))throw Error('Unknown saved connection type.');
  const repo=safeStoredRepo(input);
  if(!repo||!knownRepos(kind).some(item=>item.name.toLowerCase()===repo.name.toLowerCase()))
   throw Error('Saved repository was not found.');
  if(!secrets?.delete||!preferences?.update)
   throw Error('SecretStorage deletion and VS Code globalState are required to forget a repository.');
  // Fail closed on secret deletion; never pretend a saved credential was forgotten.
  const usedElsewhere=PROFILES.filter(other=>other!==profile).some(other=>{
   const otherList=preferences?.get?.(profileKey(SAVED_LIST_KEYS[kind],other),[]);
   const otherLast=preferences?.get?.(profileKey(SAVED_URL_KEYS[kind],other),'');
   return [...(Array.isArray(otherList)?otherList:[]),otherLast].some(value=>safeStoredRepo(value)?.name.toLowerCase()===repo.name.toLowerCase());
  });
  if(!usedElsewhere)await secrets.delete(patKey(kind,repo));
  const remaining=knownRepos(kind).filter(item=>item.name.toLowerCase()!==repo.name.toLowerCase());
  await preferences.update(listKeys[kind],remaining.map(item=>item.webUrl));
  const last=preferences?.get?.(urlKeys[kind],'');
  if(safeStoredRepo(last)?.name.toLowerCase()===repo.name.toLowerCase())
   await preferences.update(urlKeys[kind],remaining[0]?.webUrl||'');
  await postSavedRepos(kind);
  await post({type:'repoSyncForgot',kind,safeUrl:repo.webUrl});
 }
 async function readPat(kind,repo){
  if(!secrets?.get||!secrets?.store)throw Error('VS Code SecretStorage is required to protect GitHub PATs.');
  const key=patKey(kind,repo),saved=repo.token?null:await secrets.get(key);
  let token=repo.token||saved;
  if(!token){
   const shared=await sharedCredential();
   if(shared)return {key,token:shared,save:false,shared:true};
  }
  if(!token){
   token=await vscode.window.showInputBox({title:'GitHub '+kind+' PAT',prompt:'Enter the PAT for '+repo.name+'. ATGV stores it encrypted only after a successful access test.',password:true,ignoreFocusOut:true,validateInput:value=>value&&value.trim().length>=20?null:'Enter a PAT of at least 20 characters.'});
   if(!token)throw Error(kind+' PAT entry was cancelled. Nothing was copied.');
  }
  return {key,token:String(token).trim(),save:!saved||!!repo.token};
 }
 async function verifiedPat(kind,repo){
  let credentials=await readPat(kind,repo);
  let access;
  try{access=await testConnection(repo,credentials.token,kind);}
  catch(error){
   if(!credentials.shared&&kind!=='Destination')throw error;
   // A shared or saved destination account may lack access to a particular repository. Only accept
   // an explicitly entered alternative, and verify it before storing it.
   const token=await vscode.window.showInputBox({title:'GitHub '+kind+' repository credential',prompt:'The GitHub credential could not verify access to '+repo.name+'. Enter a replacement repository-specific PAT, or cancel.',password:true,ignoreFocusOut:true,validateInput:value=>value&&value.trim().length>=20?null:'Enter a PAT of at least 20 characters.'});
   if(!token)throw error;
   credentials={key:credentials.key,token:String(token).trim(),save:true,shared:false};
   access=await testConnection(repo,credentials.token,kind);
  }
  if(credentials.save)await secrets.store(credentials.key,credentials.token);
  return {...credentials,access};
 }
 const post=async data=>broadcast({...data,profile});
 const sanitize=(error,tokens=[])=>{
  let message=String(error?.message||error);
  for(const token of tokens)if(token)message=message.split(token).join('[REDACTED]');
  return message.slice(0,550);
 };
 return async message=>{
  if(!message||typeof message.command!=='string')return;
  if(message.command==='getBranchBatchHistory'){if(profile==='project')await showBatchHistory();return;}
  if(message.command==='openBranchBatchLogs'){
   if(profile!=='project')return;
   const h=historyText(batchHistory||savedBatchHistory());
   try{
    const content=h.context+'\n\n'+h.rows.map(row=>row.branch+' | '+row.status+' | '+row.stage+(row.reason?' | '+row.reason:'')).join('\n')+'\n\n'+h.log;
    const document=await vscode.workspace.openTextDocument({language:'plaintext',content});
    await vscode.window.showTextDocument(document,{preview:false});
   }catch(error){await vscode.window.showErrorMessage('Unable to open branch transfer logs: '+sanitize(error));}
   return;
  }
  if(message.command==='stopBranchBatch'){if(profile==='project')batchController?.abort();return;}
  if(message.command==='developProjectBR'){
   if(profile!=='project')return;
   if(busy){await post({type:'brDevelopFinished',success:false,message:'Another repository operation is running.'});return;}
   busy=true;pendingReview=null;batchController=new AbortController();
   let source,destination,sourcePat='',destPat='',historyKey='',lines=[];
   const progress=async message=>{
    const safe=branchBatch.redact(message,[sourcePat,destPat,source?.token,destination?.token]);
    lines.push(new Date().toISOString()+' '+safe);while(lines.length>1000||lines.join('\n').length>1024*1024)lines.shift();
    if(historyKey)await preferences?.update?.(historyKey,lines.slice());
    onLog('Project BR development: '+safe);
    await post({type:'brDevelopProgress',message:safe,log:lines.join('\n')});
   };
   try{
    if(!selectedFolder||!await eligibleFolder(selectedFolder))throw Error('Select a valid external Workspace folder.');
    const selection=String(message.selection||'').toUpperCase();
    if(!/^(ALL|BR-\d{1,6})$/.test(selection))throw Error('Enter a published BR number or ALL.');
    source=repoCredentials.parseCredentialUrl(message.sourceUrl);destination=repoCredentials.parseCredentialUrl(message.destinationUrl);
    if(source.name.toLowerCase()===destination.name.toLowerCase())throw Error('Source and destination must differ.');
    let distribution=false;try{releasePublisher.pairFor(source,destination);distribution=true;}catch{}
    if(distribution)throw Error('Use the official distribution profiles for this repository pair.');
    if(!preferences?.update)throw Error('Persistent Workspace storage is required.');
    const confirmed=await vscode.window.showWarningMessage('Study '+selection+' from the active ATGV project and send eligible requirements and code to the configured AI? Commit reviewed-by-PR changes to '+destination.name+' BR branches only. No tests, source writes or automatic merge.',{modal:true},'Develop & Create PR');
    if(confirmed!=='Develop & Create PR')throw Error('Cancelled. No changes made.');
    sourcePat=(await verifiedPat('Source',source)).token;destPat=(await verifiedPat('Destination',destination)).token;
    await rememberRepo('Source',source);await rememberRepo('Destination',destination);
    historyKey=batchHistoryKey(source,destination)+'.brDevelopment.logs';lines=[...(preferences.get(historyKey,[])||[])];
    const project=await loadProjectRequirements({selection,source:source.name,destination:destination.name,signal:batchController.signal});
    await progress('Loaded '+project.ids.length+' published BRs in '+project.projectKey+'.');
    const result=await brDevelopment.run({source,destination,sourcePat,destPat,folder:selectedFolder,ids:project.ids,readRequirement:project.read,generate:developProjectCode,signal:batchController.signal,progress});
    await progress(result.message);await post({type:'brDevelopFinished',success:!result.failed&&!result.stopped,message:result.message});
   }catch(error){const reason=branchBatch.redact(error,[sourcePat,destPat,source?.token,destination?.token]);try{await progress('ERROR: '+reason);}catch{}await post({type:'brDevelopFinished',success:false,message:reason});}
   finally{batchController=null;busy=false;}
   return;
  }
  if(message.command==='transferBranchBatch'){
   if(profile!=='project')return;
   if(busy){await post({type:'branchBatchFinished',success:false,message:'A repository operation is already running.'});return;}
   busy=true;pendingReview=null;batchHistory=null;batchController=new AbortController();
   let source=null,destination=null,sourcePat='',destPat='';
   try{
    if(!selectedFolder||!await eligibleFolder(selectedFolder))throw Error('Select a valid external Workspace folder.');
    source=repoCredentials.parseCredentialUrl(message.sourceUrl);
    destination=repoCredentials.parseCredentialUrl(message.destinationUrl);
    if(source.name.toLowerCase()===destination.name.toLowerCase())throw Error('Source and destination must be different repositories.');
    let distribution=false;try{releasePublisher.pairFor(source,destination);distribution=true;}catch{}
    if(distribution)throw Error('Use the official release distribution profiles for this repository pair.');
    const approved=await vscode.window.showWarningMessage('Transfer all non-main branches from '+source.name+' to '+destination.name+'? Entire eligible source trees replace eligible destination files, including removal of obsolete files. Protected files and destination main are untouched. No source writes or merges.',{modal:true},'Transfer All Branches');
    if(approved!=='Transfer All Branches')throw Error('Cancelled. No changes made.');
    if(!preferences?.update)throw Error('Persistent Workspace storage is unavailable; cannot save branch checkpoints.');
    const key=batchHistoryKey(source,destination);
    batchHistory={key,context:source.name+' → '+destination.name,rows:preferences.get(key+'.display',preferences.get(key,{}))||{},lines:[...(preferences.get(key+'.logs',[])||[])]};
    await appendBatchLog(batchHistory,{message:'Starting / resuming transfer. main excluded.'});
    await appendBatchLog(batchHistory,{stage:'Source connection',message:'Verifying source read credentials.'});
    sourcePat=(await verifiedPat('Source',source)).token;await rememberRepo('Source',source);
    await appendBatchLog(batchHistory,{stage:'Destination connection',message:'Verifying destination write credentials.'});
    destPat=(await verifiedPat('Destination',destination)).token;await rememberRepo('Destination',destination);
    const checkpoint=preferences.get(key,{});
    const result=await branchBatch.transferAll({sourceUrl:source.url,destinationUrl:destination.url,sourcePat,destPat,folder:selectedFolder,checkpoint,save:rows=>preferences.update(key,rows),signal:batchController.signal,copilotContributed:message.copilotContributed===true,onProgress:async message=>{onLog('Branch transfer: '+message);await appendBatchLog(batchHistory,{message});await post({type:'branchBatchProgress',message});},
     onRows:async rows=>{batchHistory.rows=rows;await preferences.update(key+'.display',rows);await showBatchHistory();},
     onDiagnostic:async entry=>{await appendBatchLog(batchHistory,entry);}});
    await appendBatchLog(batchHistory,{level:result.failed?'ERROR':'INFO',message:result.message});
    await post({type:'branchBatchFinished',success:!result.failed&&!result.stopped,message:result.message});
   }catch(error){const reason=branchBatch.redact(error,[sourcePat,destPat,source?.token,destination?.token]);onLog('Branch batch: '+reason);if(batchHistory)try{await appendBatchLog(batchHistory,{level:'ERROR',stage:'Transfer aborted',message:reason});}catch(logError){onLog('Unable to persist branch transfer log: '+sanitize(logError));}await post({type:'branchBatchFinished',success:false,message:reason});}
   finally{batchController=null;batchHistory=null;busy=false;}
   return;
  }
  if(message.command==='getRepoSyncSaved'){
   try{await restoreRepos();await restoreSelectedFolder();await showBatchHistory();await post({type:'releaseQueueStatus',items:releaseQueue?.rows()||[]});}
   catch(error){onLog('Repo Sync saved connection and folder restore: '+sanitize(error));}
   return;
  }
  if(message.command==='selectSavedRepo'){
   if(busy)return;
   const kind=message.kind,repo=safeStoredRepo(message.url);
   if(['Source','Destination'].includes(kind)&&repo&&knownRepos(kind).some(item=>item.name.toLowerCase()===repo.name.toLowerCase())){
    pendingReview=null;
    await preferences?.update?.(urlKeys[kind],repo.webUrl);
    await showBatchHistory();
   }
   return;
  }
  if(message.command==='forgetRepoConnection'){
   const kind=message.kind;let repo=null;
   if(busy){await post({type:'repoSyncForgetResult',kind,success:false,message:'A repository operation is already running.'});return;}
   busy=true;
   try{
    repo=safeStoredRepo(message.url);
    if(!repo)throw Error('Select a saved repository to forget.');
    const confirmed=await vscode.window.showWarningMessage('Forget the saved '+kind+' connection for '+repo.name+'? The stored PAT for this role will be deleted.',{modal:true},'Forget Connection');
    if(confirmed!=='Forget Connection'){
     await post({type:'repoSyncForgetResult',kind,success:false,message:'Cancelled. Saved connection unchanged.'});
     return;
    }
    await forgetRepo(kind,repo.webUrl);
    await post({type:'repoSyncForgetResult',kind,success:true,message:'Saved '+kind+' connection forgotten.'});
   }catch(error){
    await post({type:'repoSyncForgetResult',kind,success:false,message:sanitize(error,[repo?.token])});
   }finally{busy=false;}
   return;
  }
  if(message.command==='selectRepoB'){
   if(busy){await post({type:'repoSyncResult',success:false,message:'A repository operation is already running.'});return;}
   busy=true;
   try{
    const picked=await vscode.window.showOpenDialog({canSelectFolders:true,canSelectFiles:false,canSelectMany:false,openLabel:'Select Workspace parent',title:'ATGV Workspace: Choose parent folder for A and B'});
    if(picked?.[0]){
     const resolved=await eligibleFolder(picked[0].fsPath);
     if(!resolved)throw Error('Choose an existing real folder outside ATGV workspace; symbolic links are not supported.');
     selectedFolder=resolved;pendingReview=null;
     await rememberSelectedFolder(selectedFolder);
     await post({type:'repoBSelected',folder:selectedFolder});
     await showBatchHistory();
    }
   }catch(error){await post({type:'repoSyncResult',success:false,message:sanitize(error)});}
   finally{busy=false;}
   return;
  }
  if(message.command==='openCreatedPr'){if(createdPr)await vscode.env.openExternal(vscode.Uri.parse(createdPr));return;}
  if(message.command==='checkReleaseSync'){
   if(profile==='project')return;
   try{
    if(!releaseQueue)throw Error('Automatic release service is unavailable.');
    await releaseQueue.tick();
    await post({type:'releaseQueueStatus',items:releaseQueue.rows()});
   }catch(error){await post({type:'releaseQueueStatus',items:[{destination:'Release service',prNumber:'',tag:'',status:'retry',detail:sanitize(error)}]});}
   return;
  }
  if(message.command==='testRepoConnection'){
   const kind=message.kind;
   if(busy){await post({type:'repoConnectionResult',kind,success:false,message:'A repository operation is already running.'});return;}
   busy=true;let parsed=null,token='';
   try{
    if(!['Source','Destination'].includes(kind))throw Error('Select Source or Destination.');
    parsed=repoCredentials.parseCredentialUrl(message.url);
    pendingReview=null;
    const credentials=await verifiedPat(kind,parsed);token=credentials.token;
    await rememberRepo(kind,parsed);
    await post({type:'repoConnectionResult',kind,success:true,safeUrl:parsed.webUrl,message:'Connected · '+parsed.name+' · '+(kind==='Source'?'read':'write')+' access verified'});
   }catch(error){
    const reason=sanitize(error,[token,parsed?.token]);onLog('Repo '+String(kind||'')+' connection test: '+reason);
    await post({type:'repoConnectionResult',kind,success:false,safeUrl:parsed?.webUrl||'',message:reason});
   }finally{busy=false;}
   return;
  }
  const isPrepare=message.command==='prepareSyncReview';
  const isPublish=message.command==='publishReviewedSync';
  const branchOnly=isPublish&&message.branchOnly===true;
  if(message.command==='createSyncPr'){await post({type:'repoSyncResult',success:false,message:'Pull & Study Source before pushing to development.'});return;}
  if(!isPrepare&&!isPublish)return;
  if(busy){await post({type:'repoSyncResult',success:false,message:'A repository operation is already running.'});return;}
  busy=true;createdPr='';
  if(isPrepare)pendingReview=null;
  let sourcePat='',destPat='',source=null,destination=null;
  let workflowJobId=null,workflowFailure=null;
  try{
   if(!selectedFolder)throw Error('Choose a Destination Git folder outside ATGV workspace first.');
   if(isPublish&&(!pendingReview||pendingReview.folder!==selectedFolder))
    throw Error('Pull & Study Source before publishing. The destination folder or source review changed.');
   const input=isPublish?pendingReview.input:message;
   source=repoCredentials.parseCredentialUrl(input.sourceUrl);
   destination=repoCredentials.parseCredentialUrl(input.destinationUrl);
   const scope=repoSync.scopeName(input.copyScope||'.');
   const sourceBranch=input.sourceBranch?repoSync.baseName(input.sourceBranch):'';
   const sourcePrNumber=input.sourcePrNumber?String(input.sourcePrNumber).trim():'';
   if(sourcePrNumber&&(!/^[1-9][0-9]*$/.test(sourcePrNumber)||Number(sourcePrNumber)>1000000000))
    throw Error('Enter a valid positive source PR number.');
   const base=input.baseBranch?repoSync.baseName(input.baseBranch):'';
   const matchSourceBranch=profile==='project';
   if(isPublish&&message.branch!==pendingReview.review.branch)throw Error(matchSourceBranch?'ATGV: Workspace must push to the reviewed source branch. Pull & Study Again.':'ATGV: Workspace always pushes to development. Pull & Study Again.');
   const reviewed=isPublish?{...pendingReview.review,branch:pendingReview.review.branch,copilotContributed:message.copilotContributed===true||pendingReview.review.copilotContributed===true,
    commitMessage:message.commitMessage,prTitle:message.prTitle,
    prDescription:message.prDescription}:null;
   if(reviewed)repoSync.validateReviewPresentation(reviewed,reviewed.sourceSha,{branchOnly});
   let distribution=false;try{releasePublisher.pairFor(source,destination);distribution=true;}catch{}
   if(profile==='project'&&distribution)throw Error('Use the ATGV Extension or SDLC Library section for official release distribution.');
   const confirmAction=branchOnly?'Push Branch Only':isPublish?'Publish Reviewed PR':'Create Sync PR';
   const response=isPrepare?'Prepare Source Review':await vscode.window.showWarningMessage(
    'Source: '+source.name+' ('+(sourcePrNumber?'PR #'+sourcePrNumber:sourceBranch||'GitHub default branch (auto)')+')\nDestination: '+destination.name+' in '+selectedFolder+
    '\nScope: '+scope+'\nPush branch: '+(reviewed?.branch||'development')+'\nInitial base / optional PR target: '+(base||'GitHub default branch')+
    (branchOnly?'\n\nCommit and push the reviewed changes to '+reviewed.branch+' without creating a pull request?':
     isPublish?'\n\nPush reviewed changes to '+reviewed.branch+' and create or reuse the pull request?':'\n\nVerify both PATs and prepare the reviewed development push?'),
    {modal:true,detail:distribution&&!branchOnly?'Includes the latest matching stable release in the same PR and authorizes automatic verified release publication after merge.':''},confirmAction);
   if(response!==(isPrepare?'Prepare Source Review':confirmAction)){
    await post({type:'repoSyncResult',success:false,message:'Cancelled. No files were changed.'});return;
   }
   try{
    // Source and destination fingerprints only; credentials and URLs are never
    // written to the persistent Workflow Jobs journal.
    const inputHash=crypto.createHash('sha256').update(JSON.stringify({
     source:source.name,destination:destination.name,scope,sourceBranch,sourcePrNumber,base,prepare:isPrepare,branchOnly
    })).digest('hex');
    workflowJobId=await onWorkflowEvent({type:'begin',
     command:isPrepare?'workspacePrepareSync':'workspacePublishSync',inputHash})||null;
   }catch(error){onLog('ATGV Workspace journal unavailable: '+String(error.message||error).slice(0,160));}
   await post({type:'repoSyncProgress',message:'Testing both GitHub PAT permissions…'});
   const sourceCredentials=await verifiedPat('Source',source);sourcePat=sourceCredentials.token;
   await rememberRepo('Source',source);
   await post({type:'repoConnectionResult',kind:'Source',duringSync:true,success:true,safeUrl:source.webUrl,message:'Connected · '+source.name+' · read access verified'});
   const destinationCredentials=await verifiedPat('Destination',destination);destPat=destinationCredentials.token;
   await rememberRepo('Destination',destination);
   await post({type:'repoConnectionResult',kind:'Destination',duringSync:true,success:true,safeUrl:destination.webUrl,message:'Connected · '+destination.name+' · write access verified'});
   const checkout=await persistentCheckouts(selectedFolder);
   await post({type:'repoSyncProgress',message:'Source A: '+checkout.A+' · Destination B: '+checkout.B});
   let outcome;
   try{outcome=await repoSync.sync({
    sourceUrl:source.url,sourceBranch,sourcePrNumber,destinationFolder:checkout.B,sourceFolder:checkout.A,copyScope:scope,baseBranch:base,
    sourcePat,destPat,workspaceRoot,destinationUrl:destination.url,
    planSync,describePr,previewOnly:isPrepare,approvedReview:reviewed,branchOnly,fixedDevelopment:true,matchSourceBranch,
    approveSourceDeletions:async files=>await vscode.window.showWarningMessage('Remove '+files.length+' obsolete tracked paths from B to match A and refresh managed release files?\n\n'+files.slice(0,40).join('\n')+(files.length>40?'\n… '+(files.length-40)+' more':''),{modal:true,detail:'Only listed tracked paths in B will be removed on the publication branch. Protected paths and local untracked files are retained.'},'Apply Source Deletions')==='Apply Source Deletions',
    onProgress:async event=>{
     await post({type:'repoSyncProgress',stage:event.stage,message:event.message});
     if(workflowJobId)try{await onWorkflowEvent({type:'stage',jobId:workflowJobId,stage:event.stage||'processing'});}
      catch(error){onLog('ATGV Workspace stage journal: '+String(error.message||error).slice(0,160));}
    }
   });}catch(error){throw Error(String(error.message||error)+' Checkouts retained: '+checkout.A+' and '+checkout.B);}
   if(isPrepare){
    if(!outcome.preview||!outcome.review)throw Error('No source review generated.');
    pendingReview={folder:selectedFolder,input:{
     sourceUrl:source.webUrl,destinationUrl:destination.webUrl,sourceBranch,sourcePrNumber,
     copyScope:scope,baseBranch:base
    },review:outcome.review};
    await post({type:'sourceReviewReady',review:outcome.review});
    return;
   }
   pendingReview=null;
   createdPr=outcome.prUrl||'';
   let releaseNotice='';
   if(distribution&&!branchOnly&&createdPr&&outcome.releaseTag&&!outcome.deletedSourceFiles?.length){
    try{
     if(!releaseQueue)throw Error('Release queue is unavailable.');
     const prNumber=Number(new URL(createdPr).pathname.split('/').pop());
     await releaseQueue.enqueue({source,destination,prNumber,tag:outcome.releaseTag,sharedSource:sourceCredentials.shared===true,sharedDestination:destinationCredentials.shared===true});
     releaseNotice='\nRelease queued for automatic publication after merge.';
     void releaseQueue.tick().catch(error=>onLog('Workspace release queue: '+sanitize(error,[sourcePat,destPat])));
    }catch(error){releaseNotice='\nPR was created, but automatic release queue failed: '+sanitize(error,[sourcePat,destPat]);}
   }
   const summary=outcome.unchanged?outcome.message:
    (branchOnly?'Branch pushed: '+outcome.branch:'PR created: '+outcome.prUrl)+'\nSource: '+outcome.sourceRepo+' / '+outcome.sourceBranch+' @ '+outcome.sourceSha+
    '\nDestination: '+outcome.destinationRepo+'/'+outcome.base+
    '\nBranch: '+outcome.branch+'\nFiles selected: '+outcome.fileCount;
   const cleanupNotice='\nSource A retained: '+checkout.A+'\nDestination B retained: '+checkout.B+(outcome.deletedSourceFiles?.length?'\nApplied source deletions: '+outcome.deletedSourceFiles.length+'\nAutomatic release publication skipped: source projection differs from upstream.':'');
   const enrichedSummary=summary+(outcome.newerSourceHead?'\nRepo A has newer commits at '+outcome.newerSourceHead.slice(0,12)+'; published the reviewed snapshot.':'')+'\\nCopied code version: '+(outcome.codeVersion||'Not declared')+
    '\\nLatest published release: '+(outcome.releaseTag||'None published')+
    '\\nRelease assets included: '+String(outcome.releaseAssetCount||0)+
    '\\nRelease artifact paths: '+(outcome.releaseArtifactPaths||[]).join(', ')+(outcome.releaseNotice?'\n'+outcome.releaseNotice:'');
   await post({type:'repoSyncResult',success:true,prUrl:createdPr,releaseTag:outcome.releaseTag||'',message:enrichedSummary+releaseNotice+cleanupNotice});
   onLog('Repo Sync: '+summary);
  }catch(error){
   workflowFailure=error;
   const reason=sanitize(error,[sourcePat,destPat,source?.token,destination?.token]);
   const reviewInvalidated=isPublish&&/changed after review|changed since review|changed after the review/i.test(reason);
   if(reviewInvalidated)pendingReview=null;
   onLog('Repo Sync failed: '+reason);
   await post({type:'repoSyncResult',success:false,message:reason,reviewInvalidated});
  }finally{
   if(workflowJobId)try{await onWorkflowEvent({type:'finish',jobId:workflowJobId,error:workflowFailure});}
    catch(error){onLog('ATGV Workspace finish journal: '+String(error.message||error).slice(0,160));}
   busy=false;
  }
 };
 }
 const handlers=Object.fromEntries(PROFILES.map(profile=>[profile,createProfile(profile)]));
 current.webview.onDidReceiveMessage(message=>{const profile=message?.profile||'extension';if(PROFILES.includes(profile))return handlers[profile](message);});
 current.webview.html=workspaceHtml({nonce:crypto.randomBytes(18).toString('base64'),version,cspSource:current.webview.cspSource});
 return current;
}
module.exports={open,workspaceHtml,startReleaseSync,profileKey,managedCheckout,cleanManagedCheckout,persistentCheckouts};
