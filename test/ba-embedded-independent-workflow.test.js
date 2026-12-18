'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createBRWebview,closeDashboardWorkspace}=require('../src/ba-independent-cycle-workspace');
const fs=require('node:fs'),path=require('node:path');
test('independent BR uses existing dashboard and rejects stale or wrong project responses',async()=>{
 const messages=[],listeners=new Set(),disposals=new Set();
 const panel={webview:{postMessage:async m=>{messages.push(m);return true;},onDidReceiveMessage(fn){listeners.add(fn);return {dispose:()=>listeners.delete(fn)};}},onDidDispose(fn){disposals.add(fn);return {dispose:()=>disposals.delete(fn)};}};
 const ui=createBRWebview(panel,'project-a',()=> 'session-a');
 const result=ui.pick([{label:'Map source',action:'map'}],'Discovery',{workflow:{stage:1}});
 const m=messages[0];assert.equal(m.type,'atgvIndependentBRState');assert.equal(m.workflow.stage,1);
 const send=(extra)=>{for(const fn of listeners)fn({type:'atgvIndependentBRAnswer',session:m.session,projectId:m.projectId,id:m.id,value:0,...extra});};
 send({projectId:'project-b'});send({id:99});send({value:5});send({});
 assert.equal((await result).action,'map');
 const pending=ui.input('Answer','',30);closeDashboardWorkspace(panel);assert.equal(await pending,undefined);assert.equal(ui.closed,true);assert.equal(listeners.size,0);
});
test('independent workflow has no separate panel and is embedded in the BA page',()=>{
 const root=path.join(__dirname,'..');
 const host=fs.readFileSync(path.join(root,'src/ba-independent-cycle-workspace.js'),'utf8');
 const runtime=fs.readFileSync(path.join(root,'src/lib/runtime/extension-runtime.js'),'utf8');
 const ui=fs.readFileSync(path.join(root,'media/start.js'),'utf8');
 assert.doesNotMatch(host,/createWebviewPanel\(/);assert.match(runtime,/dashboardPanel:dashboard/);
 assert.match(ui,/page\.dataset\.independentBr='true'/);assert.match(ui,/section\('Discovery','12 questions'/);
});

test('BR operation progress and cancellation remain scoped to the exact webview session',async()=>{
 const messages=[],listeners=new Set();const panel={webview:{postMessage:async m=>{messages.push(m);return true;},onDidReceiveMessage(fn){listeners.add(fn);return{dispose:()=>listeners.delete(fn)};}},onDidDispose(){return{dispose(){}};}};
 const ui=createBRWebview(panel,'project-a',()=> 'session-a');let signal,release;
 const work=ui.runProgress('Preparing source document',0,async ctx=>{signal=ctx.signal;ctx.progress.report({message:'Mapped section 1/3',percent:100/3});await new Promise(resolve=>release=resolve);signal.throwIfAborted();});
 const m=messages.at(-1);assert.equal(m.type,'atgvIndependentBRProgress');assert.equal(m.percent,100/3);assert.equal(m.section,0);
 const send=extra=>{for(const listener of listeners)listener({type:'atgvIndependentBRCancelProgress',projectId:m.projectId,session:m.session,operationId:m.operationId,...extra});};
 send({projectId:'other'});send({session:'other'});send({operationId:99});assert.equal(signal.aborted,false);
 send({});assert.equal(signal.aborted,true);release();await assert.rejects(work,{name:'AbortError'});assert.equal(messages.at(-1).running,false);
 assert.equal(await ui.runProgress('Review',1,async({progress})=>{progress.report({percent:200});return 7;}),7);assert.equal(messages.at(-2).percent,100);
 closeDashboardWorkspace(panel);assert.equal(ui.closed,true);assert.equal(listeners.size,0);
});
test('inline BR progress replaces the native notification and removes redundant workflow controls',()=>{
 const root=path.join(__dirname,'..'),host=fs.readFileSync(path.join(root,'src/ba-independent-cycle-workspace.js'),'utf8'),ui=fs.readFileSync(path.join(root,'media/start.js'),'utf8'),css=fs.readFileSync(path.join(root,'media/start.css'),'utf8');
 assert.doesNotMatch(host,/vscode\.window\.withProgress/);assert.doesNotMatch(host,/label:'Map source with AI'|label:'Archive draft'|label:'View BR details'/);
 assert.doesNotMatch(ui,/el\('option','Edit discovery answer/);assert.match(ui,/independentBRProgressPanel\(root\)/);assert.match(css,/\.atgv-independent-section-progress\{grid-column:2;grid-row:1/);assert.match(css,/\.atgv-independent-progress-panel\[hidden\]\{display:none!important\}/);assert.match(ui,/if\(panel\)panel.hidden=!working/);assert.match(ui,/if\(atgvIndependentBRSession\?\.workflow\)\{paintIndependentBRProgress\(\);return null;\}/);assert.doesNotMatch(ui,/cancel\.dataset\.brProgressCancel/);assert.match(ui,/box.append\(meter\)/);assert.match(css,/li\[data-state="manual"\]>span::before\{content:none;animation:none!important/);assert.match(ui,/w\.autoMap&&get\('map'\)/);assert.doesNotMatch(ui,/button\('Edit answer',item\.index,row\)/);assert.match(css,/@keyframes atgvIndependentSpin/);assert.match(css,/progress::-webkit-progress-value[^}]*background:#3fb950/);
});

test('independent BR review runs automatically without view or run review buttons',()=>{
 const host=fs.readFileSync(path.join(__dirname,'../src/ba-independent-cycle-workspace.js'),'utf8'),ui=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
 assert.doesNotMatch(host,/label:'(?:View|Run) AI Review'/);
 assert.match(host,/autoReviewAttempts\.add\(row\.pageId\+':'\+row\.revision\)/);
 assert.match(ui,/if\(w\.writable&&!w\.review&&autoReview\)sendAnswer\(autoReview\.index\)/);
 assert.match(ui,/w\.autoPreview&&get\('jira-preview'\)/);
 assert.match(ui,/section\('AI Review and Source Mapping'/);
});

test('independent published ownership transfer is offered only to the current owner',()=>{
 const root=path.join(__dirname,'..'),host=fs.readFileSync(path.join(root,'src/ba-independent-cycle-workspace.js'),'utf8'),ui=fs.readFileSync(path.join(root,'media/start.js'),'utf8'),legacy=fs.readFileSync(path.join(root,'media/ba-automatic-ui.js'),'utf8');
 assert.match(host,/if\(own&&publicationComplete&&!s\.archivedAt&&!s\.transfer\)items\.unshift\(\{label:'Transfer ownership',action:'transfer'\}\)/);
 assert.match(host,/case 'transfer':\{/);
 assert.match(ui,/transfer\.hidden=!workflow\?\.mine\|\|!workflow\?\.publicationComplete/);
 assert.match(legacy,/const publicationComplete=publishedArtifactsLocked\(state,brState,activeId\);\s*offer\.disabled=!publicationComplete/);
});

test('BR footer aligns the lock hint and actions, and shows verified owner names rather than account IDs',()=>{
 const root=path.join(__dirname,'..'),ui=fs.readFileSync(path.join(root,'media/start.js'),'utf8'),host=fs.readFileSync(path.join(root,'src/ba-independent-cycle-workspace.js'),'utf8'),css=fs.readFileSync(path.join(root,'media/start.css'),'utf8');
 assert.match(ui,/const idleNote=''/);
 assert.match(ui,/footerNote\.dataset\.idleText=idleNote/);
 assert.match(ui,/const message=working\?\(running\?\[progress\.title,progress\.message/);
 assert.match(ui,/footerNote\.textContent=message/);
 assert.match(ui,/footerNote\.setAttribute\('aria-live','polite'\)/);
 assert.match(css,/\.ba-auto-footer\{display:grid;align-items:center;grid-template-columns:[^;]+;grid-template-areas:'ownership note actions'/);
 assert.match(ui,/atgvIndependentBRHeaderAction\('transfer'\)/);
 assert.match(ui,/baIndependentTransferOwnership/);
 assert.match(css,/\.atgv-independent-footer-ownership\{grid-area:ownership;justify-self:start/);
 assert.match(ui,/message\.workflow\.ownerName\|\|'Name unavailable'/);
 assert.match(host,/user\?\.accountId===accountId&&typeof user\.displayName==='string'/);
 assert.match(host,/ownerId:s\.ownerId,ownerName,reviewConfirmed/);
});

test('BR distinguishes live host processing from waiting and resumes eligible generation',()=>{
 const root=path.join(__dirname,'..'),ui=fs.readFileSync(path.join(root,'media/start.js'),'utf8'),host=fs.readFileSync(path.join(root,'src/ba-independent-cycle-workspace.js'),'utf8');
 assert.match(ui,/const running=working&&progress\?\.running===true/);
 assert.match(ui,/step\.dataset\.state=running\?'running':'manual'/);
 assert.match(ui,/w\.autoGenerate&&get\('generate'\)/);
 assert.match(host,/autoGenerateAttempts\.add/);
 assert.doesNotMatch(ui,/Automatic preparation encountered a blocker/);
});

test('AI decision resolution is automatically dispatched before review and bounded by revision',()=>{
 const root=path.join(__dirname,'..'),ui=fs.readFileSync(path.join(root,'media/start.js'),'utf8'),host=fs.readFileSync(path.join(root,'src/ba-independent-cycle-workspace.js'),'utf8');
 assert.match(ui,/if\(w\.writable&&w\.autoResolve&&autoResolve\)sendAnswer\(autoResolve\.index\)/);
 assert.match(host,/autoDecisionAttempts\.add\(row\.pageId\+':'\+row\.revision\)/);
 assert.match(host,/decisionResolution\.binding\(answers\)/);
 assert.match(host,/commit\('generalize-decisions',\{answers,decisionDraft\}\)/);
});

test('generalized decisions allow draft preparation without a separate policy prompt while preserving policy safeguards',()=>{
 const root=path.join(__dirname,'..'),store=fs.readFileSync(path.join(root,'src/ba-independent-cycle-store.js'),'utf8'),host=fs.readFileSync(path.join(root,'src/ba-independent-cycle-workspace.js'),'utf8');
 assert.match(store,/if\(!decisionResolution\.canDraft\(next\)\)/);
 assert.doesNotMatch(store,/Confirm outstanding business policies before approving Jira publication/);
 assert.match(store,/if\(payload\.warningsAccepted!==true\)throw Error/);
 assert.match(fs.readFileSync(path.join(root,'src/ba-independent-jira-preview.js'),'utf8'),/execution must remain blocked until authorized configuration/);
 assert.match(host,/decisionResolution\.canDraft\(s\)/);
});

test('normal BR preparation does not prompt for intermediate human approval',()=>{
 const root=path.join(__dirname,'..'),ui=fs.readFileSync(path.join(root,'media/start.js'),'utf8'),host=fs.readFileSync(path.join(root,'src/ba-independent-cycle-workspace.js'),'utf8'),store=fs.readFileSync(path.join(root,'src/ba-independent-cycle-store.js'),'utf8');
 assert.match(host,/saveDraft\(row,'complete-ai-review'\);continue;/);
 assert.doesNotMatch(host,/label:'(?:Confirm AI Review|Finalize AI draft review)'/);
 assert.match(store,/confirmationSource='automated-draft-review'/);
 assert.match(ui,/w\.autoPreview&&get\('jira-preview'\)/);
 assert.doesNotMatch(ui,/button\('Review business policies'|button\('Edit remaining decisions'/);
 assert.doesNotMatch(host,/confirm\('Confirm the current AI Review/);
});

 test('automatic preparation does not wait for whole-document AI review or decision recovery',()=>{
 const host=fs.readFileSync(path.join(__dirname,'../src/ba-independent-cycle-workspace.js'),'utf8');
 const local=host.slice(host.indexOf(' async function review('),host.indexOf(' async function generate('));
 assert.doesNotMatch(local,/baAiRecovery\.request|await ai\(/);
 assert.match(local,/not an independent AI review or business approval/);
 assert.match(local,/decisionResolution\.canDraft\(row\.state\)/);
 assert.match(local,/decisionResolution\.binding\(answers\)/);
 assert.match(host,/phase\('Generating individual BRs'/);
 assert.match(host,/await checkpoint\.save\(next\)/);
 });

 test('transfer modal selects exactly one verified user by scoped index and supports cancellation',async()=>{
 const messages=[],listeners=new Set();const panel={webview:{postMessage:async m=>{messages.push(m);return true;},onDidReceiveMessage(fn){listeners.add(fn);return{dispose:()=>listeners.delete(fn)};}},onDidDispose(){return{dispose(){}};}};
 const ui=createBRWebview(panel,'project-a',()=> 'session-a');
 const users=[{name:'First BA',accountId:'a'},{displayName:'Second BA',accountId:'b'}];
 const result=ui.transfer(users,5),m=messages.at(-1);
 assert.equal(m.mode,'transfer');assert.equal(m.count,5);assert.deepEqual(m.items,[{label:'First BA'},{label:'Second BA'}]);
 const answer=(extra)=>{for(const fn of listeners)fn({type:'atgvIndependentBRAnswer',session:m.session,projectId:m.projectId,id:m.id,value:1,...extra});};
 answer({projectId:'other'});answer({value:9});answer({value:'1'});answer({});assert.equal(await result,users[1]);
 const cancelled=ui.transfer(users,5),next=messages.at(-1);answer({id:next.id,value:null});assert.equal(await cancelled,undefined);
 closeDashboardWorkspace(panel);
 const client=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
 assert.match(client,/dialog\.showModal\(\)/);assert.match(client,/make\('select',undefined,dialog\)/);
 assert.match(client,/if\(message.mode==='transfer'\)\{renderIndependentBRTransferDialog/);
});


test('BR transfer confirmation is modal and incoming notification cannot expire or dismiss before resolution',()=>{
 const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
 const ui=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
 const host=fs.readFileSync(path.join(__dirname,'../src/ba-independent-cycle-workspace.js'),'utf8');
 assert.match(ui,/if\(message.mode==='confirm'\)\{renderIndependentBRConfirmDialog/);
 assert.match(ui,/if\(!item.brTransferKey\)topNoticeTimer=setTimeout/);
 assert.match(ui,/if\(topNoticeCurrent\?\.brTransferKey&&force!==true\)return/);
 assert.match(ui,/clearResolvedBRTransferNotices\(m.projectId,new Set\(pending.map/);
 assert.doesNotMatch(ui,/Ownership transfer pending recipient acceptance/);
 assert.match(ui,/'Update Source Document'/);
 assert.match(host,/baIndependentTransferChanged/);
 const start=host.indexOf('function transferNotices('),end=host.indexOf('function overviewRows(',start);
 const notices=new Function('publisher',host.slice(start,end)+';return transferNotices')({complete:s=>s.published===true});
 const row={pageId:'1',state:{published:true,title:'BR',transfer:{from:'sender',to:'receiver',at:'time'}}};
 assert.equal(notices([row],'sender').length,0);
 assert.equal(notices([row],'unrelated').length,0);
 assert.equal(notices([row],'receiver')[0].pageId,'1');
 assert.equal(notices([{...row,state:{...row.state,transfer:null}}],'receiver').length,0);
 assert.equal(notices([{...row,state:{...row.state,published:false}}],'receiver').length,0);
});

test('each discovery question can be skipped and undone, with explicit continuation and validated payloads',()=>{
 const root=path.join(__dirname,'..'),ui=fs.readFileSync(path.join(root,'media/start.js'),'utf8'),host=fs.readFileSync(path.join(root,'src/ba-independent-cycle-workspace.js'),'utf8'),d=require('../src/ba-discovery');
 assert.match(ui,/skip\.dataset\.discoverySkip=item\.key/);assert.match(ui,/skip\.dataset\.discoverySkip=key/);assert.match(ui,/Undo skip/);assert.match(ui,/else if\(discoverySave\)return/);assert.match(host,/case 'discovery-continue'/);assert.match(host,/discovery\.validAnswerSubmission\(answers\)/);
 const answers=Object.fromEntries(d.QUESTIONS.map(([key])=>[key,'Skipped by BA — information not provided; do not infer business rules.']));
 assert.equal(d.validAnswerSubmission(answers),true);assert.equal(d.assess(answers).canReview,true);assert.equal(d.assess(answers).needsDecision,true);assert.equal(d.assess(answers).canApprove,false);assert.equal(d.validAnswerSubmission({...answers,extra:'bad'}),false);assert.equal(d.validAnswerSubmission({...answers,problem:123}),false);
});

test('Jira preview editor sends the validated binding and edited fields to the save handler',async()=>{
 const messages=[],listeners=new Set();
 const panel={webview:{postMessage:async m=>{messages.push(m);return true;},onDidReceiveMessage(fn){listeners.add(fn);return{dispose:()=>listeners.delete(fn)};}},onDidDispose(){return{dispose(){}};}};
 const ui=createBRWebview(panel,'project-a');
 const result=ui.pick([{label:'Save Jira work item edits',action:'jira-preview-save'}],'BR',{workflow:{jiraPreview:{editable:true,binding:'preview-v1'}}});
 const {session,projectId,id}=messages[0];
 const send=(value)=>{for(const fn of listeners)fn({type:'atgvIndependentBRAnswer',session,projectId,id,value});};
 const edits=[{path:'req/feature',summary:'Edited summary'}];
 send({index:0,binding:'stale',edits});
 send({index:0,binding:'preview-v1',edits});
 const selected=await result;
 assert.equal(selected.binding,'preview-v1');assert.deepEqual(selected.edits,edits);
 ui.dispose();
});

test('independent workspace shows workflow progress without exposing source queue diagnostics',()=>{
 const ui=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
 const start=ui.indexOf('function paintIndependentBRProgress()'),end=ui.indexOf('function independentBRProgressPanel(',start);
 assert.ok(start>=0&&end>start);
 const vm=require('node:vm');
 const meter={removeAttribute(){}},label={},spinner={},footer={dataset:{}};
 const appended=[];
 const selectors={'.atgv-independent-overall-progress':meter,'.atgv-independent-progress-label':label,
  '.atgv-independent-spinner':spinner,'.atgv-independent-lock-note':footer};
 const root={querySelector:s=>selectors[s],querySelectorAll:()=>[],append:n=>appended.push(n)};
 const context={
  $:id=>id==='atgvIndependentBR'?root:null,atgvIndependentBRSession:{mode:'guided'},
  atgvIndependentBRDispatch:null,atgvIndependentBRLastWorkflow:null,brProgressSection:()=> 'sources',
  atgvIndependentBRProgress:{running:true,title:'Preparing source document',message:'Preparing BR',percent:29,
   brQueue:{completed:['section-1','section-3'],total:7,benchmarkMs:15000,
    items:[{label:'Source BR section 2',status:'deferred',attempts:1,budgetMs:15000}]}},
  document:{createElement:tag=>({tag,setAttribute(){},append(){},replaceChildren(){}})}
 };
 vm.runInNewContext(ui.slice(start,end)+'\npaintIndependentBRProgress()',context);
 assert.deepEqual(appended,[]);
 assert.equal(meter.value,29);
 assert.equal(label.textContent,'Preparing source document · Preparing BR');
 assert.equal(footer.textContent,'Preparing source document · Preparing BR · 29%');
 assert.equal(spinner.hidden,false);
});

test('draft sync stays passive in the footer while manual Jira approval remains available',()=>{
 const ui=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
 const host=fs.readFileSync(path.join(__dirname,'../src/ba-independent-cycle-workspace.js'),'utf8');
 const vm=require('node:vm');
 const start=ui.indexOf('  if(w.draftSync){'),end=ui.indexOf('  const autoReview=',start);
 assert.ok(start>=0&&end>start);
 assert.doesNotMatch(host,/compare-draft-versions|View Draft Details/);
 assert.doesNotMatch(host,/'sync-draft'|Sync to Confluence/);
 assert.match(host,/drafts\.approveForPublication\(shown,approvedBinding,/);
 function render(conflict){
  const buttons=[],notes=[],answers=[];
  const options={'jira-publish':{index:1}};
  vm.runInNewContext(ui.slice(start,end),{
   actions:{},w:{draftSync:conflict?'Compare versions':'Syncing automatically',canPublish:true,jiraPreview:{binding:'exact-preview-binding'},grillPending:false,revisionPending:false},publishControl:null,jiraEditsPending:false,
   el:(tag,label)=>{const node={label,classList:{add(){}},setAttribute(){},addEventListener(_event,fn){this.click=fn;}};
    (tag==='button'?buttons:notes).push(node);return node;},
   action:name=>{if(options[name])buttons.push(options[name]);},get:name=>options[name],sendAnswer:choice=>answers.push(choice)
  });
  return {buttons,notes,answers};
 }
 const waiting=render(false);
 assert.deepEqual(waiting.notes.map(n=>n.label),['Syncing automatically']);
 assert.deepEqual(waiting.buttons.map(b=>b.label),['Approved and Publish']);
 assert.equal(waiting.buttons[0].disabled,false);
 assert.equal(waiting.answers.length,0);
 waiting.buttons[0].click();
 assert.equal(waiting.answers[0].manualPublish,true);
 assert.equal(waiting.answers[0].binding,'exact-preview-binding');
 const conflict=render(true);
 assert.deepEqual(conflict.buttons.map(b=>b.label),['Approved and Publish']);
 assert.equal(conflict.buttons[0].disabled,false);
 conflict.buttons[0].click();
 assert.equal(conflict.answers[0].binding,'exact-preview-binding');
});

test('completed Grill renders saved answers from every round as plain read-only text',()=>{
 const src=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
 const vm=require('node:vm');
 const start=src.indexOf('  if(w.grillPending||w.grill){'),end=src.indexOf("  const review=section('AI Review and Source Mapping'",start);
 const helperStart=src.indexOf('function atgvRenderGrillAnswers('),helperEnd=src.indexOf('function atgvGrillUnanswered(',helperStart);
 assert.ok(start>=0&&end>start&&helperStart>=0&&helperEnd>helperStart);
 const el=(tag,label,parent)=>{const node={tag,label,children:[],style:{},closest:()=>node,setAttribute(){}};
  parent?.children.push(node);return node;};
 const root=el('root');
 const earlier=Array.from({length:6},(_,i)=>({question:'Saved question '+(i+1),answer:'Saved answer '+(i+1)}));
 earlier[5].answer='Detail\n<keep as text>';
 const ATGVGrillText=require('../media/atgv-grill-text');
 const w={grill:{completed:true,stoppedEarly:true,questions:[{question:'Outstanding decision?'}],answers:['']},grillAnswered:earlier};
 vm.runInNewContext(src.slice(helperStart,helperEnd)+src.slice(start,end),{
  w,el,ATGVGrillText,jiraBAQuestions:[{question:'Outstanding decision?'}],
  section:name=>el('section',name,root),atgvGrillQuestionKey:q=>q.question,atgvGrillUnanswered:value=>!value
 });
 const flatten=node=>[node,...node.children.flatMap(flatten)];
 const nodes=flatten(root);
 assert.ok(nodes.some(n=>n.label==='Answered Questions (6)'));
 assert.ok(nodes.some(n=>n.label==='Saved question 1'));
 assert.ok(nodes.some(n=>n.label==='Detail\n<keep as text>'&&n.style.whiteSpace==='pre-wrap'));
 assert.ok(nodes.some(n=>n.label==='Unanswered BA questions are listed under Jira Work Items.'));
 assert.equal(nodes.some(n=>n.tag==='textarea'||n.label==='Outstanding decision?'||n.label?.includes('final round')),false);
});
