'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {change}=require('../src/ba-independent-cycle-store');
const {overviewRows,removeOverviewRecord}=require('../src/ba-independent-cycle-workspace');
const row=(pageId,ownerId='me',extra={})=>({pageId:String(pageId),revision:3,status:'Discovery',progress:38,state:{id:'BR-'+pageId,title:'Source '+pageId,ownerId,createdBy:ownerId,source:{name:'Source '+pageId+'.pdf'},history:[],...extra}});
test('overview exposes removal only on eligible owned drafts and never archived records',()=>{
 const result=overviewRows([row(1),row(2,'other',{publicationIntent:{}}),row(3,'me',{archivedAt:'date'}),row(4,'me',{transfer:{}}),row(5,'me',{publicationIntent:{}}),row(6,'me',{publicationJournal:{}})],'me');
 assert.deepEqual(result.map(r=>[r.pageId,r.canResume,r.prepared,r.canDelete,r.revision]),[['1',true,false,true,3],['4',false,false,false,3],['5',true,true,true,3],['6',false,false,false,3]]);
});
function fixture(current=row(1)){
 let writes=0,confirms=0;
 const request={pageId:current.pageId,id:current.state.id,revision:current.revision};
 const store={read:async()=>current,save:async(pageId,revision,action,payload,actor)=>{
  assert.equal(pageId,current.pageId);assert.equal(revision,current.revision);assert.equal(action,'archive-overview');assert.equal(actor,'me');writes++;
  current={...current,revision:revision+1,state:change(current.state,actor,action,payload)};return current;
 }};
 const options={store,actor:'me',request,confirm:async()=>{confirms++;return true;}};
 return {options,writes:()=>writes,confirms:()=>confirms,current:()=>current};
}
test('delete confirms and archives only the exact owned revision, preserving source and requirements',async()=>{
 const f=fixture(row(1,'me',{requirements:[{id:'R1'}],jiraPlan:{binding:'plan'}})),before=f.current().state;
 assert.deepEqual(await removeOverviewRecord(f.options),{archived:true,pageId:'1'});
 assert.equal(f.writes(),1);assert.equal(f.confirms(),1);
 assert.equal(f.current().state.archivedBy,'me');assert.deepEqual(f.current().state.source,before.source);assert.deepEqual(f.current().state.requirements,before.requirements);assert.deepEqual(f.current().state.jiraPlan,before.jiraPlan);
 assert.equal(overviewRows([f.current()],'me').length,0);
 const restored=change(f.current().state,'me','restore');assert.equal(restored.archivedAt,undefined);
});
test('foreign owner, pending transfer, and invalid journal are rejected before confirmation',async()=>{
 for(const [r,pattern] of [[row(1,'other'),/Read-only/],[row(1,'me',{transfer:{}}),/transfer/],[row(1,'me',{publicationJournal:{}}),/publication/]]){
  const f=fixture(r);await assert.rejects(removeOverviewRecord(f.options),pattern);assert.equal(f.writes(),0);assert.equal(f.confirms(),0);assert.throws(()=>change(r.state,'me','archive-overview'),pattern);
 }
});
test('stale revision, wrong cycle ID or active workspace prevents deletion',async()=>{
 const f=fixture();await assert.rejects(removeOverviewRecord({...f.options,request:{...f.options.request,revision:2}}),/changed/);
 await assert.rejects(removeOverviewRecord({...f.options,request:{...f.options.request,id:'BR-other'}}),/changed/);
 await assert.rejects(removeOverviewRecord({...f.options,busy:()=>true}),/active BR/);assert.equal(f.writes(),0);assert.equal(f.confirms(),0);
});
test('cancelled or changed project during confirmation never saves',async()=>{
 const f=fixture();assert.deepEqual(await removeOverviewRecord({...f.options,confirm:async()=>false}),{cancelled:true});
 let checked=0;await assert.rejects(removeOverviewRecord({...f.options,guard:async()=>{if(++checked===2)throw Error('Project changed');}}),/Project changed/);assert.equal(f.writes(),0);
});
test('BR overview renders separate metadata, accessible progress, and far-right guarded trash action',()=>{
 const js=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8'),css=fs.readFileSync(path.join(__dirname,'../media/start.css'),'utf8');
 assert.match(js,/heading\.append\(title,meta,progress,button,remove\)/);
 assert.match(js,/remove\.append\(sourceActionIcon\('delete'\)\)/);
 assert.match(js,/button\.disabled=brDeletionBusy\|\|!!baIndependentDeletePending\|\|sameOrUnknown\|\|button\.dataset\.canDelete!=='true'/);
 assert.match(js,/revision:item\.revision,requestId/);
 assert.match(css,/grid-template-areas:"arrow title meta progress action delete"/);
 assert.match(css,/\.ba-overview-delete\{grid-area:delete/);
 assert.match(css,/@container \(max-width:660px\)/);
});

test('each saved BR has its own full border, rounded corners and separation from neighbouring sections',()=>{
 const css=fs.readFileSync(path.join(__dirname,'../media/start.css'),'utf8');
 const js=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
 assert.match(css,/#baIndependentOverviewList\{[^}]*gap:10px/);
 assert.match(css,/#baIndependentOverviewList>\.ba-overview-record\{[^}]*border:1px solid[^}]*border-radius:7px/);
 assert.doesNotMatch(css,/#baIndependentOverviewList>\.ba-overview-record:(?:first|last|only)-of-type/);
 assert.match(js,/card\.open=false/);
});

test('foreign incomplete records, even named and partially prepared, are not returned to the viewer',()=>{
 const items=[row(1),row(2,'other'),row(3,'me',{createdBy:'other'}),row(4,'other',{publicationIntent:{}})];
 assert.deepEqual(overviewRows(items,'me').map(r=>r.pageId),['1']);
});
test('active resume trash invokes the verified host deletion action instead of merely closing the workspace',()=>{
 const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
 const js=read('media/start.js'),host=read('src/ba-independent-cycle-workspace.js'),html=read('src/lib/webview/dashboard-html.js'),css=read('media/atgv-consistency.css');
 assert.match(js,/findIndex\(item=>item.action==='delete-overview'\)/);
 assert.match(host,/case 'delete-overview':[\s\S]*?removeOverviewRecord\(/);
 assert.match(host,/if\(!canViewCycle\(row.state,actor\)\)throw Error/);
 assert.match(html,/id="baIndependentOverviewNew"[\s\S]*?<\/button>[\s\S]*?<button id="baOverviewDownloadUnifiedLog"/);
 assert.match(html,/id="baIndependentResumeButton"[^>]*aria-label="Resume draft"[^>]*><svg/);
 assert.match(css,/grid-template-areas:"copy resume delete"/);
});

test('batch delete always returns a terminal progress state and saved drafts use page-specific session locking',()=>{
 const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
 const js=read('media/start.js'),host=read('src/lib/runtime/extension-runtime.js'),workspace=read('src/ba-independent-cycle-workspace.js');
 assert.match(js,/send\('deleteJiraOnlyBRGroup'/);
 assert.match(host,/\['deleteBREverywhere','deleteJiraOnlyBRGroup','deleteJiraOnlyBROwned'\]\.includes\(msg.command\)[\s\S]*?type:'brDeletionProgress',projectId,phase:'failed'/);
 assert.match(host,/if\(!groupFinished\)\{await groupProgress\('cancelled'/);
 assert.match(host,/stage:'ba-group-deletion'/);
 assert.match(host,/const opensSession=!overviewOnly&&!publishedRootsOnly&&!transferNoticesOnly&&!deleteRecord&&!visibilityRecord/);
 assert.match(workspace,/session.activePageId===String\(deleteRecord.pageId\)/);
 assert.match(workspace,/ui.setActivePage\(row.pageId\)/);
 assert.match(js,/button.dataset.brRecordId===currentDraft/);
});

test('owned incomplete publication uses the same Jira deletion flow as a completed document',async()=>{
 const publicationJournal={fingerprint:'a'.repeat(64),items:[{path:'a',status:'confirmed',key:'TC-1'},{path:'b',status:'uncertain',attemptId:'attempt-1234567890'}],assignments:[]};
 let current=row(1,'me',{publicationIntent:{},publicationJournal});
 const request={pageId:current.pageId,id:current.state.id,revision:current.revision};
 const store={read:async()=>current,save:async(pageId,revision,action,payload,actor)=>{assert.equal(action,'archive-published-deleted');current={...current,revision:revision+1,state:change(current.state,actor,action,payload)};return current;}};
 const opts={store,actor:'me',request,confirm:async()=>{throw Error('Unexpected draft confirmation');}};
 assert.equal(overviewRows([current],'me')[0].canDelete,true);
 assert.deepEqual(await removeOverviewRecord({...opts,deletePublished:async()=>({verifiedUnavailable:false})}),{cancelled:true});
 assert.equal((await removeOverviewRecord({...opts,deletePublished:async()=>({verifiedUnavailable:true})})).publishedDeleted,true);
 assert.deepEqual(current.state.publicationJournal,publicationJournal);
 assert.throws(()=>change(current.state,'me','restore'),/start a new BR/);
 const prepared=fixture(row(3,'me',{publicationIntent:{binding:'prepared'}}));
 assert.equal((await removeOverviewRecord(prepared.options)).archived,true);
 assert.deepEqual(prepared.current().state.publicationIntent,{binding:'prepared'});
});

test('completed document routes to verified Jira deletion, never draft-only archive',async()=>{
 const journal={fingerprint:'a'.repeat(64),items:[{path:'a',status:'confirmed',key:'TC-1'}],assignments:[{root:'a',brId:'BR-001'}]};
 let current=row(1,'me',{requirements:[],publicationJournal:journal});
 let writes=0;
 const store={read:async()=>current,save:async(pageId,revision,action,payload,actor)=>{assert.equal(action,'archive-published-deleted');writes++;current={...current,revision:revision+1,state:change(current.state,actor,action,payload)};return current;}};
 const opts={store,actor:'me',request:{pageId:current.pageId,id:current.state.id,revision:current.revision},confirm:async()=>{throw Error('Draft confirmation must not be used');}};
 assert.equal(overviewRows([current],'me')[0].canDelete,true);
 assert.deepEqual(await removeOverviewRecord({...opts,deletePublished:async()=>({verifiedUnavailable:false})}),{cancelled:true});
 assert.equal(writes,0);
 assert.equal((await removeOverviewRecord({...opts,deletePublished:async()=>({verifiedUnavailable:true})})).publishedDeleted,true);
 assert.equal(writes,1);assert.ok(current.state.publishedDeletion);
 assert.throws(()=>change(current.state,'me','restore'),/start a new BR/);
});


test('shared visibility is shown by default, owner may change published set only',()=>{
 const {canViewCycle}=require('../src/ba-independent-cycle-workspace');
 const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
 const state={ownerId:'me',createdBy:'me',history:[],requirements:[],publicationJournal:{items:[{status:'confirmed'}],assignments:[]}};
 assert.equal(canViewCycle(state,'me'),true);
 assert.equal(canViewCycle(state,'other'),true);
 assert.equal(overviewRows([{pageId:'1',revision:1,state}], 'me')[0].visibility,'show');
 assert.deepEqual(overviewRows([{pageId:'1',revision:1,state}], 'other'),[]);
 assert.throws(()=>change(state,'other','set-visibility',{visibility:'show'}),/owner/);
 const shown=change(state,'me','set-visibility',{visibility:'show'});
 assert.equal(canViewCycle(shown,'other'),true);
 const hidden=change(shown,'me','set-visibility',{visibility:'hide'});
 assert.equal(hidden.visibility,'hide');
 assert.equal(canViewCycle(hidden,'other'),false);
 assert.equal(canViewCycle(hidden,'me'),true);
 assert.equal(overviewRows([{pageId:'1',revision:1,state:hidden}], 'me')[0].visibility,'hide');
 assert.doesNotMatch(read('media/start.js'),/radio.name='br-visibility-'\+item.pageId/);
 assert.doesNotMatch(read('media/start.js'),/ba-overview-visibility/);
 assert.doesNotMatch(read('media/start.css'),/ba-overview-visibility/);
 assert.match(read('media/start.js'),/button\.append\(sourceActionIcon\(resumeDraft\?'resume':'view'\)\)/);
 assert.match(read('media/start.js'),/button\.setAttribute\('aria-label',button\.title\+' — '\+name\)/);
 assert.match(read('src/jira-completion-order.js'),/Business Requirement is hidden by its owner/);
});

test('published BR inventory quarantines an unpublished recovery draft but fails closed on publication evidence',()=>{
 const {publishedInventory}=require('../src/ba-independent-cycle-workspace');
 const key='TC-42',root='draft/R-001';
 const published={ownerId:'me',visibility:'hide',requirements:[],publicationJournal:{
  projectId:'7',projectKey:'TC',assignments:[{root,brId:'BR-042'}],items:[{path:root,parent:null,key,marker:'verified-marker',status:'confirmed'}]
 }};
 const damaged={identityRecovery:true,state:{}};
 const inventory=publishedInventory([damaged,{state:published}],[],'7','TC');
 assert.equal(inventory.incomplete,false);
 assert.deepEqual(inventory.roots.map(r=>r.key),[key]);
 assert.deepEqual(inventory.hidden,[{key,ownerId:'me'}]);
 assert.match(inventory.warnings.join(' '),/Unpublished drafts/);
 assert.equal(publishedInventory([{...damaged,state:{publicationIntent:{}}}],[],'7','TC').incomplete,true);
 assert.equal(publishedInventory([{...damaged,state:published}],[],'7','TC').incomplete,true);
 assert.equal(publishedInventory([], [{message:'Unreadable page'}], '7','TC').incomplete,true);
});
test('My BRs shows owned damaged drafts and only enables Resume after local recovery is verified',()=>{
 const mine={...row(1),identityRecovery:true};
 const foreign={...row(2,'other'),identityRecovery:true};
 const archived={...row(3,'me',{archivedAt:'date'}),identityRecovery:true};
 const stale={...row(4),identityRecovery:true,decisionRecovery:true};
 const shown=overviewRows([mine,foreign,archived,stale],'me',r=>r===mine);
 assert.deepEqual(shown.map(r=>[r.pageId,r.canResume]),[['1',true],['4',false]]);
 assert.equal(shown[1].canDelete,false);
 assert.equal(overviewRows([mine],'me')[0].canResume,false);
});

test('an owned stale decision draft opens recovery but cannot be deleted from the overview',()=>{
 const own={...row(1),decisionRecovery:true},foreign={...row(2,'other'),decisionRecovery:true};
 const [current,...rest]=overviewRows([own,foreign],'me');
 assert.equal(current.canResume,true);
 assert.equal(current.canDelete,false);
 assert.equal(current.decisionRecovery,true);
 assert.deepEqual(rest,[]);
});

test('new BR opens an independent record after pausing an existing workspace',()=>{
 const read=f=>require('node:fs').readFileSync(require('node:path').join(__dirname,'..',f),'utf8');
 const ui=read('media/start.js'),host=read('src/lib/runtime/extension-runtime.js');
 assert.match(ui,/independentNew:true/);
 assert.match(ui,/baNewAfterPauseProject=activeId/);
 assert.match(ui,/baIndependentWorkspaceReleased[\s\S]*?beginNewBusinessRequirement\(\)/);
 assert.match(host,/if\(msg\.independentNew===true\)[\s\S]*?openIndependentBACycles\(projectId,\{createImmediately:true,openUpload:false\}\)/);
});
