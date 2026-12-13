'use strict';
const path=require('node:path');
const fs=require('node:fs/promises');
const fsSync=require('node:fs');
const engine=require('./operation-workspace-engine');
const {randomBytes}=require('node:crypto');
const settings=require('./operation-workspace-settings');

const COMMANDS=Object.freeze({access:['--check-access'],jira:['--check-jira'],preview:['--dry-run'],develop:[],pushDestination:['--push-destination'],status:['--status'],test:['--self-test']});
const MAX_LOG=120000;

function argumentsFor(action){
  if(!Object.hasOwn(COMMANDS,action))throw Error('Unsupported Operation action.');
  return [...COMMANDS[action]];
}
function parseStatus(line){
  let v;try{v=JSON.parse(line);}catch{return null;}
  if(!v||typeof v!=='object'||Array.isArray(v))return null;
  if(typeof v.ticket==='string'&&/^[A-Z][A-Z0-9_]{1,30}-[1-9][0-9]{0,11}$/.test(v.ticket)){
    return {kind:'br',epic:String(v.epic||''),ticket:v.ticket,account:String(v.account||''),branch:'BR/'+v.ticket,status:String(v.status||''),commit:String(v.commit_sha||''),pr:Number.isInteger(v.pr_number)&&v.pr_number>0?v.pr_number:null,updated:String(v.updated_at||'')};
  }
  if(typeof v.check_name==='string'&&typeof v.result==='string')return {kind:'check',name:v.check_name,result:v.result,updated:String(v.observed_at||'')};
  return null;
}
function clean(s){
  return String(s).replace(/\b(?:github_pat_|gh[pousr]_)[A-Za-z0-9_]+/gi,'[REDACTED]').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g,'');
}
function html(){
  const nonce=randomBytes(18).toString('base64');
  return '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'nonce-'+nonce+'\'; script-src \'nonce-'+nonce+'\';"><style nonce="'+nonce+'">'+
    'body{font-family:Verdana,sans-serif;font-size:12px;color:var(--vscode-foreground);padding:18px;line-height:1.6}h1{font-size:17px;margin:0 0 8px}h2{font-size:13px;margin:20px 0 6px}button{font:inherit;background:var(--vscode-button-background);color:var(--vscode-button-foreground);border:0;padding:7px 11px;cursor:pointer}button.secondary{background:var(--vscode-button-secondaryBackground);color:var(--vscode-button-secondaryForeground)}button:disabled{opacity:.5;cursor:default}#actions{display:flex;flex-wrap:wrap;gap:8px;margin:12px 0}#runner{overflow-wrap:anywhere}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:var(--vscode-textCodeBlock-background);padding:10px;max-height:380px;overflow:auto}table{border-collapse:collapse;width:100%;font-size:11px}td,th{text-align:left;border-bottom:1px solid var(--vscode-panel-border);padding:5px;overflow-wrap:anywhere}#state{font-weight:bold}small{color:var(--vscode-descriptionForeground)}'+
        settings.style+'.operation-folders{margin:16px 0;padding:16px 0;border-top:1px solid var(--vscode-panel-border);border-bottom:1px solid var(--vscode-panel-border);display:grid;gap:12px}.operation-field{display:grid;gap:5px}.operation-row{display:flex;gap:8px;align-items:stretch}.operation-path{flex:1;min-width:0;overflow-wrap:anywhere;border:1px solid var(--vscode-input-border,var(--vscode-panel-border));background:var(--vscode-input-background);color:var(--vscode-input-foreground);border-radius:4px;padding:9px 10px}.operation-row button{border-radius:4px;white-space:nowrap}.operation-note{font-size:11px;color:var(--vscode-descriptionForeground)}.operation-aux{display:flex;gap:8px;flex-wrap:wrap}.operation-aux button{padding:4px 8px}.operation-status{color:var(--vscode-testing-iconPassed,var(--vscode-foreground))}.table-scroll{overflow-x:auto}#actions button{border-radius:4px}</style></head><body><h1>Operation</h1><small>Jira → source BR development → separate destination publication</small>'+
    '<div class="operation-folders">'+
    '<div class="operation-field"><strong>Source Code Folder</strong><div class="operation-row"><span class="operation-path" id="source-folder">Active project repository</span><button class="secondary" data-action="sourceFolder" aria-label="Select source folder">Browse</button></div><small id="source-folder-status" role="status"></small></div>'+
    '<div class="operation-field"><strong>Source GitHub PAT</strong><div class="operation-row"><span class="operation-path" id="source-pat">Optional for public reads</span><button class="secondary" data-action="sourcePat">Set Source PAT</button><button class="secondary" data-action="clearSourcePat">Clear</button></div></div>'+ 
    '<div class="operation-field"><strong>Context Files Folder</strong><div class="operation-row"><span class="operation-path" id="context-folder">Not selected</span><button class="secondary" data-action="contextFolder" aria-label="Select context folder">Browse</button></div><div class="operation-aux"><button class="secondary" data-action="clearContext">Clear</button></div></div>'+
    '<div class="operation-field"><strong>Destination Repository Folder</strong><div class="operation-row"><span class="operation-path" id="destination-folder">Select destination repository</span><button class="secondary" data-action="destinationFolder" aria-label="Select destination folder">Browse</button></div><div class="operation-aux"><button class="secondary" data-action="clearDestination">Clear destination</button></div></div>'+
    '<div class="operation-field"><strong>Destination GitHub PAT</strong><div class="operation-row"><span class="operation-path" id="destination-pat">Not configured</span><button class="secondary" data-action="destinationPat" aria-label="Set destination PAT">Set PAT</button></div><div class="operation-aux"><button class="secondary" data-action="clearDestinationPat">Clear PAT</button></div></div>'+
    '<div><span class="operation-status">✓</span> AI attribution automatically enabled <div class="operation-note">VS Code Copilot → configured ATGV AI. Copilot co-author when used.</div></div>'+
    '<small>Public source is read-only; no source PAT is required. Optional source PAT is for reads only. Local development commits are retained in ATGV checkpoints. Only destination requires a write PAT. Different GitHub owners and unrelated histories are supported. Develop locally from source; use Push to Destination to copy verified BR files. Pull refreshes source remote-tracking branches without changing local files. Context files are optional bounded text references sent to Copilot.</small></div>'+
    '<div id="actions"><button class="secondary" data-action="pull">Pull project repository</button><button data-action="develop">Start / Resume continuous development</button><button data-action="pushDestination">Push to Destination</button><button class="secondary" data-action="stop">Stop</button><button class="secondary" data-action="preview">Scan Jira and source branches</button></div><div class="operation-aux"><button id="toggle-settings" class="secondary" type="button">Settings</button><button class="secondary" data-action="logs">Open logs</button></div><p id="state" role="status" aria-live="polite"></p>'+
    '<p id="progress" role="status" aria-live="polite"></p>'+settings.markup()+
    '<script nonce="'+nonce+'">const api=acquireVsCodeApi();const $=id=>document.getElementById(id);const buttons=[...document.querySelectorAll("button[data-action]")];for(const b of buttons)if(b.dataset.action!=="save")b.addEventListener("click",()=>api.postMessage({action:b.dataset.action}));$("toggle-settings").addEventListener("click",()=>{const panel=$("settings");panel.hidden=!panel.hidden;panel.open=!panel.hidden;$("toggle-settings").textContent=panel.hidden?"Settings":"Close settings"});window.addEventListener("message",event=>{const s=event.data;if(s.type!=="state")return;$("source-folder").textContent=s.sourceRoot||"Select source repository";$("source-folder").title=s.sourceRoot||"";$("source-folder-status").textContent=s.sourceStatus||"";$("source-pat").textContent=s.hasSourcePat?"•••••••• · Read only":"Public read · no PAT needed";$("context-folder").textContent=s.contextRoot||"Not selected";$("destination-folder").textContent=s.destinationRoot?s.destinationRoot+" · "+s.destinationRepo:"Select destination repository";$("destination-pat").textContent=s.hasDestinationPat?"•••••••••••••••• · Saved securely":"Not configured";$("state").textContent=s.message;const done=s.brs.filter(r=>r.status==="Source developed").length;$("progress").textContent=s.brs.length?done+" / "+s.brs.length+" BRs developed locally":"";for(const b of buttons){const a=b.dataset.action;b.disabled=a==="stop"?!s.canStop:s.running}});'+settings.script()+'api.postMessage({action:"ready"});</script></body></html>';
}
function register(vscode,ctx,resolveProject){
 let panel=null,busy=false,controller=null,output='',message='Ready',brs=[],checks=[],disposed=false;
 const root=path.join(ctx.globalStorageUri.fsPath,'operation-workspace');
 let logPath='',redact=[],boundScope='',sourceRoot='',sourceStatus='',sourceRepo='',hasSourcePat=false,contextRoot='',customSource=false,destinationRoot='',destinationRepo='',hasDestinationPat=false;
 async function project(){const p=await resolveProject();if(boundScope&&p.scope!==boundScope)throw Error('Active project changed. Close and reopen Operation.');boundScope=p.scope;return p;}
 const folderKey=p=>'atgv.operation.folders.'+p.scope;
 const patKey=(p,repo,kind='destination')=>folderKey(p)+'.'+kind+'Pat.'+String(repo).toLowerCase();
 async function loadFolders(p){const saved=ctx.globalState.get(folderKey(p),{});customSource=!!saved.sourceRoot;sourceRoot=saved.sourceRoot||p.root||'';sourceRepo='';hasSourcePat=false;sourceStatus='';if(sourceRoot){try{const actual=await engine.repositoryFolder(sourceRoot);sourceRepo=actual.repo;hasSourcePat=!!await ctx.secrets.get(patKey(p,sourceRepo,'source'));sourceStatus='Repository verified · '+sourceRepo;}catch(err){sourceStatus='Source folder cannot be used: '+clean(err.message);}}contextRoot=saved.contextRoot||'';destinationRoot=saved.destinationRoot||'';destinationRepo=saved.destinationRepo||'';hasDestinationPat=!!(destinationRepo&&await ctx.secrets.get(patKey(p,destinationRepo)));}
 async function saveFolders(p){p.check();await ctx.globalState.update(folderKey(p),{sourceRoot:customSource?sourceRoot:'',sourceRepo,contextRoot,destinationRoot,destinationRepo});}
 async function repositoryConfig(p,c,kind){const folder=kind==='source'?sourceRoot:destinationRoot;if(!folder)throw Error('Select '+kind+' repository first.');const actual=await engine.repositoryFolder(folder,controller?.signal);const repo=actual.repo;if(kind==='source'){sourceRepo=repo;sourceStatus='Repository verified · '+repo;}else if(repo.toLowerCase()!==String(destinationRepo||'').toLowerCase())throw Error('Destination origin changed; reselect destination folder and PAT.');const raw=await ctx.secrets.get(patKey(p,repo,kind));if(kind==='source'){hasSourcePat=!!raw;await saveFolders(p);send();}if(!raw){if(kind==='destination')throw Error('Set destination GitHub write PAT first.');return settings.merge({}, {...c,GITHUB_REPO:repo,REPO_GITHUB_PAT:'',REPO_GITHUB_LOGIN:''});}let credential;try{credential=JSON.parse(raw);}catch{credential={pat:raw,login:c.REPO_GITHUB_LOGIN};}return settings.merge({}, {...c,GITHUB_REPO:repo,REPO_GITHUB_PAT:credential.pat,REPO_GITHUB_LOGIN:credential.login});}
 async function syncDestination(p,c){if(destinationRoot){p.check();await engine.pullSelected(destinationRoot,c,controller?.signal);append('Destination remote-tracking branches refreshed.');}}
 async function showConfig(p){if(panel)await panel.webview.postMessage({type:'configuration',config:settings.projectPublic(await settings.resolveDevelopmentConfig(await settings.loadProject(ctx,p),sourceRoot),p)});}
 function send(){if(panel)void panel.webview.postMessage({type:'state',message,running:busy,canStop:!!controller,brs,checks,sourceRoot,sourceStatus,sourceRepo,hasSourcePat,contextRoot,destinationRoot,destinationRepo,hasDestinationPat});}
 function append(line){let text=clean(line);for(const secret of redact)if(secret)text=text.split(secret).join('[REDACTED]');output=(output+text+'\n').slice(-MAX_LOG);if(logPath){try{fsSync.appendFileSync(logPath,new Date().toISOString()+' '+text.replace(/[\r\n]/g,' ')+'\n',{mode:0o600});}catch{message='Cannot write local log; see live output.';}}send();}
 async function action(a,payload={}){
  if(a==='ready'){if(busy)return;busy=true;message='Loading active ATGV project';send();try{if(!vscode.workspace.isTrusted)throw Error('A trusted VS Code workspace is required.');const p=await project();await loadFolders(p);await showConfig(p);message='Project credentials loaded. Select folders or pull the repository.';}catch(e){message=clean(e.message);append(message);}finally{busy=false;send();}return;}
  if(a==='stop'){controller?.abort();message='Stopping current operation; saved checkpoints and published branches are retained.';send();return;}
  if(busy||disposed)return;
  if(!vscode.workspace.isTrusted)throw Error('A trusted VS Code workspace is required.');
  if(!['saveConfig','jira','github','copilot','access','pull','preview','develop','status','test','logs','sourceFolder','sourcePat','clearSourcePat','contextFolder','clearContext','destinationFolder','clearDestination','destinationPat','clearDestinationPat','pushDestination'].includes(a))return;
  busy=true;message='Preparing '+a;send();
  try{
   const p=await project();
   if(a==='saveConfig'){
    const config=await settings.saveProject(ctx,p,payload.values,payload.clear);
    if(panel)await panel.webview.postMessage({type:'configuration',config});
    checks=[];brs=[];message='Configuration saved securely.';return;
   }
   if(a==='logs'){await fs.mkdir(root,{recursive:true,mode:0o700});await vscode.commands.executeCommand('revealFileInOS',vscode.Uri.file(root));message='Opened local state folder.';return;}
   if(a==='sourceFolder'){
    const selected=await vscode.window.showOpenDialog({canSelectFiles:false,canSelectFolders:true,canSelectMany:false,openLabel:'Select source repository'});
    if(!selected?.length){message='Selection cancelled';return;}
    const chosen=selected[0].fsPath;
    if(typeof chosen!=='string'||!path.isAbsolute(chosen))throw Error('Select a valid local folder.');
    p.check();sourceRoot=chosen;customSource=true;sourceRepo='';hasSourcePat=false;brs=[];sourceStatus='Checking selected repository…';message='Source folder selected';send();
    await saveFolders(p);
    try{const selectedRepo=await engine.repositoryFolder(chosen);sourceRepo=selectedRepo.repo;hasSourcePat=!!await ctx.secrets.get(patKey(p,sourceRepo,'source'));p.check();await saveFolders(p);sourceStatus='Repository verified';message='Source folder saved for this project.';}
    catch(e){sourceStatus='Source folder cannot be used: '+clean(e.message);message='Source folder saved; repository validation failed.';append(sourceStatus);}
    return;
   }
   const sourceConfig=await settings.loadProject(ctx,p);
   if(a==='clearSourcePat'){if(sourceRepo)await ctx.secrets.delete(patKey(p,sourceRepo,'source'));hasSourcePat=false;message='Source PAT cleared; public reads require no token.';return;}
   if(a==='sourcePat'||a==='destinationPat'){
    const kind=a==='sourcePat'?'source':'destination';if(kind==='source'){if(!sourceRoot)throw Error('Select source repository first.');sourceRepo=(await engine.repositoryFolder(sourceRoot)).repo;await saveFolders(p);}const repo=kind==='source'?sourceRepo:destinationRepo;if(!repo)throw Error('Select '+kind+' repository first.');
    const pat=await vscode.window.showInputBox({title:kind+' GitHub PAT',prompt:(kind==='source'?'Optional read token for ':'Read/write token for ')+repo,password:true,ignoreFocusOut:true,validateInput:s=>s.trim()&&!/[\s\x00-\x1f]/.test(s)&&s.length<=8192?undefined:'Enter a valid token'});if(pat===undefined){message='Selection cancelled';return;}
    const response=await fetch('https://api.github.com/user',{headers:{Authorization:'Bearer '+pat,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(30000)});if(!response.ok)throw Error('PAT authentication failed.');const me=await response.json();if(!me.login)throw Error('PAT identity unavailable.');
    const candidate=settings.merge({}, {...sourceConfig,GITHUB_REPO:repo,REPO_GITHUB_PAT:pat,REPO_GITHUB_LOGIN:me.login});if(!await settings.checks(candidate,kind==='source'?'githubRead':'github',()=>{}))throw Error(kind+' PAT repository access failed.');p.check();await ctx.secrets.store(patKey(p,repo,kind),JSON.stringify({pat,login:me.login}));if(kind==='source')hasSourcePat=true;else hasDestinationPat=true;message=kind+' PAT saved securely.';return;
   }
   if(['destinationFolder','clearDestination','clearDestinationPat'].includes(a)){
    if(a==='destinationFolder'){
     const selected=await vscode.window.showOpenDialog({canSelectFiles:false,canSelectFolders:true,canSelectMany:false,openLabel:'Select destination Git repository'});
     if(!selected?.length){message='Selection cancelled';return;}
     const dest=await engine.repositoryFolder(selected[0].fsPath);
     const yes=await vscode.window.showWarningMessage('Use '+dest.repo+' as the destination for tested BR commits and merges into development? Source files may be transferred to this repository if it differs from the active project.',{modal:true},'Use destination');
     if(yes!=='Use destination'){message='Selection cancelled';return;}
     p.check();destinationRoot=dest.root;destinationRepo=dest.repo;hasDestinationPat=!!await ctx.secrets.get(patKey(p,destinationRepo));
    }else if(a==='clearDestination'){destinationRoot='';destinationRepo='';hasDestinationPat=false;}
    else{
     if(!destinationRepo)throw Error('Select a destination repository first.');
     const key=patKey(p,destinationRepo);
     if(a==='clearDestinationPat'){p.check();await ctx.secrets.delete(key);hasDestinationPat=false;}

    }
    await saveFolders(p);checks=[];brs=[];message='Destination settings saved securely.';return;
   }
   if(['contextFolder','clearContext'].includes(a)){
    if(a==='clearContext'){contextRoot='';}
    else{
     const selected=await vscode.window.showOpenDialog({canSelectFiles:false,canSelectFolders:true,canSelectMany:false,openLabel:'Select context folder'});
     if(!selected?.length){message='Selection cancelled';return;}
     const st=await fs.lstat(selected[0].fsPath);if(!st.isDirectory()||st.isSymbolicLink())throw Error('Select a real context directory.');contextRoot=await fs.realpath(selected[0].fsPath);
    }
    await saveFolders(p);message='Development folders saved for this project.';return;
   }
   let source=['jira','copilot','test'].includes(a)?sourceConfig:await repositoryConfig(p,sourceConfig,'source');
   if(a==='develop'||a==='pushDestination'){await engine.pullSelected(sourceRoot,source);source=await settings.resolveDevelopmentConfig(source,sourceRoot);}
   const c=a==='pushDestination'?await repositoryConfig(p,source,'destination'):source;
   if(a==='develop'||a==='pushDestination'){const missing=settings.developmentMissing(c,{copilot:a==='develop'});if(missing.length){message='Missing: '+missing.join('; ')+'. Open Settings.';return;}}
   if(a==='pull'){await engine.pullSelected(sourceRoot,source,controller?.signal);sourceStatus='Repository verified · branches refreshed';message='Source branches synchronized';return;}
   redact=[...Object.entries(source),...Object.entries(c)].filter(([k,v])=>/(_PAT|_TOKEN)$/.test(k)&&typeof v==='string'&&v).map(([,v])=>v).sort((a,b)=>b.length-a.length);
   await fs.mkdir(root,{recursive:true,mode:0o700});
   logPath=path.join(root,'run-'+new Date().toISOString().replace(/[:.]/g,'-')+'-'+randomBytes(4).toString('hex')+'.log');
   append('Action: '+a);
   if(['jira','github','copilot','access'].includes(a)){
    if(['copilot','access'].includes(a)){
     const yes=await vscode.window.showWarningMessage('Run a live request using VS Code Copilot or the configured ATGV AI endpoint? Usage allowance may be consumed.',{modal:true},'Check access');
     if(yes!=='Check access'){message='Cancelled';return;}
    }
    checks=[];output='';const checkAi=async()=>{await engine.operationProviderChain(['native','configured'].map(kind=>({name:kind,run:async()=>{const target=await p.operationAi(kind);const answer=await target.request('Reply with exactly READY and nothing else.');if(String(answer).trim()!=='READY')throw Error('AI connectivity response invalid.');append('AI connected: '+target.label);return true;}})),{log:append});};const ok=await settings.checks(c,a==='github'?'githubRead':a==='access'?'accessRead':a,row=>{checks.push(row);append(row.name+': '+row.result);},undefined,checkAi);message=ok?'Required access checks passed (write scopes not proven).':'One or more access checks need attention.';return;
   }
   if(a==='test'){
    const db=engine.openDb(root);db.close();message='Native SQLite available. Use access checks to verify remote services.';return;
   }
   if(a==='develop'){
    try{await engine.sourceFolder(sourceRoot,source.GITHUB_REPO);sourceStatus='Repository verified';}catch(e){sourceStatus='Source folder cannot be used: '+clean(e.message);throw e;}
    const yes=await vscode.window.showWarningMessage('Start local BR development using read-only source '+source.GITHUB_REPO+'? Neither remote repository will be modified. VS Code Copilot or the explicitly configured ATGV AI endpoint may receive BR/source context. By starting, you approve these available providers for this run. Dependency-free BR acceptance checks run as your OS user without an OS sandbox, and may access local files or network. Use a dedicated non-admin account and trusted repository. Each generated change needs approval before tests run. Selected context text may be sent to the selected AI provider; choose only files approved for this use. Local development continues with saved checkpoints until all visible BRs are verified or you Stop. Destination publication remains separate.',{modal:true},'Start development');
    if(yes!=='Start development'){message='Cancelled';return;}
    append('AI order: VS Code Copilot → explicitly configured ATGV endpoint. No Copilot CLI.');
   }
   if(a==='pushDestination'){
    const yes=await vscode.window.showWarningMessage('Copy locally developed BR files based on '+source.GITHUB_REPO+' into '+c.GITHUB_REPO+' and merge destination commits into development? Repository histories may differ. Existing destination files not changed by the BR are preserved. Both BR branches will be retained. A focused BR acceptance check runs before merging; no npm tests or dependency installation.',{modal:true},'Push to Destination');if(yes!=='Push to Destination'){message='Cancelled';return;}
   }
   if(disposed)return;
   controller=new AbortController();output='';message='Running '+a;send();
   message=await engine.run({root,config:c,mode:a,signal:controller.signal,sourceRoot,contextRoot,destinationRoot:a==='pushDestination'?destinationRoot:'',sourceConfig:source,aiTarget:typeof p.operationAi==='function'?(kind,signal)=>p.operationAi(kind,signal):null,jiraRows:()=>p.jiraRows(),syncProject:async()=>{await engine.pullSelected(sourceRoot,source,controller?.signal);},onMerged:async()=>{if(a==='pushDestination')try{await syncDestination(p,c);}catch{append('Merge verified; destination folder refresh failed.');}},checkProject:p.check,onRows:rows=>{brs=rows;send();},log:append,
    approve:async({ticket,files,root:checkout})=>{
     if(disposed||controller?.signal.aborted)return false;
     // Open the generated checkout for inspection only after the operator requests it.
     const review=await vscode.window.showWarningMessage(ticket+' generated '+files.length+' files. Review changes before executing tests. '+checkout+'\n'+files.slice(0,20).join('\n'),{modal:true},'Approve tests','Inspect files');
     if(review==='Approve tests')return !controller?.signal.aborted;
     if(review==='Inspect files'){
      await vscode.commands.executeCommand('revealFileInOS',vscode.Uri.file(checkout));
      const confirm=await vscode.window.showWarningMessage('After reviewing '+ticket+', approve running the dependency-free BR acceptance check as your OS user?',{modal:true},'Approve tests');
      return confirm==='Approve tests'&&!controller?.signal.aborted;
     }
     return false;
    }});
  }catch(e){message=controller?.signal.aborted?'Stopped by user. Resume continues from saved checkpoints.':'Operation failed: '+clean(e.message);append(e.message);}
  finally{if(logPath)append(message);logPath='';redact=[];controller=null;busy=false;send();}
 }
 const command=vscode.commands.registerCommand('atgvAssist.operation',()=>{
  if(panel){panel.reveal();send();return;}
  if(!busy)boundScope='';
  panel=vscode.window.createWebviewPanel('atgvOperation','ATGV: Operation',vscode.ViewColumn.One,{enableScripts:true,retainContextWhenHidden:true,localResourceRoots:[]});
  panel.webview.html=html();panel.webview.onDidReceiveMessage(m=>{if(m&&typeof m.action==='string')return action(m.action,m).catch(e=>{message=clean(e.message);send();});});panel.onDidDispose(()=>{panel=null;if(!busy)boundScope='';});
 });
 ctx.subscriptions.push(command,{dispose(){disposed=true;controller?.abort();panel?.dispose();}});
}
module.exports={register,argumentsFor,parseStatus,clean,html};
