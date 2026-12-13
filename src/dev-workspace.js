'use strict';
const path=require('node:path');
const fs=require('node:fs/promises');
const fsSync=require('node:fs');
const engine=require('./dev-workspace-engine');
const {randomBytes}=require('node:crypto');
const settings=require('./dev-workspace-settings');

const COMMANDS=Object.freeze({access:['--check-access'],jira:['--check-jira'],preview:['--dry-run'],develop:[],status:['--status'],test:['--self-test']});
const MAX_LOG=120000;

function argumentsFor(action){
  if(!Object.hasOwn(COMMANDS,action))throw Error('Unsupported Dev Workspace action.');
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
    settings.style+'</style></head><body><h1>Dev Workspace</h1><small>Jira → Copilot → BR branch → verified merge to development</small>'+settings.markup()+'<section><h2>Development folders</h2><p><strong>Source code folder</strong><br><span id="source-folder">Active project repository</span> <button class="secondary" data-action="sourceFolder">Select source folder</button></p><p><strong>Context files folder</strong><br><span id="context-folder">Not selected</span> <button class="secondary" data-action="contextFolder">Select context folder</button> <button class="secondary" data-action="clearContext">Clear</button></p><small>Source folder must be the active project Git repository. Pull refreshes remote-tracking branches without changing local files. Context files are optional bounded text references sent to Copilot.</small></section><p id="runner"></p><p id="state" role="status" aria-live="polite"></p><div id="actions">'+
    '<button data-action="jira">Check Jira</button><button data-action="access">Check all access</button><button class="secondary" data-action="pull">Pull project repository</button><button class="secondary" data-action="preview">Preview BRs</button><button data-action="develop">Start continuous development</button><button class="secondary" data-action="status">Refresh BR status</button><button class="secondary" data-action="test">Check native engine</button><button class="secondary" data-action="stop">Stop</button><button class="secondary" data-action="logs">Open logs and reports</button></div>'+
    '<small>Native Windows, macOS and Linux development. Each BR requires approval before executing generated code locally. Verified BR pull requests are merged to development when GitHub permits. Jira writes are not enabled.</small><h2>BR register</h2><table><thead><tr><th>Epic</th><th>BR</th><th>Developer</th><th>Branch</th><th>Status</th><th>PR</th><th>Commit</th><th>Test</th><th>Test script</th></tr></thead><tbody id="brs"></tbody></table><h2>Access checks</h2><table><thead><tr><th>Check</th><th>Result</th><th>Observed</th></tr></thead><tbody id="checks"></tbody></table><h2>Live runner output</h2><pre id="output" aria-label="Runner output"></pre>'+
    '<script nonce="'+nonce+'">const api=acquireVsCodeApi();const $=id=>document.getElementById(id);const buttons=[...document.querySelectorAll("button[data-action]")];for(const b of buttons)if(b.dataset.action!=="save")b.addEventListener("click",()=>api.postMessage({action:b.dataset.action}));function rows(id,data,keys){const body=$(id);body.replaceChildren();for(const item of data){const tr=document.createElement("tr");for(const key of keys){const td=document.createElement("td");td.textContent=item[key]??"";tr.append(td)}body.append(tr)}}window.addEventListener("message",event=>{const s=event.data;if(s.type!=="state")return;$("runner").textContent=s.runner||"Native ATGV development engine";$("source-folder").textContent=s.sourceRoot||"Active project repository";$("context-folder").textContent=s.contextRoot||"Not selected";$("state").textContent=s.message;$("output").textContent=s.output;$("output").scrollTop=$("output").scrollHeight;rows("brs",s.brs,["epic","ticket","account","branch","status","pr","commit","test","testScript"]);rows("checks",s.checks,["name","result","updated"]);for(const b of buttons){const a=b.dataset.action;b.disabled=a==="stop"?!s.canStop:s.running}});'+settings.script()+'api.postMessage({action:"ready"});</script></body></html>';
}
function register(vscode,ctx,resolveProject){
 let panel=null,busy=false,controller=null,output='',message='Ready',brs=[],checks=[],disposed=false;
 const root=path.join(ctx.globalStorageUri.fsPath,'dev-workspace');
 let logPath='',redact=[],boundScope='',sourceRoot='',contextRoot='',customSource=false;
 async function project(){const p=await resolveProject();if(boundScope&&p.scope!==boundScope)throw Error('Active project changed. Close and reopen Dev Workspace.');boundScope=p.scope;return p;}
 const folderKey=p=>'atgv.devWorkspace.folders.'+p.scope;
 async function loadFolders(p){const saved=ctx.globalState.get(folderKey(p),{});customSource=!!saved.sourceRoot;sourceRoot=saved.sourceRoot||p.root||'';contextRoot=saved.contextRoot||'';}
 async function syncSource(p,c){if(customSource){await engine.pullSelected(sourceRoot,c,controller?.signal);append('Selected source remote-tracking branches refreshed.');}else{await p.pull(append);const latest=await project();sourceRoot=latest.root||sourceRoot;} }
 async function showConfig(p){if(panel)await panel.webview.postMessage({type:'configuration',config:settings.projectPublic(await settings.loadProject(ctx,p),p)});}
 function send(){if(panel)void panel.webview.postMessage({type:'state',runner:'Native ATGV engine · '+process.platform,output,message,running:busy,canStop:!!controller,brs,checks,sourceRoot,contextRoot});}
 function append(line){let text=clean(line);for(const secret of redact)if(secret)text=text.split(secret).join('[REDACTED]');output=(output+text+'\n').slice(-MAX_LOG);if(logPath){try{fsSync.appendFileSync(logPath,new Date().toISOString()+' '+text.replace(/[\r\n]/g,' ')+'\n',{mode:0o600});}catch{message='Cannot write local log; see live output.';}}send();}
 async function action(a,payload={}){
  if(a==='ready'){if(busy)return;busy=true;message='Loading active ATGV project';send();try{if(!vscode.workspace.isTrusted)throw Error('A trusted VS Code workspace is required.');const p=await project();await loadFolders(p);await showConfig(p);message='Project credentials loaded';if(!customSource){await p.pull(append);sourceRoot=(await project()).root||sourceRoot;message='Project repository synchronized';}}catch(e){message=clean(e.message);append(message);}finally{busy=false;send();}return;}
  if(a==='stop'){controller?.abort();message='Stopping current operation; already published branches and PRs are retained.';send();return;}
  if(busy||disposed)return;
  if(!vscode.workspace.isTrusted)throw Error('A trusted VS Code workspace is required.');
  if(!['saveConfig','jira','github','copilot','access','pull','preview','develop','status','test','logs','sourceFolder','contextFolder','clearContext'].includes(a))return;
  busy=true;message='Preparing '+a;send();
  try{
   const p=await project();
   if(a==='saveConfig'){
    const config=await settings.saveProject(ctx,p,payload.values,payload.clear);
    if(panel)await panel.webview.postMessage({type:'configuration',config});
    checks=[];brs=[];message='Configuration saved securely.';return;
   }
   if(a==='logs'){await fs.mkdir(root,{recursive:true,mode:0o700});await vscode.commands.executeCommand('revealFileInOS',vscode.Uri.file(root));message='Opened local state folder.';return;}
   const c=await settings.loadProject(ctx,p);
   if(['sourceFolder','contextFolder','clearContext'].includes(a)){
    if(a==='clearContext'){contextRoot='';}
    else{
     const selected=await vscode.window.showOpenDialog({canSelectFiles:false,canSelectFolders:true,canSelectMany:false,openLabel:a==='sourceFolder'?'Select source repository':'Select context folder'});
     if(!selected?.length){message='Selection cancelled';return;}
     if(a==='sourceFolder'){sourceRoot=await engine.sourceFolder(selected[0].fsPath,c.GITHUB_REPO);customSource=true;}
     else{const st=await fs.lstat(selected[0].fsPath);if(!st.isDirectory()||st.isSymbolicLink())throw Error('Select a real context directory.');contextRoot=await fs.realpath(selected[0].fsPath);}
    }
    p.check();await ctx.globalState.update(folderKey(p),{sourceRoot:customSource?sourceRoot:'',contextRoot});message='Development folders saved for this project.';return;
   }
   if(a==='pull'){await syncSource(p,c);await showConfig(await project());message='Project branches synchronized';return;}
   redact=Object.entries(c).filter(([k,v])=>/(_PAT|_TOKEN)$/.test(k)&&typeof v==='string'&&v).map(([,v])=>v).sort((a,b)=>b.length-a.length);
   await fs.mkdir(root,{recursive:true,mode:0o700});
   logPath=path.join(root,'run-'+new Date().toISOString().replace(/[:.]/g,'-')+'-'+randomBytes(4).toString('hex')+'.log');
   append('Action: '+a);
   if(['jira','github','copilot','access'].includes(a)){
    if(['copilot','access'].includes(a)){
     const yes=await vscode.window.showWarningMessage('Run a live AI request for each configured Copilot account? Usage allowance may be consumed. The local CLI is not OS-sandboxed.',{modal:true},'Check access');
     if(yes!=='Check access'){message='Cancelled';return;}
    }
    checks=[];output='';const ok=await settings.checks(c,a,row=>{checks.push(row);append(row.name+': '+row.result);});message=ok?'Required access checks passed (write scopes not proven).':'One or more access checks need attention.';return;
   }
   if(a==='test'){
    const db=engine.openDb(root);db.close();message='Native SQLite available. Use access checks to verify remote services.';return;
   }
   if(a==='develop'){
    const yes=await vscode.window.showWarningMessage('Start continuous BR development for '+(c.GITHUB_REPO||'the configured repository')+'? Copilot receives BR/source context. Project and generated tests run as your OS user without an OS sandbox, and may access local files or network. Use a dedicated non-admin account and trusted repository. Each generated change needs approval before tests run. Selected context text may be sent to Copilot; choose only files approved for this use. Tested BR PRs are automatically merged when GitHub permits.',{modal:true},'Start development');
    if(yes!=='Start development'){message='Cancelled';return;}
   }
   if(disposed)return;
   controller=new AbortController();output='';message='Running '+a;send();
   message=await engine.run({root,config:c,mode:a,signal:controller.signal,sourceRoot,contextRoot,syncProject:()=>syncSource(p,c),checkProject:p.check,onRows:rows=>{brs=rows;send();},log:append,
    approve:async({ticket,files,root:checkout})=>{
     if(disposed||controller?.signal.aborted)return false;
     // Open the generated checkout for inspection only after the operator requests it.
     const review=await vscode.window.showWarningMessage(ticket+' generated '+files.length+' files. Review changes before executing tests. '+checkout+'\n'+files.slice(0,20).join('\n'),{modal:true},'Approve tests','Inspect files');
     if(review==='Approve tests')return !controller?.signal.aborted;
     if(review==='Inspect files'){
      await vscode.commands.executeCommand('revealFileInOS',vscode.Uri.file(checkout));
      const confirm=await vscode.window.showWarningMessage('After reviewing '+ticket+', approve running the generated code and configured project test command as your OS user?',{modal:true},'Approve tests');
      return confirm==='Approve tests'&&!controller?.signal.aborted;
     }
     return false;
    }});
  }catch(e){message=controller?.signal.aborted?'Stopped by user.':'Operation failed; see diagnostic output.';append(e.message);}
  finally{if(logPath)append(message);logPath='';redact=[];controller=null;busy=false;send();}
 }
 const command=vscode.commands.registerCommand('atgvAssist.devWorkspace',()=>{
  if(panel){panel.reveal();send();return;}
  if(!busy)boundScope='';
  panel=vscode.window.createWebviewPanel('atgvDevWorkspace','ATGV: Dev Workspace',vscode.ViewColumn.One,{enableScripts:true,retainContextWhenHidden:true,localResourceRoots:[]});
  panel.webview.html=html();panel.webview.onDidReceiveMessage(m=>{if(m&&typeof m.action==='string')void action(m.action,m).catch(e=>{message=clean(e.message);send();});});panel.onDidDispose(()=>{panel=null;if(!busy)boundScope='';});
 });
 ctx.subscriptions.push(command,{dispose(){disposed=true;controller?.abort();panel?.dispose();}});
}
module.exports={register,argumentsFor,parseStatus,clean,html};
