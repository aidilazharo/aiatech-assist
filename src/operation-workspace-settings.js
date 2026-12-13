'use strict';
const {execFile}=require('node:child_process');
const fs=require('node:fs/promises');
const fsSync=require('node:fs');
const {nodeExecutable}=require('./platform-process');
const os=require('node:os');
const path=require('node:path');
const KEY='atgv.operation.credentials.v1';
const fields=[
 ['JIRA_BASE_URL','Jira URL','https://company.atlassian.net'],['JIRA_EMAIL','Jira account email',''],['JIRA_API_TOKEN','Jira API token','',true],['JIRA_EPICS','Optional BR root filter (Jira keys)','TC-100,TC-200'],['JIRA_ISSUE_TYPES','BR issue types','Story,Business Requirement'],['JIRA_READY_STATUSES','Ready statuses','Ready'],
 ['GITHUB_REPO','GitHub repository','owner/repository'],['REPO_GITHUB_LOGIN','Repository account username',''],['REPO_GITHUB_PAT','Repository PAT — read/write','',true],['REPO_GIT_AUTHOR_NAME','Commit author name',''],['REPO_GIT_AUTHOR_EMAIL','Commit author email',''],
 ...[1,2,3].flatMap(n=>[['DEV'+n+'_COPILOT_GITHUB_LOGIN','GitHub username',''],['DEV'+n+'_COPILOT_GITHUB_TOKEN','Copilot Requests PAT','',true]]),
 ['TEST_COMMAND','Project test command','npm test'],['JIRA_PROJECT_KEY','ATGV Jira project key','']
];
const secrets=new Set(fields.filter(f=>f[3]).map(f=>f[0]));
const defaults={JIRA_ISSUE_TYPES:'Story,Business Requirement',JIRA_READY_STATUSES:'Ready',TEST_COMMAND:''};
function login(value){return /^[A-Za-z0-9][A-Za-z0-9_-]{0,38}$/.test(value);}
function repo(value){return String(value||'').trim().replace(/^https:\/\/github\.com\//i,'').replace(/\/$/,'').replace(/\.git$/i,'');}
function origin(value){let u;try{u=new URL(value);}catch{throw Error('Jira URL must be a valid HTTPS origin.');}if(u.protocol!=='https:'||u.username||u.password||u.pathname!=='/'||u.search||u.hash)throw Error('Jira URL must be an HTTPS origin.');return u.origin;}
function merge(old,input,clear=[]){
 if(!input||typeof input!=='object'||Array.isArray(input))throw Error('Invalid configuration.');
 const result={...defaults};
 for(const [k] of fields){
  const value=input[k];
  if(value!==undefined&&(typeof value!=='string'||value.length>8192||/[\x00-\x1f]/.test(value)))throw Error('Invalid field: '+k);
  result[k]=secrets.has(k)?clear.includes(k)?'':value||old[k]||'':String(value??old[k]??defaults[k]??'').trim();
 }
 if(result.JIRA_BASE_URL)result.JIRA_BASE_URL=origin(result.JIRA_BASE_URL);
 result.GITHUB_REPO=repo(result.GITHUB_REPO);
 if(result.GITHUB_REPO&&!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(result.GITHUB_REPO))throw Error('Use owner/repository for GitHub.');
 if(result.JIRA_EPICS&&!result.JIRA_EPICS.split(',').every(k=>/^[A-Z][A-Z0-9_]{1,30}-[1-9][0-9]{0,11}$/.test(k.trim())))throw Error('Enter valid comma-separated Jira epic keys.');
 const identities=new Set(),tokens=new Set([result.REPO_GITHUB_PAT].filter(Boolean));
 for(const k of ['REPO_GITHUB_LOGIN',...[1,2,3].map(n=>'DEV'+n+'_COPILOT_GITHUB_LOGIN')])if(result[k]&&!login(result[k]))throw Error('Enter an actual GitHub username: '+k);
 for(const n of [1,2,3]){
  const prefix='DEV'+n+'_COPILOT_GITHUB_',name=result[prefix+'LOGIN'],token=result[prefix+'TOKEN'];
  if(name){if(identities.has(name.toLowerCase()))throw Error('Copilot developer usernames must be distinct.');identities.add(name.toLowerCase());}
  if(token){if(tokens.has(token))throw Error('Repository and Copilot tokens must be separate.');tokens.add(token);}
 }
 return result;
}
async function load(ctx){const raw=await ctx.secrets.get(KEY);return raw?JSON.parse(raw):{...defaults};}
function publicConfig(c){return {values:Object.fromEntries(fields.filter(f=>!f[3]).map(([k])=>[k,c[k]||''])),configured:Object.fromEntries([...secrets].map(k=>[k,!!c[k]]))};}
async function save(ctx,input,clear){const c=merge(await load(ctx),input,Array.isArray(clear)?clear:[]);await ctx.secrets.store(KEY,JSON.stringify(c));return publicConfig(c);}
const inheritedKeys=['JIRA_BASE_URL','JIRA_EMAIL','JIRA_API_TOKEN','JIRA_PROJECT_KEY','GITHUB_REPO','REPO_GITHUB_LOGIN','REPO_GITHUB_PAT'];
const projectKey=p=>KEY+'.project.'+p.scope;
function effectiveProject(saved,p){
 return merge({}, {...saved,...p.inherited,REPO_GIT_AUTHOR_NAME:saved.REPO_GIT_AUTHOR_NAME||p.authorName||'',REPO_GIT_AUTHOR_EMAIL:saved.REPO_GIT_AUTHOR_EMAIL||p.authorEmail||''});
}
async function loadProject(ctx,p){
 const raw=await ctx.secrets.get(projectKey(p));
 let saved=raw?JSON.parse(raw):{};
 if(!raw){
  const previous=await load(ctx);
  if(previous.GITHUB_REPO?.toLowerCase()===p.inherited.GITHUB_REPO.toLowerCase()&&previous.JIRA_BASE_URL===p.inherited.JIRA_BASE_URL&&previous.JIRA_EMAIL===p.inherited.JIRA_EMAIL)
   saved=Object.fromEntries(Object.entries(previous).filter(([k])=>!/^DEV[23]_/.test(k)&&!inheritedKeys.includes(k)));
 }
 p.check();return effectiveProject(saved,p);
}
function projectPublic(c,p){return {...publicConfig(c),inherited:inheritedKeys,project:p.name,repositoryPath:p.root||'Checkout will be recovered before pull'};}
async function saveProject(ctx,p,input,clear){
 const current=await loadProject(ctx,p),editable={};
 for(const [k] of fields)if(k!=='TEST_COMMAND'&&!inheritedKeys.includes(k)&&Object.hasOwn(input||{},k))editable[k]=input[k];
 const next=effectiveProject(merge(current,editable,Array.isArray(clear)?clear.filter(k=>!inheritedKeys.includes(k)):[]),p);
 const stored=Object.fromEntries(Object.entries(next).filter(([k])=>!inheritedKeys.includes(k)));
 p.check();await ctx.secrets.store(projectKey(p),JSON.stringify(stored));
 return projectPublic(next,p);
}
function runnerConfig(c){
 const accounts=[];
 for(const n of [1,2,3]){
  const login=c['DEV'+n+'_COPILOT_GITHUB_LOGIN'],token=c['DEV'+n+'_COPILOT_GITHUB_TOKEN'];
  if(!login&&!token)continue;
  if(!login||!token)throw Error('Complete the login and token for DEV'+n+' or clear both fields.');
  accounts.push('DEV'+n);
 }
 const result=Object.fromEntries(fields.map(([k])=>[k,c[k]||'']));
 return {...result,ACCOUNTS:(accounts.length?accounts:['LOCAL']).join(','),TEST_NETWORK:'no',MAX_BRS_PER_RUN:'1'};
}

function readLocalGit(folder,args){
 return new Promise(resolve=>execFile('git',['-C',folder,...args],{timeout:10000,maxBuffer:512000,windowsHide:true,shell:false},(err,out)=>resolve(err?'':String(out||'').trim())));
}
async function resolveDevelopmentConfig(c,folder,readGit=readLocalGit){
 const next={...c};
 if(folder){
  if(!next.REPO_GIT_AUTHOR_NAME)next.REPO_GIT_AUTHOR_NAME=await readGit(folder,['config','--get','user.name']);
  if(!next.REPO_GIT_AUTHOR_EMAIL)next.REPO_GIT_AUTHOR_EMAIL=await readGit(folder,['config','--get','user.email']);

 }
 return merge({},next);
}
function developmentMissing(c,{copilot=true}={}){
 const missing=[];
 if(copilot)runnerConfig(c);
 if(!String(c.REPO_GIT_AUTHOR_NAME||'').trim())missing.push('Commit author name (Git user.name)');
 if(!/^[^\s<>@]+@[^\s<>@]+$/.test(String(c.REPO_GIT_AUTHOR_EMAIL||'')))missing.push('Commit author email (Git user.email)');
 return missing;
}
function copilotEnvironment(home,token,base={}){
 const env={...base};
 for(const key of ['PATH','Path','SystemRoot','WINDIR','ComSpec','PATHEXT','LANG','LC_ALL'])if(process.env[key])env[key]=process.env[key];
 Object.assign(env,{HOME:home,USERPROFILE:home,APPDATA:home,LOCALAPPDATA:home,XDG_CONFIG_HOME:home,XDG_DATA_HOME:home,XDG_CACHE_HOME:home,TMPDIR:home,TEMP:home,TMP:home});
 delete env.COPILOT_GITHUB_TOKEN;delete env.GH_TOKEN;delete env.GITHUB_TOKEN;
 if(token)env.COPILOT_GITHUB_TOKEN=token;
 else{
  const actual=os.homedir();
  env.HOME=actual;env.USERPROFILE=process.env.USERPROFILE||actual;
  for(const k of ['APPDATA','LOCALAPPDATA','XDG_CONFIG_HOME','XDG_DATA_HOME','XDG_CACHE_HOME','COPILOT_HOME']){if(process.env[k])env[k]=process.env[k];else delete env[k];}
 }
 return env;
}
async function jsonRequest(url,auth,method='GET',data){
 const response=await fetch(url,{method,redirect:'error',signal:AbortSignal.timeout(20000),headers:{...auth,Accept:'application/json',...(data?{'Content-Type':'application/json'}:{})},...(data?{body:JSON.stringify(data)}:{})});
 if(!response.ok)throw Error('HTTP '+response.status);
 return response.json();
}
async function checks(c,action,report,request=jsonRequest){
 let ok=true;const emit=(name,result)=>{report({kind:'check',name,result,updated:new Date().toISOString()});if(result!=='PASS'&&result!=='NOT_PROVEN_READ_ONLY')ok=false;};
 const safe=async(name,fn)=>{try{await fn();emit(name,'PASS');return true;}catch(e){emit(name,/^HTTP \d{3}$/.test(e.message)?e.message:'FAIL / missing or invalid configuration');return false;}};
 if(action==='jira'||action==='access'||action==='accessRead'){
  let base,auth;const good=await safe('jira.authentication',async()=>{
   if(!c.JIRA_BASE_URL||!c.JIRA_EMAIL||!c.JIRA_API_TOKEN)throw Error('missing');
   base=origin(c.JIRA_BASE_URL);auth={Authorization:'Basic '+Buffer.from(c.JIRA_EMAIL+':'+c.JIRA_API_TOKEN).toString('base64')};
   const me=await request(base+'/rest/api/3/myself',auth);
   if(!me.accountId||me.active!==true||(me.emailAddress&&me.emailAddress.toLowerCase()!==c.JIRA_EMAIL.toLowerCase()))throw Error('identity');
  });
  if(good){
   const epics=String(c.JIRA_EPICS||'').split(',').map(x=>x.trim()).filter(Boolean);
   if(!epics.length){const key=String(c.JIRA_PROJECT_KEY||'');if(!/^[A-Z][A-Z0-9_]{1,30}$/.test(key))emit('jira.project','MISSING');else await safe('jira.project',async()=>{const project=await request(base+'/rest/api/3/project/'+key,auth);if(project.key!==key)throw Error('project identity');});}
   for(const epic of epics){
    if(!/^[A-Z][A-Z0-9_]{1,30}-[1-9][0-9]{0,11}$/.test(epic)){emit('jira.epics','INVALID');continue;}
    await safe('jira.'+epic+'.read',async()=>{const issue=await request(base+'/rest/api/3/issue/'+encodeURIComponent(epic)+'?fields=issuetype',auth);if(issue.key!==epic)throw Error('identity');});
    await safe('jira.'+epic+'.search',async()=>{const result=await request(base+'/rest/api/3/search/jql',auth,'POST',{jql:'parent = "'+epic+'" ORDER BY Rank ASC',fields:['parent'],maxResults:1});if(!Array.isArray(result.issues))throw Error('search');});
    try{
     const names=['BROWSE_PROJECTS','EDIT_ISSUES','TRANSITION_ISSUES','ADD_COMMENTS','ASSIGN_ISSUES'];
     const p=await request(base+'/rest/api/3/mypermissions?'+new URLSearchParams({issueKey:epic,permissions:names.join(',')}),auth);
     for(const name of names)report({kind:'check',name:'jira.'+epic+'.'+name,result:p.permissions?.[name]?.havePermission?'PASS':'DENIED',updated:new Date().toISOString()});
     if(!p.permissions?.BROWSE_PROJECTS?.havePermission)ok=false;
    }catch{emit('jira.'+epic+'.permissions','FAIL');}
   }
  }
 }
 if(['github','access','githubRead','accessRead'].includes(action)){
  const write=action==='github'||action==='access',base='https://api.github.com';
  const auth={...(c.REPO_GITHUB_PAT?{Authorization:'Bearer '+c.REPO_GITHUB_PAT}:{}),'X-GitHub-Api-Version':'2022-11-28'};
  const good=await safe('github.authentication',async()=>{
   if(!c.REPO_GITHUB_PAT){if(write)throw Error('Write PAT required');return;}
   if(!c.REPO_GITHUB_LOGIN)throw Error('missing');
   const me=await request(base+'/user',auth);
   if(me.login?.toLowerCase()!==c.REPO_GITHUB_LOGIN.toLowerCase())throw Error('identity');
  });
  if(good){
   const name=repo(c.GITHUB_REPO);
   if(!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(name))emit('github.repository','MISSING / INVALID');
   else{
    const url=base+'/repos/'+name.split('/').map(encodeURIComponent).join('/');
    const readable=await safe('github.repository',async()=>{
     const r=await request(url,auth);
     if(r.full_name?.toLowerCase()!==name.toLowerCase()||(!c.REPO_GITHUB_PAT&&r.private!==false)||(write&&r.permissions?.push!==true))throw Error('access');
    });
    if(readable){
     await safe('github.development',async()=>{await request(url+'/branches/development',auth);});
     if(write){
      await safe('github.pull_requests',async()=>{const p=await request(url+'/pulls?per_page=1',auth);if(!Array.isArray(p))throw Error('pulls');});
      emit('github.write_scope','NOT_PROVEN_READ_ONLY');
     }else{
      await safe('github.branches.read',async()=>{const b=await request(url+'/branches?per_page=1',auth);if(!Array.isArray(b))throw Error('branches');});
      emit('github.read_only','NOT_PROVEN_READ_ONLY');
     }
    }
   }
  }
 }
 if(action==='copilot'||action==='access'||action==='accessRead'){
  let count=0;
  for(const n of [1,2,3]){
   const name=c['DEV'+n+'_COPILOT_GITHUB_LOGIN'],token=c['DEV'+n+'_COPILOT_GITHUB_TOKEN'];
   if(!name&&!token)continue;count++;
   if(!name||!token){emit('copilot.DEV'+n,'MISSING');continue;}
   const status=await probe(token);
   emit('copilot.DEV'+n+'.request',status);
   if(status==='QUOTA_OR_RATE_LIMIT')break;
  }
  if(!count)emit('copilot.LOCAL.request',await probe(''));
 }
 return ok;
}

// Resolve the installed CLI using host paths, never the selected project or a shell shim.
// WinGet/MSI locations are also checked when the running VS Code has an old PATH.
function copilotCommand(args=[],{platform=process.platform,env=process.env,exists=file=>{try{return fsSync.statSync(file).isFile();}catch{return false;}},read=file=>fsSync.readFileSync(file,'utf8'),resolveNode=()=>nodeExecutable({platform,env,executable:exists})}={}){
 const win=platform==='win32',p=win?path.win32:path.posix;
 const dirs=[...String(win?env.Path||env.PATH||'':env.PATH||'').split(p.delimiter)];
 if(win){
  if(env.LOCALAPPDATA)dirs.push(p.join(env.LOCALAPPDATA,'GitHubCopilotCLI'),p.join(env.LOCALAPPDATA,'Microsoft','WinGet','Links'),p.join(env.LOCALAPPDATA,'Programs','GitHub Copilot CLI'));
  if(env.APPDATA)dirs.push(p.join(env.APPDATA,'npm'));
  for(const base of [env.ProgramFiles,env.ProgramW6432])if(base)dirs.push(p.join(base,'GitHubCopilotCLI'),p.join(base,'GitHub Copilot CLI'),p.join(base,'nodejs'));
 }else if(env.HOME)dirs.push(p.join(env.HOME,'.local','bin'));
 const folders=[...new Set(dirs.map(x=>String(x||'').trim().replace(/^"|"$/g,'')).filter(x=>p.isAbsolute(x)&&(!win||/^[A-Za-z]:\\/.test(x))))];
 for(const folder of folders){
  const bin=p.join(folder,win?'copilot.exe':'copilot');
  if(exists(bin))return {bin,args:[...args]};
 }
 // npm may expose only copilot.cmd. Resolve its installed package bin entry instead.
 if(win)for(const folder of folders){
  const root=p.join(folder,'node_modules','@github','copilot');
  try{
   const manifest=JSON.parse(read(p.join(root,'package.json')));
   const entry=typeof manifest.bin==='string'?manifest.bin:manifest.bin?.copilot;
   if(manifest.name!=='@github/copilot'||typeof entry!=='string'||p.isAbsolute(entry))continue;
   const file=p.resolve(root,entry),relative=p.relative(root,file);
   if(!relative||relative==='..'||relative.startsWith('..\\')||p.isAbsolute(relative)||!exists(file))continue;
   if(/\.exe$/i.test(file))return {bin:file,args:[...args]};
   if(/\.(?:[cm]?js)$/i.test(file))return {bin:resolveNode(),args:[file,...args]};
  }catch{}
 }
 const err=Error('Copilot CLI not found. Install GitHub Copilot CLI and restart VS Code.');err.code='CLI_NOT_FOUND';throw err;
}
function copilotFailureMessage(result){
 if(result==='CLI_NOT_FOUND')return 'Copilot CLI not installed or not found. On Windows run winget install --id GitHub.Copilot --exact, then restart VS Code.';
 if(result==='AUTH_OR_ENTITLEMENT')return 'Copilot authentication or entitlement failed. Run copilot login or set a Copilot Requests PAT in Settings.';
 if(result==='QUOTA_OR_RATE_LIMIT')return 'Copilot quota or rate limit reached. Retry later or configure another eligible Copilot account.';
 return 'Copilot CLI check: '+result+'. Check the CLI version and access.';
}
async function probe(token){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-copilot-probe-'));
 try{
  const env=copilotEnvironment(dir,token);
  const args=['-p','Reply with exactly COPILOT_ACCESS_OK and nothing else. Do not use tools.','--silent','--available-tools=view','--deny-tool=read,write,shell','--no-ask-user','--no-auto-update','--no-custom-instructions','--disable-builtin-mcps','--disable-mcp-server','computer-use','--sync-session=off'];
  args.push('--model','auto');
  let command;try{command=copilotCommand(args);}catch(error){if(error.code==='CLI_NOT_FOUND')return 'CLI_NOT_FOUND';throw error;}
  return await new Promise(resolve=>execFile(command.bin,command.args,{cwd:dir,env,timeout:90000,maxBuffer:128000,windowsHide:true,shell:false},(error,out,err)=>{
   if(!error&&String(out).trim()==='COPILOT_ACCESS_OK')return resolve('PASS');
   if(error?.code==='ENOENT')return resolve('CLI_NOT_FOUND');
   const msg=String(out||'')+String(err||'');
   resolve(/quota|rate.limit|usage.limit|HTTP 429/i.test(msg)?'QUOTA_OR_RATE_LIMIT':/unauthorized|authentication|invalid token|HTTP 40[13]/i.test(msg)?'AUTH_OR_ENTITLEMENT':error?.killed?'TIMEOUT':'FAIL');
  }));
 }finally{await fs.rm(dir,{recursive:true,force:true}).catch(()=>{});}
}
function markup(){
 const field=k=>{const f=fields.find(x=>x[0]===k);return '<label>'+f[1]+'<input id="'+k+'" type="'+(f[3]?'password':'text')+'" autocomplete="off" placeholder="'+f[2]+'">'+(f[3]?'<small id="hint-'+k+'"></small><label class="clear"><input type="checkbox" id="clear-'+k+'"> Remove saved token</label>':'')+'</label>';};
 const group=(title,keys)=>'<section><h2>'+title+'</h2><div class="fields">'+keys.map(field).join('')+'</div></section>';
 return '<details id="settings" hidden><summary>Development settings</summary><p id="project-connection"></p><small>Jira and GitHub credentials are inherited from the active ATGV project. Manage inherited settings in ATGV Settings. Copilot PATs are optional; leave all three blank to use your signed-in local Copilot CLI. Git author is detected where available. Project-wide test commands and dependency installations are disabled. Blank editable token fields retain saved tokens.</small>'+
 group('Jira Connection',[...fields.slice(0,6).map(x=>x[0]),'JIRA_PROJECT_KEY'])+
 group('GitHub Repository',fields.slice(6,11).map(x=>x[0]))+'<small>Target branch: development (fixed).</small>'+
 '<h2>Copilot Developers</h2><small>AI model: Auto (always)</small><div class="developers">'+[1,2,3].map(n=>group('Developer '+n+' (optional)',['DEV'+n+'_COPILOT_GITHUB_LOGIN','DEV'+n+'_COPILOT_GITHUB_TOKEN'])).join('')+'</div>'+
 '<small>BR-specific acceptance checks use Node.js built-ins only. No npm tests or dependency installation.</small>'+'<div id="config-actions"><button data-action="save">Save Configuration</button> <button data-action="github">Check GitHub</button> <button data-action="copilot">Check Copilot</button> <label class="clear"><input id="show-tokens" type="checkbox"> Show entered tokens</label></div></details>';
}
const style='details{border:1px solid var(--vscode-panel-border);padding:14px;margin:14px 0}summary{cursor:pointer;font-weight:bold}section{border:1px solid var(--vscode-panel-border);padding:12px;margin:10px 0}section h2{margin:0 0 8px}.fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px}.fields label{display:flex;flex-direction:column;gap:4px}input{font:inherit;padding:7px;color:var(--vscode-input-foreground);background:var(--vscode-input-background);border:1px solid var(--vscode-input-border,var(--vscode-panel-border));min-width:0}.fields .clear,.clear{display:flex;flex-direction:row;align-items:center;gap:6px;font-size:11px}.developers{display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:8px}.developers .fields{grid-template-columns:1fr}#config-actions{display:flex;gap:8px;flex-wrap:wrap;align-items:center}';
function script(){return 'const settingsFields='+JSON.stringify(fields.filter(f=>f[0]!=='TEST_COMMAND').map(f=>[f[0],!!f[3]]))+';document.getElementById("show-tokens").addEventListener("change",e=>{for(const [k,secret] of settingsFields)if(secret)document.getElementById(k).type=e.target.checked?"text":"password"});document.querySelector("[data-action=save]").addEventListener("click",()=>{const values={},clear=[];for(const [k,secret] of settingsFields){values[k]=document.getElementById(k).value;if(secret&&document.getElementById("clear-"+k).checked)clear.push(k)}api.postMessage({action:"saveConfig",values,clear})});window.addEventListener("message",e=>{if(e.data.type!=="configuration")return;const c=e.data.config;document.getElementById("project-connection").textContent=c.project?"Project: "+c.project+" · "+c.repositoryPath:"Open an ATGV project first.";for(const [k,secret] of settingsFields){const el=document.getElementById(k),inherited=(c.inherited||[]).includes(k);el.value=secret?"":c.values[k]||"";el.readOnly=inherited;if(secret){document.getElementById("hint-"+k).textContent=(c.configured[k]?(inherited?"Inherited from ATGV":"Saved securely"):"Not configured");const clear=document.getElementById("clear-"+k);clear.checked=false;clear.disabled=inherited;clear.closest("label").hidden=inherited}}});';}
module.exports={merge,load,save,publicConfig,loadProject,saveProject,projectPublic,runnerConfig,checks,markup,style,script,resolveDevelopmentConfig,developmentMissing,copilotEnvironment,probe,copilotCommand,copilotFailureMessage};
