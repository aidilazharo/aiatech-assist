'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const s=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
const fn=s.slice(s.indexOf('function atgvIndependentBRNavigation('),s.indexOf('let atgvIndependentBRHeaderOriginal'));
const nav=new Function(fn+'return atgvIndependentBRNavigation;')();
test('leaving the BR screen preserves active work and pending manual input',()=>{
 const x={sessionProject:'p',project:'p',view:'baOverview',role:'business-analyst',opened:true,working:true,detached:false};
 assert.equal(nav(x),'detach');
 assert.equal(nav({...x,view:'planning',role:'solution-architect'}),'detach');
 assert.equal(nav({...x,working:false,detached:true}),'detach');
 assert.equal(nav({...x,view:'discovery'}),'attach');
 assert.equal(nav({...x,project:'other'}),'close');
 assert.equal(nav({...x,opened:false}),'close');
 assert.equal(nav({...x,working:false}),'detach');
 assert.doesNotMatch(s,/sameSession&&atgvIndependentBRDetached&&message\.workflow/);
 assert.match(s,/!atgvIndependentBRDetached&&view!=='discovery'/);
});
test('Only a live session gets a separate Resume/Stop card',()=>{
 const html=fs.readFileSync(path.join(__dirname,'../src/lib/webview/dashboard-html.js'),'utf8');
 assert.match(html,/id="baIndependentResumePanel"[\s\S]*?id="baIndependentResumeButton"[\s\S]*?id="baIndependentOverviewList"/);
 assert.match(s,/\$\('baIndependentResumeButton'\)\.addEventListener\('click'/);
 assert.match(html,/id="baDownloadUnifiedLog"/);assert.match(html,/id="baOverviewDownloadUnifiedLog"/);
 assert.match(s,/unifiedLogIds=\[[^\n]*'baDownloadUnifiedLog','baOverviewDownloadUnifiedLog'/);assert.match(s,/send\('startupExportUnifiedLog'\)/);
});

test('only selected records can enter the workspace; old project links return to the worklist',()=>{
 const host=fs.readFileSync(path.join(__dirname,'../src/ba-independent-cycle-workspace.js'),'utf8');
 const legacy=fs.readFileSync(path.join(__dirname,'../media/ba-automatic-ui.js'),'utf8');
 assert.match(s,/if\(destination==='discovery'\)destination='ba-overview'/);
 assert.match(s,/if\(destination==='br-record'&&!canOpenBRRecord\(\)\)destination='ba-overview'/);
 assert.match(s,/!replacing&&view==='discovery'\)\{setView\(workspaceOpened&&selectedRole==='business-analyst'\?'baOverview':'myWork'/);
 assert.doesNotMatch(s+legacy+host,/atgvSelectLegacyBR|atgv:select-legacy-br|shared-legacy/);
 assert.match(host,/store\.migrateFrom\(legacyStore,row\.pageId,row\.revision/);
 assert.match(s,/navigate\('br-record'\);\n if\(atgvIndependentBRSession\?\.mode!=='guided'\)/);
 assert.match(s,/send\('baIndependentOpenRecord',\{projectId:m\.projectId,roleId:'business-analyst',pageId:item\.pageId/);
});

test('closed and live sessions do not duplicate a saved BR in the overview',()=>{
 const start=s.indexOf('function renderBAIndependentResume(){'),end=s.indexOf("$('baIndependentResumeDelete')?.addEventListener",start);
 const card={hidden:false,dataset:{brRecordId:'br-1'}},nodes=new Map([['baIndependentOverviewList',{querySelectorAll:()=>[card]}]]);
 const $=id=>{if(!nodes.has(id))nodes.set(id,{hidden:false,replaceChildren(){},setAttribute(){}});return nodes.get(id);};
 const ctx={$,activeId:'p',view:'baOverview',selectedRole:'business-analyst',atgvIndependentBRSession:null,
  atgvIndependentBRLastWorkflow:{id:'br-1',pageId:'01',createdByMe:true,mine:true,progress:0},atgvIndependentBRDispatch:()=>{},
  atgvIndependentBRLastTitle:'New Business Requirements',atgvIndependentBRProgress:null,atgvIndependentBRStopping:false,
  syncBAIndependentOverviewActions(){},sourceActionIcon:()=>({}),brDeletionBusy:false,baIndependentDeletePending:null};
 const render=new Function('ctx','with(ctx){'+s.slice(start,end)+';return renderBAIndependentResume;}')(ctx);
 render();
 assert.equal($('baIndependentResumePanel').hidden,true);
 assert.equal(card.hidden,false);
 ctx.atgvIndependentBRSession={projectId:'p',items:[]};
 render();
 assert.equal($('baIndependentResumePanel').hidden,false);
 assert.equal(card.hidden,true);
 assert.match(s,/const rows=allRows\.filter\(row=>!liveId\|\|row\.id!==liveId\)/);
});

test('BR header resume dispatches only an available saved preparation action',()=>{
 const start=s.indexOf('function atgvIndependentBRHeader(workflow,items=[]){');
 const end=s.indexOf('function atgvIndependentBRHeaderAction(',start);
 const nodes=new Map(),calls=[];
 const make=()=>({dataset:{},setAttribute(){},replaceChildren(){},addEventListener(type,fn){this[type]=fn;},after(node){nodes.set(node.id,node);}});
 const source=make();nodes.set('baNewRequirement',source);
 const context={document:{createElement:make},$:id=>nodes.get(id),sourceActionIcon:()=>({}),
  atgvIndependentBRDispatch:()=>{},atgvIndependentBRStopping:false,activeId:'p',
  atgvIndependentBRSession:{projectId:'p'},atgvIndependentBRHeaderAction:a=>calls.push(a),
  atgvIndependentBRSourceAction:()=> 'replace-source',atgvIndependentBRSourceEnabled:()=>true,
  atgvIndependentBRHeaderOriginal:null};
 source.innerHTML='';source.getAttribute=()=>null;
 const header=new Function('ctx','with(ctx){return function(){'+s.slice(start,end)+';return atgvIndependentBRHeader;}}')(context)();
 header({mine:true},[{action:'resume-preparation'}]);
 const resume=nodes.get('baIndependentHeaderResume');
 assert.equal(resume.hidden,false);assert.equal(resume.disabled,false);resume.click();
 assert.deepEqual(calls,['resume-preparation']);
 header({mine:false},[{action:'resume-preparation'}]);assert.equal(resume.hidden,true);
});
test('stopped BRs reopen by saved page identity and never automatically publish',()=>{
 const host=fs.readFileSync(path.join(__dirname,'../src/ba-independent-cycle-workspace.js'),'utf8');
 assert.match(s,/pageId:item\.pageId\};atgvBRResumeRequest=request/);
 assert.match(s,/request\.pageId===message\.workflow\.pageId/);
 const resume=host.slice(host.indexOf("case 'resume-preparation':"),host.indexOf("case 'discovery-evidence':",host.indexOf("case 'resume-preparation':")));
 assert.doesNotMatch(resume,/publisher\.publish|jiraCreateIssue/);
 assert.match(resume,/!grillPending/);
});
