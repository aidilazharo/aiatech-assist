'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const {spawn}=require('node:child_process');
const {randomBytes}=require('node:crypto');
const {StringDecoder}=require('node:string_decoder');
const settings=require('./dev-workspace-settings');

const COMMANDS=Object.freeze({access:['--check-access'],jira:['--check-jira'],preview:['--dry-run'],develop:[],status:['--status'],test:['--self-test']});
const MAX_LOG=120000;
const STORAGE='atgv.devWorkspace.runnerPath';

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
    settings.style+'</style></head><body><h1>Dev Workspace</h1><small>Jira → Copilot → verified development pull request</small>'+settings.markup()+'<p id="runner"></p><p id="state" role="status" aria-live="polite"></p><div id="actions">'+
    '<button class="secondary" data-action="select">Select Linux runner</button><button data-action="jira">Check Jira</button><button data-action="access">Check all access</button><button class="secondary" data-action="preview">Preview BRs</button><button data-action="develop">Start development cycle</button><button class="secondary" data-action="status">Refresh BR status</button><button class="secondary" data-action="test">Self-test</button><button class="secondary" data-action="stop">Stop</button><button class="secondary" data-action="logs">Open logs</button></div>'+
    '<small>Connection settings and read-only access checks run on Windows, macOS and Linux. Development currently requires a reviewed Linux runner. Saved settings are supplied privately over stdin; existing runner limits apply. PR creation is not merge completion. Jira writes are not enabled.</small><h2>BR register</h2><table><thead><tr><th>Epic</th><th>BR</th><th>Developer</th><th>Branch</th><th>Status</th><th>PR</th><th>Commit</th></tr></thead><tbody id="brs"></tbody></table><h2>Access checks</h2><table><thead><tr><th>Check</th><th>Result</th><th>Observed</th></tr></thead><tbody id="checks"></tbody></table><h2>Live runner output</h2><pre id="output" aria-label="Runner output"></pre>'+
    '<script nonce="'+nonce+'">const api=acquireVsCodeApi();const $=id=>document.getElementById(id);const buttons=[...document.querySelectorAll("button[data-action]")];for(const b of buttons)if(b.dataset.action!=="save")b.addEventListener("click",()=>api.postMessage({action:b.dataset.action}));function rows(id,data,keys){const body=$(id);body.replaceChildren();for(const item of data){const tr=document.createElement("tr");for(const key of keys){const td=document.createElement("td");td.textContent=item[key]??"";tr.append(td)}body.append(tr)}}window.addEventListener("message",event=>{const s=event.data;if(s.type!=="state")return;$("runner").textContent=s.runner||"No Linux runner selected";$("state").textContent=s.message;$("output").textContent=s.output;$("output").scrollTop=$("output").scrollHeight;rows("brs",s.brs,["epic","ticket","account","branch","status","pr","commit"]);rows("checks",s.checks,["name","result","updated"]);for(const b of buttons){const a=b.dataset.action;b.disabled=a==="stop"?!s.canStop:s.running||(!["save","jira","github","copilot","access"].includes(a)&&(!s.supported||(a!=="select"&&!s.runner)))}});'+settings.script()+'api.postMessage({action:"ready"});</script></body></html>';
}
function register(vscode,ctx){
  let panel=null,child=null,busy=false,stopTimer=null,output='',message='Ready',runner='',brs=[],checks=[],disposed=false;
  const supported=process.platform==='linux';
  function send(){
    if(panel)void panel.webview.postMessage({type:'state',runner,output,message,running:busy,canStop:!!child,supported,brs,checks});
  }
  function append(line){output=(output+clean(line)+'\n').slice(-MAX_LOG);send();}
  async function verified(){
    if(!supported)throw Error('Use VS Code on Linux or Remote SSH into the Linux runner host. Native Windows runner is not integrated.');
    if(!vscode.workspace.isTrusted)throw Error('A trusted VS Code workspace is required.');
    if(!runner||!path.isAbsolute(runner))throw Error('Select the installed jira-copilot/run.py first.');
    const real=await fs.realpath(runner);
    if(path.basename(real)!=='run.py'||path.basename(path.dirname(real))!=='jira-copilot'||!(await fs.stat(real)).isFile())throw Error('Select jira-copilot/run.py from the reviewed runner checkout.');
    return real;
  }
  function signal(sig){
    if(child?.pid)try{process.kill(-child.pid,sig);}catch{try{child.kill(sig);}catch{}}
  }
  function stop(){
    if(!child)return;
    message='Stopping runner; remote pushes or PRs already created are not rolled back.';send();
    signal('SIGINT');clearTimeout(stopTimer);stopTimer=setTimeout(()=>signal('SIGTERM'),8000);stopTimer.unref?.();
  }
  async function action(a,payload={}){
    if(a==='ready'){send();if(panel)await panel.webview.postMessage({type:"configuration",config:settings.publicConfig(await settings.load(ctx))});return;}
    if(a==='stop'){stop();return;}
    if(busy)return;
    if(['saveConfig','jira','github','copilot','access'].includes(a)){
      if(!vscode.workspace.isTrusted)throw Error('A trusted VS Code workspace is required.');
      busy=true;message=a==='saveConfig'?'Saving settings':'Checking '+a;send();
      try{
        if(a==='saveConfig'){
          const config=await settings.save(ctx,payload.values,payload.clear);
          if(panel)await panel.webview.postMessage({type:'configuration',config});
          checks=[];message='Configuration saved securely.';
        }else{
          if(['copilot','access'].includes(a)){
            const yes=await vscode.window.showWarningMessage('Check Copilot using a small live AI request for each configured account? It may consume usage allowance. Only the selected AI token is supplied to the CLI; the local CLI probe is not OS-sandboxed.',{modal:true},'Check access');
            if(yes!=='Check access'){message='Cancelled';return;}
          }
          checks=[];output='';
          const ok=await settings.checks(await settings.load(ctx),a,row=>{checks.push(row);append(row.name+': '+row.result);});
          message=ok?'Required access checks passed (write scopes not proven).':'One or more access checks need attention.';
        }
      }catch(e){message=a==='saveConfig'?clean(e.message):'Access check failed; inspect configuration and CLI availability.';}
      finally{busy=false;send();}
      return;
    }
    if(a==='select'){
      if(!supported||!vscode.workspace.isTrusted)throw Error('A trusted Linux extension host is required.');
      const picked=await vscode.window.showOpenDialog({canSelectFiles:true,canSelectFolders:false,canSelectMany:false,filters:{Python:['py']},openLabel:'Select reviewed Jira Copilot run.py'});
      if(!picked?.length)return;
      const old=runner;runner=picked[0].fsPath;try{runner=await verified();}catch(e){runner=old;throw e;}
      await ctx.globalState.update(STORAGE,runner);message='Runner selected';send();return;
    }
    if(a==='logs'){const file=await verified();await vscode.commands.executeCommand('revealFileInOS',vscode.Uri.file(path.join(path.dirname(file),'logs')));return;}
    const args=argumentsFor(a);
    busy=true;message='Preparing '+a;send();
    try{
      const file=await verified();
      if(a==='develop'){
        const yes=await vscode.window.showWarningMessage('Run the configured Jira Copilot development cycle? It can send BR content to Copilot, push a BR branch and create a pull request. Saved Dev Workspace settings determine the target repository when configured; otherwise the runner .env is used.',{modal:true},'Start development');
        if(yes!=='Start development'){busy=false;message='Cancelled';send();return;}
      }
      if(disposed){busy=false;return;}
      const saved=await settings.load(ctx);
      const useSaved=!!saved.JIRA_BASE_URL;
      if(useSaved&&a!=='test')args.push('--config-stdin');
      output='';if(a==='status'){brs=[];checks=[];}
      const env={PATH:'/usr/local/bin:/usr/bin:/bin',HOME:process.env.HOME||'',LANG:'C.UTF-8',PYTHONUNBUFFERED:'1'};
      message='Running '+a;send();
      child=spawn('/usr/bin/python3',[file,...args],{cwd:path.dirname(file),env,shell:false,detached:true,stdio:[useSaved&&a!=='test'?'pipe':'ignore','pipe','pipe']});
      if(useSaved&&a!=='test'){child.stdin.on('error',()=>{});child.stdin.end(JSON.stringify(settings.runnerConfig(saved)));}
      const decoder=new StringDecoder('utf8');let pending='';
      function consume(chunk,final=false){
        pending+=chunk;const lines=pending.split(/\r?\n/);pending=final?'':lines.pop();
        for(const line of lines){
          if(a==='status'){const row=parseStatus(line);if(row?.kind==='br')brs.push(row);if(row?.kind==='check')checks.push(row);}
          append(line);
        }
        if(pending.length>MAX_LOG)pending=pending.slice(-MAX_LOG);
      }
      child.stdout.on('data',chunk=>consume(decoder.write(chunk)));
      let stderr=false;child.stderr.on('data',()=>{if(!stderr){stderr=true;append('Runner emitted stderr; inspect its private log on the Linux host.');}});
      child.once('error',()=>{message='Unable to start Python runner.';send();});
      child.once('close',(code,sig)=>{
        consume(decoder.end(),true);clearTimeout(stopTimer);stopTimer=null;child=null;busy=false;
        message=code===0?'Finished successfully':('Runner stopped or failed: '+(sig||code));send();
      });
    }catch(e){busy=false;message=clean(e.message);send();}
  }
  const command=vscode.commands.registerCommand('atgvAssist.devWorkspace',()=>{
    if(panel){panel.reveal();send();return;}
    runner=ctx.globalState.get(STORAGE,'');message=supported?'Ready':'Configure credentials and check access locally. Development requires Linux or Remote SSH.';
    panel=vscode.window.createWebviewPanel('atgvDevWorkspace','ATGV: Dev Workspace',vscode.ViewColumn.One,{enableScripts:true,retainContextWhenHidden:true,localResourceRoots:[]});
    panel.webview.html=html();panel.webview.onDidReceiveMessage(m=>{if(m&&typeof m.action==='string')void action(m.action,m).catch(e=>{message=clean(e.message);send();});});
    panel.onDidDispose(()=>{panel=null;});
  });
  ctx.subscriptions.push(command,{dispose(){disposed=true;stop();panel?.dispose();}});
}
module.exports={register,argumentsFor,parseStatus,clean,html};
