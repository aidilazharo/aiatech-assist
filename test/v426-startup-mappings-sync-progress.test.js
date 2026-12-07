'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const html=read('src/lib/webview/dashboard-html.js'),ui=read('media/start.js'),host=read('src/lib/runtime/extension-runtime.js');
test('startup connection cards are moved, not duplicated, and token help uses trusted host routes',()=>{
 const start=html.indexOf('id="startupConnectionForm"'),end=html.indexOf('id="landingView"');
 for(const id of ['overviewJiraConnection','overviewConfluenceConnection','startupAtlassianTokenInfo','startupGithubTokenInfo']){
  assert.equal((html.match(new RegExp('id="'+id+'"','g'))||[]).length,1);
  assert.ok(html.indexOf('id="'+id+'"')>start&&html.indexOf('id="'+id+'"')<end,id);
 }
 assert.doesNotMatch(html,/id="(?:gateQuery|gateSearch)"/);
 assert.match(html,/id="gateProjectsHeading"[^>]*>Projects</);
 assert.match(host,/https:\/\/id\.atlassian\.com\/manage-profile\/security\/api-tokens/);
 assert.match(host,/https:\/\/github\.com\/settings\/personal-access-tokens/);
 assert.match(host,/const project=await projectMappingTarget\(msg\)/);
 assert.match(host,/await storedStartupVerification\(\)/);
});
test('header sync progress reflects verified Jira and Confluence results only',()=>{
 const start=ui.indexOf('function renderHeaderSync('),end=ui.indexOf('function renderLiveRemoteState(',start);
 const attrs={},track={dataset:{},setAttribute:(k,v)=>attrs[k]=v},fill={style:{}};
 const render=new Function('$','activeId',ui.slice(start,end)+';return renderHeaderSync;')(id=>id==='atgvHeaderSync'?track:fill,'p');
 const verify=(value,expected)=>{render(value);assert.equal(fill.style.width,expected+'%');assert.equal(attrs['aria-valuenow'],String(expected));};
 verify({projectId:'p',phase:'running',results:{}},0);
 verify({projectId:'p',phase:'running',results:{GitHub:5,Jira:0}},50);
 verify({projectId:'p',phase:'partial',results:{Jira:0},errors:{Confluence:'404'}},50);
 verify({projectId:'p',phase:'ready',results:{Jira:1,Confluence:0}},100);
 verify({projectId:'p',phase:'offline',results:{Jira:1,Confluence:0}},0);
 verify({projectId:'other',phase:'ready',results:{Jira:1,Confluence:1}},0);
});

test('startup mapping renderer switches project scope, preserves selections and disables unverified actions',()=>{
 const a=ui.indexOf('function renderStartupMappings(){'),b=ui.indexOf('function renderOverviewSdlcPhases()',a);
 assert.ok(a>=0&&b>a);
 const nodes=new Map();
 const node=id=>{
  if(!nodes.has(id))nodes.set(id,{dataset:{},children:[],value:'',textContent:'',disabled:false,classList:{toggle(){}},replaceChildren(){this.children=[];},append(...items){this.children.push(...items);}});
  return nodes.get(id);
 };
 const doc={createElement:()=>({value:'',textContent:''})};
 const create=new Function('$','document','projects','startupProjectMappings',`
 let activeId='',startupMappingProjectId='',startupPreferredMappingProjectId='',startupConnectionVerified=false,startupConnectionTestFinished=false,startupVerifying=false,startupConnectionCheckPending=false,startupProceedMode='',startupMappingDraft=null;
 ${ui.slice(a,b)}
 return {render:renderStartupMappings,select:id=>activeId=id,prefer:id=>startupPreferredMappingProjectId=id,verify:v=>startupConnectionVerified=v};
 `);
 const projects=[{id:'a',name:'Project A'},{id:'b',name:'Project B'}];
 const mappings={a:{jira:{key:'AA',source:'project'},confluence:{key:'AC',source:'project'}},b:{jira:{key:'BB',source:'extension'},confluence:{key:'BC',source:'project'}}};
 const page=create(node,doc,projects,mappings);
 page.render();assert.equal(node('overviewJiraProjectKey').value,'');
 page.prefer('b');page.render();
 assert.equal(node('overviewJiraProjectKey').value,'BB');assert.equal(node('overviewConfluenceSpaceKey').value,'BC');
 assert.equal(node('overviewJiraProjectKey').dataset.projectId,'b');
 page.prefer('missing');page.render();assert.equal(node('overviewJiraProjectKey').value,'');
 page.prefer('b');
 page.select('a');page.render();
 assert.equal(node('overviewJiraProjectKey').value,'AA');assert.equal(node('overviewConfluenceSpaceKey').value,'AC');
 assert.equal(node('overviewJiraProjectKey').disabled,false);assert.equal(node('overviewConfluenceSpaceKey').disabled,false);
 page.verify(true);page.render();assert.equal(node('overviewJiraProjectKey').disabled,true);assert.equal(node('overviewConfluenceSpaceKey').disabled,true);
 page.select('b');page.render();
 assert.equal(node('overviewJiraProjectKey').value,'BB');assert.equal(node('overviewConfluenceSpaceKey').value,'BC');

 page.prefer('');projects.splice(1);page.render();assert.equal(node('overviewJiraProjectKey').value,'AA');
 projects.splice(0);page.render();assert.equal(node('overviewJiraProjectKey').value,'');assert.equal(node('overviewConfluenceSpaceKey').disabled,true);
 page.verify(false);page.render();assert.equal(node('overviewJiraProjectKey').disabled,false);assert.equal(node('overviewConfluenceSpaceKey').disabled,false);
 mappings['']={jira:{key:'DEFAULT'},confluence:{key:'DOCS'}};page.render();assert.equal(node('overviewJiraProjectKey').value,'DEFAULT');assert.equal(node('overviewConfluenceSpaceKey').value,'DOCS');
});

test('guide token help uses a modal without raw URLs; startup icons open official sites directly',()=>{
 const start=ui.indexOf('const tokenHelpLinks=Object.freeze('),end=ui.indexOf("for(const [id,provider] of [['guideJiraTokenLink'",start);
 assert.ok(start>=0&&end>start);
 const nodes=new Map(),sent=[];let restored=0;
 const node=id=>{if(!nodes.has(id))nodes.set(id,{open:false,events:{},value:'',textContent:'',focus(){},select(){},showModal(){this.open=true;},close(){this.open=false;},addEventListener(name,handler){this.events[name]=handler;}});return nodes.get(id);};
 const document={body:{appendChild(){}},activeElement:{isConnected:true,focus(){restored++;}}};
 const page=new Function('$','document','navigator','send',ui.slice(start,end)+';return {open:openTokenHelpModal};')(node,document,{},(type,payload)=>sent.push({type,...payload}));
 page.open('jira');assert.equal(node('tokenHelpModal').open,true);assert.equal(sent.length,0);
 assert.doesNotMatch(html,/id="tokenHelpUrl"/);
 node('tokenHelpCancel').events.click();assert.equal(node('tokenHelpModal').open,false);assert.equal(sent.length,0);assert.equal(restored,1);
 page.open('github');assert.equal(node('tokenHelpTitle').textContent,'GitHub personal access token');
 node('tokenHelpOpen').events.click();assert.deepEqual(sent,[{type:'guideTokenLink',provider:'github'}]);assert.equal(node('tokenHelpModal').open,false);
 page.open('constructor');assert.equal(node('tokenHelpModal').open,false);
 page.open('confluence');node('tokenHelpModal').events.cancel({preventDefault(){}});assert.equal(sent.length,1);assert.equal(node('tokenHelpModal').open,false);
 assert.match(html,/<dialog id="tokenHelpModal"[^>]*aria-labelledby="tokenHelpTitle"/);
 assert.match(ui,/startupGithubTokenInfo','github'\]\]\)\$\(id\)\.addEventListener\('click',\(\)=>send\('guideTokenLink',\{provider\}\)\)/);
 const guide=read('media/user-guide-controller.js');assert.match(guide,/guideStepTokenLink[^\n]*openTokenHelpModal\(provider\)/);
});

test('missing Library gate is mandatory after setup or workspace opening and does not accept unactivated checkout',()=>{
 const a=ui.indexOf('function libraryGateRequired(){'),b=ui.indexOf('function syncRequiredLibraryGate(){',a);
 const create=new Function('workspaceFolderAvailable','catalogState','workspaceOpened','startupSetupRequired',ui.slice(a,b)+';return libraryGateRequired();');
 assert.equal(create(true,{installed:{version:'1'},activeVerified:false},true,false),true);
 assert.equal(create(true,{activeVerified:false},false,false),true);
 assert.equal(create(true,{activeVerified:false},false,true),false);
 assert.equal(create(true,{activeVerified:true},true,false),false);
 assert.equal(create(false,{activeVerified:false},true,false),false);
 assert.match(html,/<dialog id="requiredLibraryModal"/);
 assert.match(ui,/requiredLibraryModal'\)\.addEventListener\('cancel',event=>event\.preventDefault\(\)\)/);
 assert.match(host,/dashboard\.webview\.html=html\(dashboard\.webview,\{resumeLibrary:vendorChanged&&!msg\.requiredLibrary\}\)/);
 assert.doesNotMatch(html,/id="startupMappingProject"|id="gateManual"|id="tokenHelpUrl"/);
});

test('page changes request fresh local Library verification and host validates active manifest',()=>{
 assert.match(ui,/send\('libraryGateCheck',\{requestId:\+\+libraryGateCheckSequence\}\)/);
 assert.match(host,/case 'libraryGateCheck':\{/);
 assert.match(host,/const manifest=await sdlcCatalog\.activeManifest\(workspace\)/);
 assert.match(host,/manifest\?\.version===active\.version/);
 assert.match(host,/!await verifiedActiveLibrary\(workspace,active\)/);
});

test('startup mappings use exact key labels without a project dropdown',()=>{
 const start=html.indexOf('id="startupConnectionForm"'),end=html.indexOf('</form>',start);
 assert.ok(start>=0&&end>start);
 const form=html.slice(start,end);
 assert.match(form,/<label for="overviewJiraProjectKey">JIRA Project Key<\/label>/);
 assert.match(form,/<label for="overviewConfluenceSpaceKey">Confluence Space Key<\/label>/);
 assert.match(form,/<input type="text" id="overviewJiraProjectKey"/);
 assert.match(form,/<input type="text" id="overviewConfluenceSpaceKey"/);
 assert.doesNotMatch(form,/Search All Jira Items|id="overviewJiraInventory"/);
 assert.doesNotMatch(ui,/\$\('overviewJiraInventory'\)/);
 assert.match(form,/id="startupProjectRepository"[\s\S]*?id="startupGithubToken"[\s\S]*?class="startup-project-mappings form-grid"[\s\S]*?id="overviewJiraProjectKey"[\s\S]*?id="overviewConfluenceSpaceKey"[\s\S]*?class="atgv-startup-actions"/);
 assert.doesNotMatch(form,/>Project mappings<|>Project setting<|id="overview(?:Jira|Confluence)MappingStatus"/);
 assert.doesNotMatch(form,/<select\b|id="startupMappingProject"/);
 assert.doesNotMatch(html,/id="tokenHelpUrl"|>Official website</);
});
test('startup token icons dispatch only the allowlisted provider, without a URL modal',()=>{
 const begin=ui.indexOf('for(const [id,provider] of [[\'guideJiraTokenLink\'');
 const end=ui.indexOf("$(\'gateSkip\').addEventListener",begin);
 assert.ok(begin>=0&&end>begin);
 const handlers={},sent=[],modals=[];
 new Function('$','send','openTokenHelpModal',ui.slice(begin,end))(id=>({addEventListener:(_,handler)=>handlers[id]=handler}),(type,data)=>sent.push({type,...data}),provider=>modals.push(provider));
 handlers.startupAtlassianTokenInfo();handlers.startupGithubTokenInfo();
 assert.deepEqual(sent,[{type:'guideTokenLink',provider:'jira'},{type:'guideTokenLink',provider:'github'}]);
 assert.deepEqual(modals,[]);
 handlers.guideJiraTokenLink();assert.deepEqual(modals,['jira']);
});

test('edited startup key is staged until Test & Save instead of opening another dialog',()=>{
 const a=ui.indexOf('function editStartupMapping('),b=ui.indexOf('for(const [id,kind]',a);
 const edit=new Function('startupMappingProjectId','let startupMappingDraft=null;'+ui.slice(a,b)+';return {edit:editStartupMapping,draft:()=>startupMappingDraft};')('p');
 const input={id:'overviewJiraProjectKey',value:' new ',dataset:{savedKey:'OLD',projectId:'p'},disabled:false};
 edit.edit(input,'jira');assert.equal(input.value,' new ');assert.equal(edit.draft().values[input.id],' new ');
 input.dataset.projectId='other';input.value='WRONG';edit.edit(input,'jira');assert.equal(edit.draft().values[input.id],' new ');
 input.dataset.projectId='p';input.disabled=true;input.value='DENIED';edit.edit(input,'jira');assert.equal(edit.draft().values[input.id],' new ');
});


test('empty startup project scope stages Jira and Confluence defaults for verification',()=>{
 const a=ui.indexOf('function editStartupMapping('),b=ui.indexOf('for(const [id,kind]',a);
 const c=ui.indexOf('function startupMappingPayload(){'),d=ui.indexOf('function updateStartupRepositoryPreview(){',c);
 const nodes={overviewJiraProjectKey:{id:'overviewJiraProjectKey',dataset:{projectId:'',savedKey:''},value:' new ',disabled:false},overviewConfluenceSpaceKey:{id:'overviewConfluenceSpaceKey',dataset:{projectId:'',savedKey:''},value:' docs ',disabled:false}};
 const page=new Function('$','startupMappingProjectId','let startupMappingDraft=null;'+ui.slice(a,b)+ui.slice(c,d)+';return {edit:editStartupMapping,payload:startupMappingPayload};')(id=>nodes[id],'');
 page.edit(nodes.overviewJiraProjectKey,'jira');page.edit(nodes.overviewConfluenceSpaceKey,'confluence');
 assert.deepEqual(page.payload(),{projectId:'',values:{jira:'NEW',confluence:'DOCS'}});
 assert.ok(host.includes("if(mapping.projectId==='')return saveStartupDefaultMappings(mapping);"));
 const save=host.slice(host.indexOf('async function saveStartupDefaultMappings('),host.indexOf('async function saveStartupProjectMappings('));
 assert.ok(save.includes('validateProjectConnection({kind,key,config,token})'));
 assert.ok(save.indexOf('validateProjectConnection')<save.indexOf('persistConnectionSettings'));
 assert.ok(save.includes('published or pending work'));
});

 test('startup host selects active, saved, recent, single project, then defaults',()=>{
 const {startupMappingProject}=require('../src/overview-connections');
 const projects=[{id:'a'},{id:'b'}];
 assert.equal(startupMappingProject(projects,{activeId:'a',selectedId:'b',recentIds:['b']}),'a');
 assert.equal(startupMappingProject(projects,{selectedId:'b',recentIds:['a']}),'b');
 assert.equal(startupMappingProject(projects,{selectedId:'removed',recentIds:['removed','a']}),'a');
 assert.equal(startupMappingProject(projects,{selectedId:'removed'}),'');
 assert.equal(startupMappingProject([{id:'b'}],{selectedId:'removed'}),'b');
 assert.equal(startupMappingProject([],{selectedId:'b'}),'');
 });
