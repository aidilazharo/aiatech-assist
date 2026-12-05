'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const crypto=require('node:crypto');
const setup=require('../src/lib/startup-setup');
const root=path.join(__dirname,'..');
const ui=fs.readFileSync(path.join(root,'media/start.js'),'utf8');
const html=fs.readFileSync(path.join(root,'src/lib/webview/dashboard-html.js'),'utf8');
const runtime=fs.readFileSync(path.join(root,'src/lib/runtime/extension-runtime.js'),'utf8');

function pageFixture(){
 const nodes=new Map(),sent=[];
 const node=id=>{
  if(!nodes.has(id)){
   const classes=new Set();
   nodes.set(id,{id,value:'',textContent:'',className:'',disabled:false,dataset:{},children:[],attrs:{},events:{},
    classList:{toggle:(name,on)=>on?classes.add(name):classes.delete(name),contains:name=>classes.has(name),add:name=>classes.add(name),remove:name=>classes.delete(name)},
    setAttribute(name,value){this.attrs[name]=value;},focus(){this.focused=true;},
    addEventListener(name,fn){this.events[name]=fn;},append(...children){this.children.push(...children);},replaceChildren(){this.children=[];},
    querySelectorAll(){return this.children.filter(child=>child.open);}
   });
  }
  return nodes.get(id);
 };
 const segment=(start,end)=>{const a=ui.indexOf(start),b=ui.indexOf(end,a);assert.ok(a>=0&&b>a,start);return ui.slice(a,b);};
 const source=[
  "const startupFieldMap={jiraUrl:'startupJiraUrl',email:'startupEmail',githubUrl:'startupGithubUrl',projectRepository:'startupProjectRepository'};",
  "let startupSetupRequired=true,startupPage=1,startupVerifying=false,startupInstallingModule='',startupConnectionVerified=false,startupConnectionEditSnapshot=null,startupScanComplete=true,startupFormInitialized=false,startupReturnToConnections=false,startupPrereqRequested=true,startupOpenStackId='',startupCopilotModalOpen=false;",
  "let startupConnectionCheckSequence=0,startupConnectionCheckPending=false,startupConnectionHealthError=false,startupConnectionTestFinished=false,startupMappingDraft=null,startupMappingProjectId='',startupProjectMappings={};const startupConnectionCheckResults=new Map();",
  "const STARTUP_CONNECTION_CHECK_LABELS=[['jira','Jira API'],['confluence','Confluence API'],['github','GitHub account'],['organization','GitHub organization'],['project','Project repository · optional'],['extension','Extension · read required / write optional'],['library','Library · read required / write optional'],['extension-releases','Extension releases · optional'],['library-releases','Library releases · optional']];function updateStartupIssueSummary(){}",
  "let startupProceedMode='',startupStackData=null,gateBusy=false,gateError='',workspaceOpened=false,opening={phase:'search'};",
  segment('function startupRing(', 'function updateStartupStackProgress('),
  segment('function startupPayload(){','function renderStartupPermissionRows('),
  'function renderStartupMappings(){}', // separately exercised by the startup mapping regression test
  segment('function renderStartupPage(){','function renderStartupStackReadiness('),
  segment('function invalidateStartupConnection(){',"for(const id of Object.values(startupFieldMap))"),
  segment("$('startupConnectionForm').addEventListener('submit'", "$('startupProceed').addEventListener('click'"),
  'function receive(message){',
  segment(" if(message.type==='startupConnectionCheck'", " if(message.type==='startupProceedResult'"),
  '}',
  'return {renderStartupConfig,renderStartupPage,toggleStartupConnectionEdit,checkSavedStartupConnections,receive,showConnections:()=>{startupPage=1;renderStartupPage();},isVerified:()=>startupConnectionVerified};'
 ].join('\n');
 const document={createElement:tag=>({tag,dataset:{},style:{},children:[],textContent:'',attributes:{},open:false,
  setAttribute(name,value){this.attributes[name]=value;},append(...children){this.children.push(...children);}})};
 const create=new Function('$','document','read','send','updateHeaderUserName','extensionSettings','startupScanPercent','renderStartupScanPlaceholders',source);
 return {node,sent,page:create(node,document,id=>node(id).value,(type,extra)=>sent.push({type,...extra}),()=>{},{jira:{}},()=>{},()=>{})};
}
const config={required:true,verified:true,saved:{jiraUrl:'https://example.atlassian.net',email:'person@example.com',githubUrl:'https://github.com/aiamalaysia',projectRepository:'my-fow-technology-app-techassists'},defaults:setup.DEFAULTS};
test('Verified connection settings expose a manual read-only test',()=>{
 const field=html.match(/<div class="field"><label for="startupGithubToken">[\s\S]*?<\/button><\/div><\/div>/)?.[0]||'';
 assert.match(field,/<div class="startup-token-input startup-verified-input"><input[^>]*id="startupGithubToken"[^>]*><span id="startupGithubTokenVerified"[^]*?<\/span><button[^>]*id="startupGithubTokenInfo"/);
 assert.match(html,/<div class="atgv-startup-actions">[^\n]*id="startupEditConnections"/);
 assert.match(html,/<div class="startup-token-input startup-verified-input"><input[^>]*id="startupAtlassianToken"[^>]*><span id="startupAtlassianTokenVerified"[^]*?<\/span><button[^>]*id="startupAtlassianTokenInfo"/);
 const {node,sent,page}=pageFixture();
 page.renderStartupConfig(config);page.showConnections();
 assert.equal(sent.length,0,'saved checks are only run on request');
 assert.equal(node('startupConnectionChecks').children.length,0,'idle checks must not appear in the interface');
 assert.equal(node('startupConnectionProgress').children.length,0,'progress is hidden until a check starts');
 assert.equal(node('startupTestSavedConnections').classList.contains('hidden'),false);
 assert.equal(node('startupTestSavedConnections').disabled,false);
 assert.equal(node('startupTestSavedConnections').title,'Rerun Test');
 page.checkSavedStartupConnections();
 assert.equal(sent.at(-1).type,'startupCheckConnections');
 assert.equal(sent.at(-1).force,true);
 assert.equal(node('startupTestSavedConnections').disabled,true);
 assert.deepEqual(Object.keys(sent.at(-1).settings).sort(),['email','githubUrl','jiraUrl','projectRepository']);
 assert.equal(node('startupEditConnections').textContent,'Edit');
 assert.equal(node('startupEditConnections').classList.contains('hidden'),false);
 assert.equal(node('startupJiraUrl').disabled,true);
});
test('Editing keeps draft values through stale state and failed tests return to Edit',()=>{
 const {node,sent,page}=pageFixture();
 page.renderStartupConfig(config);page.showConnections();
 const staleRequest=0;
 page.toggleStartupConnectionEdit();
 assert.equal(page.isVerified(),false);
 assert.equal(node('startupProceed').disabled,true,'Next waits for verified connections');
 assert.equal(node('startupTestConnections').disabled,false);
 for(const id of ['startupJiraUrl','startupEmail','startupAtlassianToken','startupGithubUrl','startupProjectRepository','startupGithubToken'])assert.equal(node(id).disabled,false,id);
 node('startupJiraUrl').value='https://other.atlassian.net';node('startupAtlassianToken').value='temporary-atl';
 node('startupGithubToken').value='temporary-git';
 page.renderStartupConfig(config);page.showConnections();
 page.receive({type:'startupConnectionHealthResult',requestId:staleRequest,success:true});
 assert.equal(page.isVerified(),false);assert.equal(node('startupJiraUrl').value,'https://other.atlassian.net');
 node('startupConnectionForm').events.submit({preventDefault(){}});
 const attempt=sent.at(-1);
 assert.equal(attempt.type,'startupTestConnections');assert.equal(attempt.settings.jiraUrl,'https://other.atlassian.net');
 assert.equal(attempt.atlassianToken,'temporary-atl');assert.equal(attempt.githubToken,'temporary-git');
 page.toggleStartupConnectionEdit();assert.equal(page.isVerified(),false,'cannot cancel while a save is in flight');
 page.receive({type:'startupConnectionsResult',requestId:attempt.requestId,success:false,message:'Cannot connect'});
 assert.equal(node('startupGithubToken').value,'temporary-git');
 assert.equal(node('startupEditConnections').textContent,'Edit');
 page.toggleStartupConnectionEdit();
 assert.equal(node('startupJiraUrl').value,'https://other.atlassian.net');
 assert.equal(node('startupJiraUrl').disabled,false);
 assert.equal(page.isVerified(),false);assert.equal(node('startupProceed').disabled,true);
 assert.equal(sent.length,1,'editing does not repeat a network test');
});
test('Successful re-verification clears tokens and locks all edited fields',()=>{
 const {node,sent,page}=pageFixture();page.renderStartupConfig(config);page.showConnections();page.toggleStartupConnectionEdit();
 node('startupEmail').value='new@example.com';node('startupAtlassianToken').value='new-secret';node('startupGithubToken').value='new-git';
 node('startupConnectionForm').events.submit({preventDefault(){}});
 const request=sent.at(-1);page.receive({type:'startupConnectionsResult',requestId:request.requestId,success:true,message:'Verified',checks:[]});
 assert.equal(page.isVerified(),true);assert.equal(node('startupEmail').value,'new@example.com');
 assert.equal(node('startupAtlassianToken').value,'');assert.equal(node('startupGithubToken').value,'');
 assert.equal(node('startupEmail').disabled,true);assert.equal(node('startupEditConnections').textContent,'Edit');
 assert.equal(node('startupProceed').disabled,false);
});
test('A failed connection test remains visible across state refreshes',()=>{
 const {node,sent,page}=pageFixture();page.renderStartupConfig(config);page.showConnections();page.checkSavedStartupConnections();
 const request=sent.at(-1);page.receive({type:'startupConnectionHealthResult',requestId:request.requestId,success:false,checks:[{id:'confluence',label:'Confluence API',state:'error',message:'Server responded (HTTP 404).',url:'https://example.atlassian.net/wiki/api/v2/spaces'}]});
 page.renderStartupConfig(config);page.showConnections();
 assert.match(node('startupConnectionMessage').textContent,/connections need attention/i);
 assert.match(node('startupConnectionChecks').children[0].children[1].textContent,/HTTP 404/);
 assert.equal(node('startupConnectionChecks').children[0].children[0]._atgvProgress.number.textContent,'!');
});
test('checks display sequentially and each successful check disappears immediately',()=>{
 const {node,sent,page}=pageFixture();page.renderStartupConfig(config);page.showConnections();page.checkSavedStartupConnections();
 const request=sent.at(-1),receive=(check)=>page.receive({type:'startupConnectionCheck',requestId:request.requestId,check});
 const jira={id:'jira',label:'Jira API',state:'pending',message:'Checking…'};
 receive(jira);
 assert.equal(node('startupConnectionProgress').children.length,1);
 assert.equal(node('startupConnectionProgress').children[0].children[0].children[0].textContent,'Jira API');
 assert.equal(node('startupConnectionChecks').children.length,1);
 assert.equal(node('startupConnectionChecks').children[0].tag,'details');
 receive({...jira,state:'ok',message:'Reachable and verified.'});
 assert.equal(node('startupConnectionProgress').children.length,0,'successful check should vanish');
 assert.equal(node('startupConnectionChecks').children.length,0,'successful check should vanish from prerequisites');
 const confluence={id:'confluence',label:'Confluence API',state:'pending',message:'Checking…'};
 receive(confluence);
 assert.equal(node('startupConnectionProgress').children.length,1);
 assert.equal(node('startupConnectionProgress').children[0].children[0].children[0].textContent,'Confluence API');
 receive({...confluence,state:'ok',message:'Reachable and verified.'});
 assert.equal(node('startupConnectionProgress').children.length,0);
 const github={id:'github',label:'GitHub account',state:'error',message:'HTTP 403'};
 receive(github);
 assert.equal(node('startupConnectionProgress').children.length,1,'failed check is retained for troubleshooting');
 assert.equal(node('startupConnectionChecks').children.length,1);
 assert.match(node('startupConnectionChecks').children[0].children[1].textContent,/HTTP 403/);
 receive({...github,state:'ok',message:'Reachable and verified.'});
 assert.equal(node('startupConnectionProgress').children.length,0,'repaired check is hidden');
 assert.equal(node('startupConnectionChecks').children.length,0);
});

function hostFixture(failures={}){
 const events=[],writes=[],progress=[],urls=[];
 const secrets=new Map();
 const normalized=require('../src/projects').normalizeExtensionSettings;
 const context={
  startupSessionVerified:true,startupVerifiedSignature:'old',startupSetup:setup,extensionSettings:{},activeProject:null,pendingStartupGithubBinding:null,
  cfg:()=>({get:()=>undefined}),normalizeExtensionSettings:normalized,
  projectConfig:(_p,settings)=>({get:key=>key==='github.apiUrl'?'https://api.github.com':settings[key.split('.')[0]]?.[key.split('.')[1]]||''}),
  validateUrl:s=>s,globalSecretKey:k=>k,readToken:async k=>k==='atlassian'?'saved-atl':'saved-git',
  storeToken:async(kind)=>writes.push('token:'+kind),
  persistConnectionSettings:async ({extension})=>{if(extension)context.extensionSettings=extension;writes.push('setting');},
  startupSavedConnectionFields:()=>setup.DEFAULTS,
  STARTUP_VERIFIED_SECRET:'atgv-test-startup-verified',
  testJiraConnection:async()=>{events.push('jira');if(failures.jira)throw failures.jira;return {displayName:'Tester'};},
  requestJson:async url=>{
   urls.push(url);
   if(failures.projectUrl&&url===failures.projectUrl)throw Error('HTTP 404 inaccessible');
   const id=url.includes('/api/v2/spaces')?'confluence':url.endsWith('/user')?'github':url.includes('/users/')?'organization':url.includes('/releases?')?'releases':url.includes('/repos/')?'library':'jira-probe';
   events.push(id);if(failures[id])throw failures[id];
   if(id==='confluence')return {results:[]};
   if(id==='github')return {login:'tester'};
   if(id==='organization')return {login:url.split('/').pop()};
   if(id==='releases')return [];
   if(id==='library'){
    if(url.endsWith('/branches/main'))return {name:'main'};
    if(url.endsWith('/branches?per_page=1'))return failures.empty?[]:[{name:'develop'}];
    const match=url.match(/\/repos\/([^/]+)\/([^/]+)$/);
    if(!match)throw Error('Unexpected GitHub repository resource '+url);
    return {full_name:match[1]+'/'+match[2],permissions:{pull:!failures.readDenied,push:!failures.readonly}};
   }
   return {};
  },
  sdlcCatalog:{normalizeConfig:c=>c,remoteInfo:async()=>({sha:'1234567890123456789012345678901234567890'})},
  context:{globalState:{update:async()=>writes.push('setting')},secrets:{
   get:async key=>secrets.get(key),
   store:async(key,value)=>{secrets.set(key,value);writes.push('secret');},
   delete:async key=>{secrets.delete(key);writes.push('secret:delete');}
  }},
  scheduleCatalogChecks:()=>{},pendingTests:{},catalogRemote:null,catalogLastCheck:'',catalogLastError:'',
  sha:value=>crypto.createHash('sha256').update(String(value)).digest('hex')
 };
 const a=runtime.indexOf('function startupConnectionFailure('),b=runtime.indexOf('\nasync function dashboardState()',a);
 assert.ok(a>0&&b>a);vm.createContext(context);vm.runInContext(runtime.slice(a,b),context);
 return {context,events,writes,progress,urls,run:(options={})=>context.testAndSaveStartupConnections({settings:setup.DEFAULTS,atlassianToken:'test-atl',githubToken:'test-git'},{...options,onProgress:item=>progress.push(item)})};
}
test('All service checks complete after multiple failures, with meaningful safe diagnostics and no writes',async()=>{
 const network=Object.assign(new Error('fetch failed'),{cause:{code:'ENOTFOUND'}});
 const h=hostFixture({jira:new Error('HTTP 401 bad token test-atl'),confluence:new Error('HTTP 404 no access'),github:network});
 const result=await h.run();
 assert.equal(result.success,false);assert.equal(result.checks.length,9);assert.equal(h.progress.length,18);
 for(const id of ['jira','confluence','github','organization','library'])assert.ok(h.events.includes(id),id);
 assert.match(result.checks.find(x=>x.id==='jira').message,/HTTP 401/);
 assert.match(result.checks.find(x=>x.id==='confluence').message,/HTTP 404/);
 assert.match(result.checks.find(x=>x.id==='github').message,/Cannot connect/);
 assert.equal(result.checks.find(x=>x.id==='organization').state,'ok');
 assert.deepEqual(h.writes,[]);assert.doesNotMatch(JSON.stringify(result),/test-atl|test-git/);
});
test('Read-only connection test uses saved credentials without storing settings or tokens',async()=>{
 const h=hostFixture();
 const result=await h.context.testAndSaveStartupConnections({settings:setup.DEFAULTS},{save:false,onProgress:item=>h.progress.push(item)});
 assert.equal(result.success,true);assert.equal(result.checks.length,9);
 assert.ok(result.checks.every(check=>check.state==='ok'));
 assert.deepEqual(h.writes,[]);assert.equal(h.context.startupSessionVerified,true);
 assert.equal(h.context.startupVerifiedSignature,'old');
});


test('GitHub read-only PAT is sufficient to save all required connections',async()=>{
 const h=hostFixture({readonly:true});
 const result=await h.run();
 assert.equal(result.success,true,result.message);
 assert.ok(h.writes.includes('setting'),'a read-only PAT must not block saving settings');
 assert.equal(h.context.pendingStartupGithubBinding?.fields.repo,setup.DEFAULTS.projectRepository);
 for(const key of ['extension','library']){
  const row=result.checks.find(check=>check.id===key);
  assert.equal(row.state,'ok');
  assert.match(row.message,/read verified/i);
  assert.match(row.message,/write access is optional/i);
 }
 assert.equal(h.events.filter(event=>event==='releases').length,2,'only the two optional release mirror checks should request releases');
});
test('GitHub source read denial is advisory; Jira and Confluence can still authorize Next',async()=>{
 const h=hostFixture({readDenied:true});
 const result=await h.run();
 assert.equal(result.success,true);
 for(const key of ['extension','library']){
  const row=result.checks.find(check=>check.id===key);
  assert.equal(row.state,'error');
  assert.equal(row.required,false);
  assert.match(row.message,/read|permission/i);
 }
 assert.match(result.message,/GitHub checks need attention.*optional/i);
 assert.ok(h.writes.includes('setting'),'settings must save after Atlassian verification despite Github read failure');
});
test('GitHub account, organization and source HTTP 403 failures stay visible but never block Next',async()=>{
 const denied=new Error('HTTP 403 forbidden');
 const h=hostFixture({github:denied,organization:denied,library:denied});
 const result=await h.run();
 assert.equal(result.success,true,result.message);
 assert.equal(result.checks.find(row=>row.id==='jira').state,'ok');
 assert.equal(result.checks.find(row=>row.id==='confluence').state,'ok');
 for(const key of ['github','organization','extension','library']){
  const row=result.checks.find(item=>item.id===key);
  assert.equal(row.required,false);
  assert.equal(row.state,'error');
 }
 assert.ok(h.writes.includes('setting'));
 assert.ok(!h.writes.includes('token:github'),'unverified PAT must not overwrite stored credentials');
});
test('A missing GitHub token does not prevent startup setup when Atlassian connections pass',async()=>{
 const h=hostFixture();
 h.context.readToken=async kind=>kind==='atlassian'?'saved-atl':undefined;
 const result=await h.context.testAndSaveStartupConnections({settings:setup.DEFAULTS,atlassianToken:'test-atl',githubToken:''});
 assert.equal(result.success,true,result.message);
 assert.equal(result.checks.find(row=>row.id==='jira').state,'ok');
 assert.equal(result.checks.find(row=>row.id==='confluence').state,'ok');
 assert.equal(result.checks.find(row=>row.id==='github').state,'error');
 assert.match(result.message,/GitHub checks need attention/);
 assert.ok(h.writes.includes('setting'));
});
test('Optional release checks can fail without blocking read-only source access',async()=>{
 const h=hostFixture({readonly:true,releases:new Error('HTTP 403 release download not allowed')});
 const result=await h.run();
 assert.equal(result.success,true,result.message);
 assert.equal(result.checks.find(check=>check.id==='extension-releases').state,'error');
 assert.equal(result.checks.find(check=>check.id==='library-releases').state,'error');
 assert.equal(result.checks.find(check=>check.id==='extension').state,'ok');
 assert.equal(result.checks.find(check=>check.id==='library').state,'ok');
});

test('personal project switching checks the selected repo, not AIA distribution, and supports non-main and empty repos',async()=>{
 const h=hostFixture({empty:true});
 const settings={...setup.DEFAULTS,githubUrl:'github.com/aidilazharo',projectRepository:'tech-cockpit'};
 const first=await h.context.testAndSaveStartupConnections({settings},{save:false});
 assert.equal(first.checks.find(row=>row.id==='project').state,'ok');
 assert.match(first.message,/Empty repository/);
 const second=await h.context.testAndSaveStartupConnections({settings:{...settings,projectRepository:'tech-cockpit-new'}},{save:false});
 assert.equal(second.checks.find(row=>row.id==='project').state,'ok');
 assert.match(second.message,/tech-cockpit-new/);
 assert.ok(h.urls.includes('https://api.github.com/repos/aidilazharo/tech-cockpit/branches?per_page=1'));
 assert.ok(h.urls.includes('https://api.github.com/repos/aidilazharo/tech-cockpit-new/branches?per_page=1'));
 assert.ok(!h.urls.some(url=>url.includes('/repos/aiamalaysia/')));
 assert.deepEqual(h.writes,[]);
});
test('project branch endpoint failure is advisory and identifies the exact endpoint',async()=>{
 const endpoint='https://api.github.com/repos/aidilazharo/tech-cockpit-new/branches?per_page=1';
 const h=hostFixture({projectUrl:endpoint});
 const settings={...setup.DEFAULTS,githubUrl:'github.com/aidilazharo',projectRepository:'tech-cockpit-new'};
 const result=await h.context.testAndSaveStartupConnections({settings},{save:false});
 const row=result.checks.find(check=>check.id==='project');
 assert.equal(result.success,true);
 assert.equal(row.state,'error');assert.equal(row.url,endpoint);
 assert.match(row.message,/HTTP 404/);assert.ok(row.message.includes(endpoint));
 assert.equal(result.checks.some(check=>check.id==='extension'),false);
});
test('personal project with a non-main branch verifies without requiring main',async()=>{
 const h=hostFixture();
 const settings={...setup.DEFAULTS,githubUrl:'github.com/aidilazharo',projectRepository:'tech-cockpit-new'};
 const result=await h.context.testAndSaveStartupConnections({settings},{save:false});
 assert.equal(result.checks.find(row=>row.id==='project').state,'ok');
 assert.ok(!h.urls.some(url=>url.endsWith('/branches/main')));
});

test('connection actions align beneath fields and verification ticks follow saved evidence',()=>{
 const {node,page}=pageFixture();
 const verifiedChecks={jira:true,confluence:true,github:true,organization:true,project:true};
 node('overviewJiraProjectKey').value='TC';node('overviewConfluenceSpaceKey').value='TC';
 page.renderStartupConfig({...config,verifiedChecks});page.showConnections();
 for(const id of ['startupJiraUrl','startupEmail','startupAtlassianToken','startupGithubUrl','startupProjectRepository','startupGithubToken','overviewJiraProjectKey','overviewConfluenceSpaceKey'])
  assert.equal(node(id+'Verified').classList.contains('hidden'),false,id);
 assert.equal(node('startupProceedInfo').textContent,'');
 assert.equal(node('startupProceed').disabled,false);
 assert.match(html,/<div class="atgv-startup-actions"><button[^>]*id="startupPrevious"[^]*?id="startupEditConnections"[^]*?id="startupConnectionNextSlot"/);
 assert.match(html,/id="startupTestSavedConnections"[^>]*class="guide-icon-button hidden"/);
 page.toggleStartupConnectionEdit();
 assert.equal(node('startupProceed').classList.contains('hidden'),true);
 assert.equal(node('startupGithubTokenVerified').classList.contains('hidden'),true);
});
test('saved failed GitHub checks show red icons independently of successful organization check',()=>{
 const {node,page}=pageFixture();
 page.renderStartupConfig({...config,verifiedChecks:{github:false,organization:true,project:false}});page.showConnections();
 assert.equal(node('startupJiraUrlVerified').classList.contains('hidden'),false);
 for(const id of ['startupGithubTokenVerified','startupProjectRepositoryVerified']){
  assert.equal(node(id).classList.contains('hidden'),false);
  assert.equal(node(id).classList.contains('startup-field-error'),true);
 }
 assert.equal(node('startupGithubUrlVerified').classList.contains('startup-field-error'),false);
 assert.match(node('startupConnectionMessage').textContent,/GitHub checks need attention/);
});
test('legacy saved proofs show neutral unknown icons without automatically rerunning tests',()=>{
 const {node,page,sent}=pageFixture();
 page.renderStartupConfig(config);page.showConnections();
 for(const id of ['startupGithubTokenVerified','startupGithubUrlVerified','startupProjectRepositoryVerified']){
  assert.equal(node(id).classList.contains('hidden'),false);
  assert.equal(node(id).classList.contains('startup-field-unknown'),true);
 }
 assert.match(node('startupConnectionMessage').textContent,/status unavailable/);
 assert.equal(sent.length,0);
});
test('manual rerun changes error to success and leaves failed repository visible',()=>{
 const {node,page,sent}=pageFixture();
 page.renderStartupConfig({...config,verifiedChecks:{github:false,organization:true,project:false}});page.showConnections();
 page.checkSavedStartupConnections();
 const requestId=sent.at(-1).requestId;
 page.receive({type:'startupConnectionHealthResult',requestId,success:true,checks:[{id:'github',state:'ok'},{id:'organization',state:'ok'},{id:'project',state:'error',label:'Project repository',message:'HTTP 404'}]});
 assert.equal(node('startupGithubTokenVerified').classList.contains('startup-field-error'),false);
 assert.equal(node('startupProjectRepositoryVerified').classList.contains('startup-field-error'),true);
 assert.equal(node('startupProceed').disabled,false);
});
