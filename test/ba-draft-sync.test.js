'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const local=require('../src/ba-local-sqlite'),sync=require('../src/ba-draft-sync');
const {CycleStore,blank,change,body,titleFor}=require('../src/ba-independent-cycle-store');
const {QUESTIONS}=require('../src/ba-discovery');
const jira=require('../src/ba-independent-jira-preview');
const actor='owner',projectId='demo',scope=['verified-confluence-project',actor,'cycle'];
const checksum=crypto.createHash('sha256').update('source').digest('hex');
const questions=[{key:'scope',question:'Who can edit an existing customer name?',suggestions:['Owner','Admin','Both'],roleId:'business-analyst',severity:'Critical'}];
async function fixture(fn){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-ba-draft-sync-'));
 try{
  const root=path.join(dir,'projects','demo');
  await fs.mkdir(root,{recursive:true});await fs.mkdir(path.join(dir,'.atgv'));
  await fs.writeFile(path.join(dir,'.atgv','atgv.workspace.json'),JSON.stringify({managedBy:'aia-my.atgv-aiatech-assist'}));
  await fs.writeFile(path.join(root,'atgv.project.json'),JSON.stringify({id:'demo'}));
  const source={name:'sample.pdf',checksum,attachment:'source-'+checksum+'.pdf'};
  let state=change(blank(projectId,actor),actor,'upload',{source});
  state=change(state,actor,'grill-questions',{sourceChecksum:checksum,questions});
  const page={id:'1',spaceId:'2',title:titleFor(projectId,state.id),status:'current',version:{number:9},body:{storage:{value:body(state)}}};
  let count=0,ready=true,failAfterWrite=false,failBeforeWrite=false,block=null,staleRead=null,lagAfterWrite=0,laggedPage=null;
  const store=new CycleStore({projectId,spaceId:'2',identity:async()=>({scope:'jira-confluence',me:actor}),
   listPages:async()=>[structuredClone(page)],
   readPage:async()=>{if(!ready)throw Error('provider down');if(laggedPage&&lagAfterWrite-->0)return structuredClone(laggedPage);return structuredClone(staleRead||page);},
   updatePage:async({version,bodyHtml})=>{
    if(block)await block;
    if(failBeforeWrite){failBeforeWrite=false;throw Error('write unavailable');}
    assert.equal(version,page.version.number);
    if(lagAfterWrite>0)laggedPage=structuredClone(page);
    count++;page.version.number++;page.body.storage.value=bodyHtml;
    if(failAfterWrite){failAfterWrite=false;throw Error('response lost');}
   }});
  const client=(who=actor,key=scope)=>sync.create({root,actor:who,scope:()=>key,store,verify:async()=>{}});
  const stage=(client,row,action,payload)=>client.stage(row,change(row.state,actor,action,payload));
  await fn({store,client,stage,row:await store.read('1'),root,count:()=>count,offline:()=>{ready=false;},online:()=>{ready=true;},loseResponse:()=>{failAfterWrite=true;},rejectWrite:()=>{failBeforeWrite=true;},blockWrite:p=>{block=p;},
  lagNextWrite:reads=>{lagAfterWrite=reads;},
  bumpRevision:()=>{page.version.number++;},storage:()=>page.body.storage.value,
  changePageStorage:value=>{page.body.storage.value+=value;page.version.number++;},
  forceState:value=>{page.body.storage.value=body(value);page.version.number++;},
  staleReads:()=>{const snapshot=structuredClone(page);return ()=>{staleRead=snapshot;};},freshReads:()=>{staleRead=null;}
 });
 }finally{await fs.rm(dir,{recursive:true,force:true});}
}
test('Grill saves and resumes from private SQLite while Confluence is unavailable',()=>fixture(async f=>{
 const a=f.client();f.offline();
 const saved=f.stage(a,f.row,'grill-save',{sourceChecksum:checksum,answers:['The account owner']});
 assert.equal(saved.state.grill.answers[0],'The account owner');
 await assert.rejects(a.flush(saved),/provider down/);
 assert.equal(f.count(),0);
 const reopened=f.client(),localRow=reopened.view(f.row);
 assert.equal(localRow.state.grill.answers[0],'The account owner');
 assert.equal(f.client('other',[...scope,'other']).view(f.row).state.grill.answers[0],'');
 f.online();await reopened.flush(localRow);
 assert.equal(f.count(),1);
 assert.equal(reopened.get(f.row),null);
 assert.equal((await f.store.read('1')).state.grill.answers[0],'The account owner');
}));
test('lost Confluence response is read back and not written twice',()=>fixture(async f=>{
 const a=f.client();
 const saved=f.stage(a,f.row,'grill-save',{sourceChecksum:checksum,answers:['First answer']});
 f.loseResponse();await assert.rejects(a.flush(saved),/response lost/);
 assert.equal(f.count(),1);assert.ok(a.get(f.row));
 await f.client().flush(saved);
 assert.equal(f.count(),1);assert.equal(a.get(f.row),null);
 // A pending AI continuation still holds its local revision when sync completes.
 const next=f.stage(a,saved,'grill-save',{sourceChecksum:checksum,answers:['Refined answer']});
 await a.flush(next);assert.equal((await f.store.read('1')).state.grill.answers[0],'Refined answer');
}));
test('approval automatically reconciles a revision-only Confluence change',()=>fixture(async f=>{
 const a=f.client();
 const saved=f.stage(a,f.row,'grill-save',{sourceChecksum:checksum,answers:['Reviewed answer']});
 f.bumpRevision();f.bumpRevision();
 const remote=await f.store.read('1');
 assert.equal(a.view(remote).syncConflict,false);
 const approved=await a.flushApproved(a.view(remote));
 assert.equal(approved.revision,f.row.revision+3);
 assert.equal(approved.state.grill.answers[0],'Reviewed answer');
 assert.equal(f.count(),1);
 assert.equal(a.get(saved),null);
 assert.ok(!approved.state.jiraPlanApproval&&!approved.state.publicationJournal);
}));
test('a pre-upgrade outbox can reconcile exact generated page storage',()=>fixture(async f=>{
 const a=f.client();
 const {storageHash,...oldRow}=f.row;
 const saved=f.stage(a,oldRow,'grill-save',{sourceChecksum:checksum,answers:['Legacy draft']});
 f.bumpRevision();
 assert.equal(a.view(await f.store.read('1')).syncConflict,false);
 assert.equal((await a.flushApproved(saved)).state.grill.answers[0],'Legacy draft');
 assert.equal(f.count(),1);
}));
test('a verified identical draft already saved at another revision needs no extra write',()=>fixture(async f=>{
 const a=f.client();
 const saved=f.stage(a,f.row,'grill-save',{sourceChecksum:checksum,answers:['Already present']});
 await f.store.syncDraftState('1',f.row.revision,f.row.state,saved.state,actor);
 f.bumpRevision();
 const remote=await f.store.read('1');
 assert.equal(a.view(remote).syncConflict,false);
 assert.equal((await a.flushApproved(saved)).revision,remote.revision);
 assert.equal(f.count(),1);
 assert.equal(a.get(saved),null);
}));
test('reconciling a lost response at a later revision keeps newer local edits',()=>fixture(async f=>{
 const a=f.client();
 const first=f.stage(a,f.row,'grill-save',{sourceChecksum:checksum,answers:['Sent first']});
 f.loseResponse();
 await assert.rejects(a.flush(first),/response lost/);
 f.bumpRevision();
 const latest=f.stage(a,first,'grill-save',{sourceChecksum:checksum,answers:['Newer local answer']});
 assert.equal(a.view(await f.store.read('1')).syncConflict,false);
 assert.equal((await a.flushApproved(latest)).state.grill.answers[0],'Newer local answer');
 assert.equal(f.count(),2);
 assert.equal(a.get(latest),null);
}));
test('an uncommitted write is refreshed to the latest local draft after a version bump',()=>fixture(async f=>{
 const a=f.client();
 const first=f.stage(a,f.row,'grill-save',{sourceChecksum:checksum,answers:['Old local answer']});
 f.rejectWrite();
 await assert.rejects(a.flush(first),/write unavailable/);
 assert.ok(a.get(first).flight);
 const newest=f.stage(a,first,'grill-save',{sourceChecksum:checksum,answers:['Latest draft']});
 f.bumpRevision();
 assert.equal((await a.flushApproved(newest)).state.grill.answers[0],'Latest draft');
 assert.equal(f.count(),1);
 assert.equal(a.get(newest),null);
}));
test('a stale Confluence read cannot roll the outbox base backward',()=>fixture(async f=>{
 const a=f.client();
 const useStale=f.staleReads();
 f.bumpRevision();
 const expectedRevision=f.row.revision+1;
 const saved=f.stage(a,await f.store.read('1'),'grill-save',{sourceChecksum:checksum,answers:['Reviewed']});
 useStale();
 await assert.rejects(a.flush(saved),/older draft revision/);
 assert.equal(a.get(saved).base.revision,expectedRevision);
 assert.equal(f.count(),0);
 f.freshReads();
 await a.flush(saved);
 assert.equal((await f.store.read('1')).state.grill.answers[0],'Reviewed');
 assert.equal(f.count(),1);
}));
test('selecting a newer local draft leaves unrelated Confluence content intact',()=>fixture(async f=>{
 const a=f.client();
 const localDraft={...change(f.row.state,actor,'grill-save',{sourceChecksum:checksum,answers:['Keep locally']}),updatedAt:new Date(Date.parse(f.row.state.updatedAt)+1000).toISOString()};
 const saved=a.stage(f.row,localDraft);
 const note='<p data-note="review">Confluence-only reviewer note</p>';
 f.changePageStorage(note);
 const remote=await f.store.read('1');
 assert.equal(a.view(remote).syncConflict,false);
 const approved=await a.flushApproved(saved);
 assert.equal(f.count(),1);
 assert.equal(approved.state.grill.answers[0],'Keep locally');
 assert.ok(f.storage().endsWith(note));
 // A subsequent verified publication-side save also preserves the page content.
 await f.store.save('1',approved.revision,'grill-save',{sourceChecksum:checksum,answers:['Updated']});
 assert.ok(f.storage().endsWith(note));
}));
test('latest shared draft replaces the older local draft when the workspace opens',()=>fixture(async f=>{
 const a=f.client();
 const sourceChecksum=checksum,action='grill-save';
 const localDraft={...change(f.row.state,actor,action,{sourceChecksum,answers:['Private answer']}),updatedAt:'2026-12-18T06:00:00.000Z'};
 const saved=a.stage(f.row,localDraft);
 const remoteDraft={...change(f.row.state,actor,action,{sourceChecksum,answers:['Remote answer']}),updatedAt:'2026-12-18T06:01:00.000Z'};
 const remote=await f.store.syncDraftState('1',f.row.revision,f.row.state,remoteDraft,actor);
 assert.equal(a.view(remote).syncConflict,false);
 a.adoptNewerShared(remote);
 assert.equal(a.get(saved),null);
 assert.equal(a.view(remote).state.grill.answers[0],'Remote answer');
 assert.equal(f.count(),1);
 const entry=local.get(f.root,[...scope,f.row.pageId],'draft-confluence-outbox-v1');
 assert.equal(entry.previousConflict,undefined);
 assert.equal(entry.state.grill.answers[0],'Remote answer');
 assert.equal(JSON.stringify(entry).includes('Private answer'),false);
 await assert.rejects(a.flushApproved(saved),/review the latest/i);
}));
test('generated requirements and the exact editable Jira plan are persisted before remote sync',()=>fixture(async f=>{
 const a=f.client();f.offline();
 let row=f.stage(a,f.row,'grill-complete',{sourceChecksum:checksum,answers:['Only owners']});
 const answers=Object.fromEntries(QUESTIONS.map(([key])=>[key,key==='questions'?'NONE':'Source-backed '+key]));
 row=f.stage(a,row,'discovery',{answers});
 row=f.stage(a,row,'review',{text:'Verified source context.'});
 row=f.stage(a,row,'complete-ai-review',{});
 row=f.stage(a,row,'generate',{requirements:[{title:'Person names',objective:'Maintain names',scope:'Create and edit names',acceptanceCriteria:'Saved names are visible',features:[]}]});
 assert.equal(f.client().view(f.row).state.requirements[0].title,'Person names');
 const plan=jira.prepare(row.state);
 row=f.stage(a,row,'prepare-jira',{binding:plan.binding});
 const edit={path:plan.editorItems[0].path,summary:'Refined name management',description:'Keep the approved owner scope',acceptanceCriteria:'Names are visible',definitionOfDone:'Evidence recorded'};
 row=f.stage(a,row,'save-jira-preview-edits',{binding:plan.binding,edits:[edit]});
 const finalPlan=jira.prepare(row.state);
 assert.ok(local.savePlan(f.root,scope,row,finalPlan));
 assert.equal(local.queue(f.root,scope,finalPlan.binding).length,finalPlan.items.length);
 assert.ok(local.queue(f.root,scope,finalPlan.binding).every(item=>item.jira_key===null));
 assert.equal(f.count(),0);
 await assert.rejects(a.flushApproved(row),/local edits are safe/);
 assert.equal(f.count(),0);
 f.online();f.bumpRevision();
 const remote=await a.flushApproved(a.view(await f.store.read('1')));
 assert.equal(f.count(),1);
 assert.equal(remote.state.jiraPlan.binding,finalPlan.binding);
 assert.equal(remote.state.requirements[0].title,'Person names');
 assert.ok(!remote.state.jiraPlanApproval&&!remote.state.publicationJournal);
}));
test('a queued snapshot cannot change Confluence visibility or authorize publication',()=>fixture(async f=>{
 await assert.rejects(f.store.syncDraftState('1',f.row.revision,f.row.state,{...f.row.state,visibility:'hide'},actor),/shared identity, source, or lifecycle/);
 await assert.rejects(f.store.syncDraftState('1',f.row.revision,f.row.state,{...f.row.state,jiraPlanApproval:{actor}},actor),/not eligible/);
 assert.equal(f.count(),0);
}));
test('edits made during an in-flight sync are queued and sent in the next revision',()=>fixture(async f=>{
 const a=f.client();
 let resume;
 f.blockWrite(new Promise(r=>{resume=r;}));
 const first=f.stage(a,f.row,'grill-save',{sourceChecksum:checksum,answers:['First answer']});
 const sending=a.flush(first);
 while(!a.get(first).flight)await new Promise(r=>setImmediate(r));
 const latest=f.stage(a,first,'grill-save',{sourceChecksum:checksum,answers:['Second answer']});
 assert.equal(a.get(latest).state.grill.answers[0],'Second answer');
 resume();await sending;
 assert.equal(f.count(),2);
 assert.equal((await f.store.read('1')).state.grill.answers[0],'Second answer');
 assert.equal(a.get(latest),null);
}));

test('manual approval can use the exact draft already synced in the background',()=>fixture(async f=>{
 const client=f.client();
 const shown=f.stage(client,f.row,'grill-save',{sourceChecksum:checksum,answers:['Reviewed']});
 await client.flush(shown);
 assert.equal((await client.flushApproved(shown)).state.grill.answers[0],'Reviewed');
 assert.equal(f.count(),1);
 const remote=await f.store.read('1');
 await f.store.save('1',remote.revision,'grill-save',{sourceChecksum:checksum,answers:['Unreviewed']});
 await assert.rejects(client.flushApproved(shown),/review the latest/i);
}));
test('a newer local or conflicting remote draft cannot be approved from a stale screen',()=>fixture(async f=>{
 const client=f.client();
 const shown=f.stage(client,f.row,'grill-save',{sourceChecksum:checksum,answers:['Reviewed']});
 const latest=f.stage(client,shown,'grill-save',{sourceChecksum:checksum,answers:['Unreviewed']});
 await assert.rejects(client.flushApproved(shown),/review the latest/i);
 assert.equal(f.count(),0);
 await f.store.save('1',f.row.revision,'grill-save',{sourceChecksum:checksum,answers:['Remote']});
 await assert.rejects(client.flushApproved(latest),/review the latest/i);
 assert.equal(f.count(),1);
 assert.equal(client.view(await f.store.read('1')).state.grill.answers[0],'Remote');
}));

test('background sync leaves SQLite readable and approval reuses the same in-flight write',()=>fixture(async f=>{
 const a=f.client();
 let release;
 f.blockWrite(new Promise(resolve=>{release=resolve;}));
 const row=f.stage(a,f.row,'grill-save',{sourceChecksum:checksum,answers:['Retained']});
 const slow=a.flush(row);
 const approved=a.flushApproved(row);
 try{
  assert.equal(a.view(f.row).state.grill.answers[0],'Retained');
  assert.equal(a.flush(row),slow);
  assert.equal(f.count(),0);
 }finally{release();}
 await slow;
 assert.equal((await approved).state.grill.answers[0],'Retained');
 assert.equal(f.count(),1);
 assert.equal((await f.store.read('1')).state.grill.answers[0],'Retained');
}));

test('the newer local draft is reconciled without creating a competing backup',()=>fixture(async f=>{
 const a=f.client();
 const action='grill-save',sourceChecksum=checksum;
 const saved=a.stage(f.row,{...change(f.row.state,actor,action,{sourceChecksum,answers:['Latest local']}),updatedAt:'2026-12-18T06:02:00.000Z'});
 const remoteDraft={...change(f.row.state,actor,action,{sourceChecksum,answers:['Shared competing content']}),updatedAt:'2026-12-18T06:01:00.000Z'};
 const remote=await f.store.syncDraftState('1',f.row.revision,f.row.state,remoteDraft,actor);
 assert.equal(a.view(remote).syncConflict,false);
 const verified=await a.flushApproved(saved);
 assert.equal(f.count(),2);
 assert.equal(verified.state.grill.answers[0],'Latest local');
 const entry=local.get(f.root,[...scope,f.row.pageId],'draft-confluence-outbox-v1');
 assert.equal(entry.previousConflict,undefined);
 assert.equal(JSON.stringify(entry).includes('Shared competing content'),false);
 assert.ok(!verified.state.jiraPlanApproval&&!verified.state.publicationJournal);
}));
test('equal timestamps keep the shared version and invalidate an approval from the old local view',()=>fixture(async f=>{
 const a=f.client();
 const action='grill-save',sourceChecksum=checksum,updatedAt='2026-12-18T06:01:00.000Z';
 const saved=a.stage(f.row,{...change(f.row.state,actor,action,{sourceChecksum,answers:['Local draft']}),updatedAt});
 const shared={...change(f.row.state,actor,action,{sourceChecksum,answers:['Shared draft']}),updatedAt};
 await f.store.syncDraftState('1',f.row.revision,f.row.state,shared,actor);
 await assert.rejects(a.flushApproved(saved),/review the latest/i);
 assert.equal(f.count(),1);
 assert.equal((await f.store.read('1')).state.grill.answers[0],'Shared draft');
 assert.equal(a.get(saved),null);
}));
test('latest draft selection never crosses ownership boundaries',()=>fixture(async f=>{
 const a=f.client();
 const saved=f.stage(a,f.row,'grill-save',{sourceChecksum:checksum,answers:['Local draft']});
 const outside=f.client('other',scope);
 await assert.rejects(outside.flush(saved),{code:'ATGV_BR_SYNC_CONFLICT'});
 assert.equal(f.count(),0);
 assert.equal(a.get(saved).state.grill.answers[0],'Local draft');
}));
test('a verified reopen removes an obsolete recovery copy without mutating Confluence',()=>fixture(async f=>{
 const a=f.client(),key=[...scope,f.row.pageId];
 const saved=f.stage(a,f.row,'grill-save',{sourceChecksum:checksum,answers:['Current draft']});
 const pending=a.get(saved);
 local.updateCheckpoint(f.root,key,'draft-confluence-outbox-v1',()=>({...pending,previousConflict:{state:{answer:'Old version'}}}));
 const other=f.client('other',scope);
 other.adoptNewerShared(f.row);
 assert.ok(local.get(f.root,key,'draft-confluence-outbox-v1').previousConflict);
 a.adoptNewerShared(f.row);
 const after=local.get(f.root,key,'draft-confluence-outbox-v1');
 assert.equal(after.previousConflict,undefined);
 assert.equal(after.state.grill.answers[0],'Current draft');
 assert.equal(f.count(),0);
}));

function stageJiraPreview(f,client,base=f.row,openDecision=false){
 if(base.decisionRecovery)base=f.stage(client,base,'discovery',{answers:base.state.answers});
 let row=base.state.grill.completed?base:f.stage(client,base,'grill-complete',{sourceChecksum:checksum,answers:['Only owners']});
 const answers=Object.fromEntries(QUESTIONS.map(([key])=>[key,key==='questions'?(openDecision?'Who approves?':'NONE'):'Source-backed '+key]));
 row=f.stage(client,row,'discovery',{answers});
 if(openDecision)row=f.stage(client,row,'generalize-decisions',{answers,decisionDraft:{binding:require('../src/ba-discovery-decision-resolution').binding(answers)}});
 row=f.stage(client,row,'review',{text:'Verified source context.'});
 row=f.stage(client,row,'complete-ai-review',{});
 row=f.stage(client,row,'generate',{requirements:[{title:'Person names',objective:'Maintain names',scope:'Create and edit names',acceptanceCriteria:'Saved names are visible',features:[]}]});
 const plan=jira.prepare(row.state);
 row=f.stage(client,row,'prepare-jira',{binding:plan.binding});
 return f.stage(client,row,'save-jira-preview-edits',{binding:plan.binding,edits:[{path:plan.editorItems[0].path,summary:'Refined name management',description:'Keep the approved owner scope',acceptanceCriteria:'Names are visible',definitionOfDone:'Evidence recorded'}]});
}
test('manual Jira publish commits SQLite preview and approval together, without a separate Confluence draft write',()=>fixture(async f=>{
 const a=f.client(),shown=stageJiraPreview(f,a),binding=shown.state.jiraPlan.binding;
 const note='<p>Reviewer note</p>';
 f.changePageStorage(note);
 const saved=await a.approveForPublication(shown,binding);
 assert.equal(f.count(),1);
 assert.ok(f.storage().endsWith(note));
 assert.equal(saved.state.jiraPlanApproval.binding,binding);
 assert.equal(jira.prepare(saved.state).editorItems[0].summary,'Refined name management');
 assert.equal(a.get(shown),null);
}));
test('a lost approval response can be reconciled without a second write',()=>fixture(async f=>{
 const a=f.client(),shown=stageJiraPreview(f,a),binding=shown.state.jiraPlan.binding;
 f.loseResponse();
 await assert.rejects(a.approveForPublication(shown,binding),/response lost/);
 assert.ok(a.get(shown));
 assert.equal((await f.client().approveForPublication(shown,binding)).state.jiraPlanApproval.binding,binding);
 assert.equal(a.get(shown),null);
 assert.equal(f.count(),1);
}));
test('a newer local work item edit invalidates approval from another window',()=>fixture(async f=>{
 const a=f.client(),shown=stageJiraPreview(f,a),binding=shown.state.jiraPlan.binding;
 f.stage(f.client(),shown,'save-jira-preview-edits',{binding,edits:[{path:jira.prepare(shown.state).editorItems[0].path,summary:'A newer edit',description:'Keep the approved owner scope',acceptanceCriteria:'Names are visible',definitionOfDone:'Evidence recorded'}]});
 await assert.rejects(a.approveForPublication(shown,binding),/review the latest/i);
 assert.equal(f.count(),0);
}));
test('Confluence outage preserves SQLite preview and does not bypass the shared Jira write lock',()=>fixture(async f=>{
 const a=f.client(),shown=stageJiraPreview(f,a);
 f.offline();
 await assert.rejects(a.approveForPublication(shown,shown.state.jiraPlan.binding),/provider down/);
 assert.equal(f.count(),0);
 assert.equal(a.get(shown).state.jiraPlan.binding,shown.state.jiraPlan.binding);
}));

test('Jira publish can recover a verified legacy base from the intact SQLite preview',()=>fixture(async f=>{
 f.forceState({...change(f.row.state,actor,'grill-complete',{sourceChecksum:checksum,answers:['Only owners']}),decisionDraft:{binding:'f'.repeat(64)}});
 await assert.rejects(f.store.read('1'),{code:'ATGV_STALE_DECISION_DRAFT'});
 const stale=await f.store.readForView('1'),a=f.client();
 // Local preparation started from this verified revision and replaced the
 // obsolete decision checkpoint before producing the reviewed plan.
 const shown=stageJiraPreview(f,a,stale);
 assert.equal(a.view(stale).decisionRecovery,false);
 const saved=await a.approveForPublication(a.view(stale),shown.state.jiraPlan.binding);
 assert.equal(saved.state.jiraPlanApproval.binding,shown.state.jiraPlan.binding);
 assert.equal(saved.state.decisionDraft,undefined);
 assert.equal(a.get(stale),null);
 assert.equal(f.count(),1);
}));
test('approval waits for the new shared revision when a read replica returns a stale decision',()=>fixture(async f=>{
 f.forceState({...change(f.row.state,actor,'grill-complete',{sourceChecksum:checksum,answers:['Only owners']}),decisionDraft:{binding:'f'.repeat(64)}});
 const stale=await f.store.readForView('1'),a=f.client(),shown=stageJiraPreview(f,a,stale);
 f.lagNextWrite(2);
 const saved=await a.approveForPublication(shown,shown.state.jiraPlan.binding);
 assert.equal(saved.state.jiraPlanApproval.binding,shown.state.jiraPlan.binding);
 assert.equal(saved.decisionRecovery,undefined);
 assert.equal(f.count(),1);
 assert.equal(a.get(stale),null);
}));
test('persistent stale reads fail closed and a later retry reconciles the existing approval',()=>fixture(async f=>{
 f.forceState({...change(f.row.state,actor,'grill-complete',{sourceChecksum:checksum,answers:['Only owners']}),decisionDraft:{binding:'f'.repeat(64)}});
 const stale=await f.store.readForView('1'),a=f.client(),shown=stageJiraPreview(f,a,stale);
 f.lagNextWrite(4);
 await assert.rejects(a.approveForPublication(shown,shown.state.jiraPlan.binding),{code:'ATGV_STALE_DECISION_DRAFT'});
 assert.equal(f.count(),1);
 assert.ok(a.get(shown));
 const saved=await a.approveForPublication(shown,shown.state.jiraPlan.binding);
 assert.equal(saved.state.jiraPlanApproval.binding,shown.state.jiraPlan.binding);
 assert.equal(f.count(),1);
}));
test('a different stale shared state is never silently overwritten to publish',()=>fixture(async f=>{
 f.forceState({...change(f.row.state,actor,'grill-complete',{sourceChecksum:checksum,answers:['Only owners']}),decisionDraft:{binding:'f'.repeat(64)}});
 const stale=await f.store.readForView('1'),a=f.client(),shown=stageJiraPreview(f,a,stale);
 f.forceState({...stale.state,title:'Different shared draft'});
 await assert.rejects(a.approveForPublication(shown,shown.state.jiraPlan.binding),{code:'ATGV_JIRA_APPROVAL_STALE_SHARED_DECISION'});
 assert.equal(f.count(),0);
 assert.ok(a.get(stale));
}));
test('an older shared stale decision checkpoint does not keep a newer verified SQLite preview from Jira',()=>fixture(async f=>{
 const a=f.client(),shown=stageJiraPreview(f,a),binding=shown.state.jiraPlan.binding;
 const stale=change(f.row.state,actor,'grill-complete',{sourceChecksum:checksum,answers:['Only owners']});
 f.forceState({...stale,updatedAt:'2020-01-01T00:00:00.000Z',decisionDraft:{binding:'f'.repeat(64)}});
 const saved=await a.approveForPublication(shown,binding);
 assert.equal(saved.state.jiraPlanApproval.binding,binding);
 assert.equal(saved.state.decisionDraft,undefined);
 assert.equal(f.count(),1);
}));
test('an audited background update does not invalidate an identical Jira preview after sync',()=>fixture(async f=>{
 const a=f.client(),shown=stageJiraPreview(f,a);
 await a.flush(shown);
 const saved=await f.store.read('1');
 f.forceState({...saved.state,updatedAt:'2026-12-18T07:26:36.000Z'});
 const verified=await a.approveForPublication(shown,shown.state.jiraPlan.binding);
 assert.equal(verified.state.jiraPlan.binding,shown.state.jiraPlan.binding);
 assert.equal(f.count(),1);
}));
test('an audit-only SQLite save in another window does not reject the explicit Jira publish click',()=>fixture(async f=>{
 const a=f.client(),shown=stageJiraPreview(f,a),binding=shown.state.jiraPlan.binding;
 const later=f.client().stage(shown,{...shown.state,updatedAt:'2026-12-18T07:26:36.000Z',history:[...shown.state.history]});
 assert.notEqual(later.revision,shown.revision);
 const saved=await a.approveForPublication(shown,binding);
 assert.equal(saved.state.jiraPlanApproval.binding,binding);
 assert.equal(a.get(shown),null);
 assert.equal(f.count(),1);
}));
test('an audit-only save during the shared approval write is reconciled without losing a draft',()=>fixture(async f=>{
 const a=f.client(),shown=stageJiraPreview(f,a),binding=shown.state.jiraPlan.binding;
 let entered,release;
 const arrived=new Promise(r=>{entered=r;});
 f.blockWrite({then(resolve){entered();release=resolve;}});
 const publishing=a.approveForPublication(shown,binding);
 await arrived;
 f.client().stage(shown,{...shown.state,updatedAt:'2026-12-18T07:26:37.000Z'});
 release();
 const saved=await publishing;
 assert.equal(saved.state.jiraPlanApproval.binding,binding);
 assert.equal(a.get(shown),null);
 assert.equal(f.count(),1);
}));
test('a shared audit-only change can complete an equivalent pending SQLite save before Jira',()=>fixture(async f=>{
 const a=f.client(),shown=stageJiraPreview(f,a),binding=shown.state.jiraPlan.binding;
 f.forceState({...shown.state,updatedAt:'2099-01-01T00:00:00.000Z'});
 const saved=await a.approveForPublication(shown,binding);
 assert.equal(saved.state.jiraPlan.binding,binding);
 assert.equal(a.get(shown),null);
 assert.equal(f.count(),0);
}));
test('Jira publish repairs a mismatched shared requirement using intact SQLite history',()=>fixture(async f=>{
 const a=f.client(),shown=stageJiraPreview(f,a), binding=shown.state.jiraPlan.binding;
 const remote=structuredClone(shown.state);
 remote.updatedAt='2020-01-01T00:00:00.000Z';
 remote.requirements[0].objective='A damaged shared requirement';
 f.forceState(remote);
 await assert.rejects(f.store.read('1'),{code:'ATGV_REQUIREMENT_IDENTITY_MISMATCH'});
 const verified=await f.store.readForDraftRecovery('1');
 assert.equal(verified.identityRecovery,true);
 assert.equal(a.canRecover(verified),true);
 const saved=await a.approveForPublication(a.view(verified),binding);
 assert.equal(saved.state.jiraPlanApproval.binding,binding);
 assert.deepEqual(saved.state.requirementIdentities,shown.state.requirementIdentities);
 assert.deepEqual(saved.state.requirements,shown.state.requirements);
 assert.equal(a.get(shown),null);
}));
test('Jira publish cannot replace a conflicting permanent requirement ID from shared history',()=>fixture(async f=>{
 const a=f.client(),shown=stageJiraPreview(f,a);
 const remote=structuredClone(shown.state);
 remote.updatedAt='2020-01-01T00:00:00.000Z';
 remote.requirementIdentities[0].hash='e'.repeat(64);
 f.forceState(remote);
 const verified=await f.store.readForDraftRecovery('1');
 assert.equal(a.canRecover(verified),false);
 await assert.rejects(a.approveForPublication(shown,shown.state.jiraPlan.binding),{publicationReason:'requirement-history-mismatch'});
 assert.equal(f.count(),0);
 assert.ok(a.get(shown));
}));
test('reordered shared requirement fields with the same content keep their original ID binding',()=>fixture(async f=>{
 const a=f.client(),shown=stageJiraPreview(f,a);
 const remote=structuredClone(shown.state);
 remote.requirements[0]=Object.fromEntries(Object.entries(remote.requirements[0]).reverse());
 f.forceState(remote);
 const verified=await f.store.read('1');
 assert.deepEqual(verified.state.requirementIdentities,shown.state.requirementIdentities);
 assert.deepEqual(verified.state.requirements,shown.state.requirements);
 remote.requirements[0].extra='Not part of the original proposal';
 f.forceState(remote);
 await assert.rejects(f.store.read('1'),{code:'ATGV_REQUIREMENT_IDENTITY_MISMATCH'});
}));
test('unrecoverable shared identity reports why without exposing draft contents',()=>fixture(async f=>{
 const a=f.client(),shown=stageJiraPreview(f,a);
 const remote=structuredClone(shown.state);
 remote.requirementIdentities[0].hash='e'.repeat(64);
 f.forceState(remote);
 await assert.rejects(a.approveForPublication(shown,shown.state.jiraPlan.binding),
  {publicationReason:'requirement-history-mismatch',publicationRecoveryReason:'existing-id-binding-differs'});
 await assert.rejects(f.client(actor,[...scope,'another-device']).approveForPublication(shown,shown.state.jiraPlan.binding),
  {publicationReason:'requirement-history-mismatch',publicationRecoveryReason:'no-pending-local-draft'});
 assert.equal(f.count(),0);
}));
test('a newer shared audit does not block recovery of the exact ledger-proven requirement content',()=>fixture(async f=>{
 const a=f.client(),shown=stageJiraPreview(f,a),binding=shown.state.jiraPlan.binding;
 const remote=structuredClone(shown.state);
 remote.updatedAt='2099-01-01T00:00:00.000Z';
 remote.requirements[0].objective='Damaged shared objective';
 const sharedAudit={at:remote.updatedAt,actor,action:'shared-audit'};
 remote.history.push(sharedAudit);
 f.forceState(remote);
 const verified=await f.store.readForDraftRecovery('1');
 assert.equal(a.canRecover(verified),true);
 const saved=await a.approveForPublication(a.view(verified),binding);
 assert.deepEqual(saved.state.requirements,shown.state.requirements);
 assert.deepEqual(saved.state.requirementIdentities,shown.state.requirementIdentities);
 assert.ok(saved.state.history.some(event=>event.action===sharedAudit.action));
 assert.equal(f.count(),1);
}));
test('a newer damaged shared draft with different authored edits is not overwritten',()=>fixture(async f=>{
 const a=f.client(),shown=stageJiraPreview(f,a);
 const remote=structuredClone(shown.state);
 remote.updatedAt='2099-01-01T00:00:00.000Z';
 remote.requirements[0].objective='Damaged shared objective';
 remote.review.text='Newer shared review edited separately';
 f.forceState(remote);
 await assert.rejects(a.approveForPublication(shown,shown.state.jiraPlan.binding),
  {publicationReason:'requirement-history-mismatch',publicationRecoveryReason:'local-draft-not-newer-or-anchored'});
 assert.equal(f.count(),0);
 assert.ok(a.get(shown));
}));
function damagedApprovedState(shown){
 const binding=shown.state.jiraPlan.binding;
 const remote=change(structuredClone(shown.state),actor,'approve-jira-plan',{binding,warningsAccepted:true});
 remote.requirements[0].objective='Damaged copy of an already approved requirement';
 return {remote,binding};
}
test('approved Jira retry repairs only requirements proven by the existing ledger and retains the original approval',()=>fixture(async f=>{
 const a=f.client(),shown=stageJiraPreview(f,a),{remote,binding}=damagedApprovedState(shown);
 f.forceState(remote);
 const recovery=await f.store.readForDraftRecovery('1');
 assert.equal(a.canRecover(recovery),true);
 const saved=await a.approveForPublication(a.view(recovery),binding);
 assert.deepEqual(saved.state.jiraPlanApproval,remote.jiraPlanApproval);
 assert.deepEqual(saved.state.requirementIdentities,remote.requirementIdentities);
 assert.deepEqual(saved.state.requirements,shown.state.requirements);
 assert.deepEqual(saved.state.history.slice(0,-1),remote.history);
 assert.equal(saved.state.history.at(-1).action,'recover-approved-requirement-history');
 assert.equal(a.get(shown),null);
 assert.equal(f.count(),1);
}));
test('approved history repair does not overwrite a mismatch in other authored fields',()=>fixture(async f=>{
 const a=f.client(),shown=stageJiraPreview(f,a),{remote,binding}=damagedApprovedState(shown);
 remote.review.text='A different draft';
 f.forceState(remote);
 await assert.rejects(a.approveForPublication(shown,binding),{publicationRecoveryReason:'approved-plan-does-not-match-local-history'});
 assert.ok(a.get(shown));
 assert.equal(f.count(),0);
}));
test('lost response during approved history repair reconciles the same approved plan without rewriting it',()=>fixture(async f=>{
 const a=f.client(),shown=stageJiraPreview(f,a),{remote,binding}=damagedApprovedState(shown);
 f.forceState(remote);f.loseResponse();
 await assert.rejects(a.approveForPublication(shown,binding),/response lost/);
 const saved=await a.approveForPublication(shown,binding);
 assert.deepEqual(saved.state.jiraPlanApproval,remote.jiraPlanApproval);
 assert.equal(a.get(shown),null);
 assert.equal(f.count(),1);
}));
test('approved requirement repair refuses an existing journal before touching any shared evidence',()=>fixture(async f=>{
 const shown=stageJiraPreview(f,f.client()),{remote}=damagedApprovedState(shown);
 remote.publicationJournal={items:[{status:'in-flight'}]};
 const before=structuredClone(remote);
 const {repairApprovedRequirements}=require('../src/ba-independent-cycle-store');
 assert.throws(()=>repairApprovedRequirements(remote,shown.state,actor),/Publication journal exists/);
 assert.deepEqual(remote,before);
 assert.equal(f.count(),0);
}));
test('My BRs listing retains owned drafts with both stale decisions and mismatched requirement history',()=>fixture(async f=>{
 const a=f.client(),shown=stageJiraPreview(f,a);
 const remote=structuredClone(shown.state);
 remote.decisionDraft={binding:'f'.repeat(64)};
 remote.requirementIdentities[0].hash='e'.repeat(64);
 f.forceState(remote);
 const result=await f.store.list({viewOnly:true,recoveryOverview:true});
 assert.equal(result.errors.length,0);
 assert.equal(result.rows[0].identityRecovery,true);
 assert.equal(result.rows[0].decisionRecovery,true);
 assert.equal(a.canRecover(result.rows[0]),false);
 assert.equal(f.count(),0);
}));

test('manual publish repairs an obsolete decision binding without another approval or Jira attempt',()=>fixture(async f=>{
 const client=f.client(),draft=stageJiraPreview(f,client,f.row,true),binding=draft.state.jiraPlan.binding;
 const approved=await client.approveForPublication(draft,binding);
 f.forceState({...approved.state,decisionDraft:{binding:'f'.repeat(64)}});
 const recovered=await f.client().approveForPublication(approved,binding);
 assert.equal(recovered.state.decisionDraft.binding,approved.state.decisionDraft.binding);
 assert.deepEqual(recovered.state.jiraPlanApproval,approved.state.jiraPlanApproval);
 assert.deepEqual(recovered.state.requirementIdentities,approved.state.requirementIdentities);
 assert.equal(f.count(),2);
 assert.equal(jira.prepare(recovered.state).binding,binding);
}));

function approvalAndPreflight(shown){
 const plan=jira.prepare(shown.state);
 const approved=change(shown.state,actor,'approve-jira-plan',{binding:plan.binding,warningsAccepted:true});
 const report={binding:plan.binding,actor,projectId:'101',projectKey:'DEMO',checkedAt:new Date().toISOString(),checksPassed:true,publicationEnabled:false,errors:[],rows:plan.items.map(i=>({path:i.path,marker:i.marker,parent:i.parent,kind:i.kind,issueTypeId:'1',issueType:'Epic',subtask:false,schema:{},fields:[],blocking:[],existing:[]}))};
 return change(approved,actor,'record-jira-preflight',{report});
}
function approvedWithAlteredSharedAnswers(shown){
 const binding=shown.state.jiraPlan.binding;
 const remote=change(shown.state,actor,'approve-jira-plan',{binding,warningsAccepted:true});
 remote.answers.scope+=' (shared storage differs)';
 remote.answers.businessRules+=' (shared storage differs)';
 return remote;
}
test('approved retry recovers both damaged answers and requirement content together',()=>fixture(async f=>{
 const a=f.client(),shown=stageJiraPreview(f,a,f.row,true),binding=shown.state.jiraPlan.binding;
 const remote=approvedWithAlteredSharedAnswers(shown);
 remote.requirements[0].objective='Damaged shared requirement';
 f.forceState(remote);
 const recovery=await f.store.readForDraftRecovery('1');
 assert.equal(recovery.identityRecovery,true);
 assert.equal(recovery.decisionRecovery,true);
 assert.equal(a.canRecover(recovery),true);
 const saved=await a.approveForPublication(a.view(recovery),binding,destination);
 assert.deepEqual(saved.state.answers,shown.state.answers);
 assert.deepEqual(saved.state.requirements,shown.state.requirements);
 assert.deepEqual(saved.state.requirementIdentities,remote.requirementIdentities);
 assert.deepEqual(saved.state.jiraPlanApproval,remote.jiraPlanApproval);
 assert.equal(jira.prepare(saved.state).binding,binding);
 assert.equal(saved.state.publicationJournal,undefined);
 assert.equal(a.get(shown),null);
 assert.equal(f.count(),1);
}));
test('combined recovery retains local work and refuses unrelated edits or altered approval',async()=>{
 for(const tamper of ['review','ledger','approval','actor','intent'])await fixture(async f=>{
  const a=f.client(),shown=stageJiraPreview(f,a,f.row,true),binding=shown.state.jiraPlan.binding;
  const remote=approvedWithAlteredSharedAnswers(shown);
  remote.requirements[0].objective='Damaged shared requirement';
  if(tamper==='review')remote.review.text='Different shared review';
  if(tamper==='ledger')remote.requirementIdentities[0].hash='e'.repeat(64);
  if(tamper==='approval')remote.jiraPlanApproval.binding='e'.repeat(64);
  if(tamper==='actor')remote.jiraPlanApproval.actor='other-user';
  if(tamper==='intent'){
   const preflight=approvalAndPreflight(shown);
   remote.publicationIntent=preflight.publicationIntent;
  }
  f.forceState(remote);
  await assert.rejects(a.approveForPublication(shown,binding,destination));
  assert.ok(a.get(shown),tamper);
  assert.equal(f.count(),0,tamper);
 });
});
test('a lost combined recovery response is reconciled without a second write',()=>fixture(async f=>{
 const a=f.client(),shown=stageJiraPreview(f,a,f.row,true),binding=shown.state.jiraPlan.binding;
 const remote=approvedWithAlteredSharedAnswers(shown);
 remote.requirements[0].objective='Damaged shared requirement';
 f.forceState(remote);f.loseResponse();
 await assert.rejects(a.approveForPublication(shown,binding,destination),/response lost/);
 const saved=await a.approveForPublication(shown,binding,destination);
 assert.deepEqual(saved.state.answers,shown.state.answers);
 assert.deepEqual(saved.state.requirements,shown.state.requirements);
 assert.deepEqual(saved.state.jiraPlanApproval,remote.jiraPlanApproval);
 assert.equal(a.get(shown),null);
 assert.equal(f.count(),1);
}));
test('combined repair retries reads when the new revision initially exposes stale content',()=>fixture(async f=>{
 const a=f.client(),shown=stageJiraPreview(f,a,f.row,true),binding=shown.state.jiraPlan.binding;
 const remote=approvedWithAlteredSharedAnswers(shown);
 remote.requirements[0].objective='Damaged shared requirement';
 f.forceState(remote);
 const stale=await f.store.readForDraftRecovery('1'),read=f.store.readForDraftRecovery.bind(f.store);
 let delayed=0;
 f.store.readForDraftRecovery=async id=>{
  if(f.count()&&delayed++<2)return {...stale,revision:stale.revision+1};
  return read(id);
 };
 const saved=await a.approveForPublication(shown,binding,destination);
 assert.deepEqual(saved.state.answers,shown.state.answers);
 assert.deepEqual(saved.state.requirements,shown.state.requirements);
 assert.equal(f.count(),1);
 assert.equal(a.get(shown),null);
}));
test('unverified combined repair reports safe readback evidence and keeps the local draft',()=>fixture(async f=>{
 const a=f.client(),shown=stageJiraPreview(f,a,f.row,true),binding=shown.state.jiraPlan.binding;
 const remote=approvedWithAlteredSharedAnswers(shown);
 remote.requirements[0].objective='Damaged shared requirement';
 f.forceState(remote);
 const stale=await f.store.readForDraftRecovery('1'),read=f.store.readForDraftRecovery.bind(f.store);
 f.store.readForDraftRecovery=async id=>f.count()?{...stale,revision:stale.revision+1}:read(id);
 await assert.rejects(a.approveForPublication(shown,binding,destination),error=>{
  assert.match(error.message,/repair could not be verified/);
  assert.equal(error.publicationDiagnostics.repairExpectedRevision,stale.revision+1);
  assert.equal(error.publicationDiagnostics.repairActualRevision,stale.revision+1);
  assert.equal(error.publicationDiagnostics.repairIdentityRecovery,true);
  assert.equal(error.publicationDiagnostics.repairDecisionRecovery,true);
  assert.equal(error.publicationDiagnostics.repairContentMatches,false);
  assert.ok(!JSON.stringify(error.publicationDiagnostics).includes('Damaged shared requirement'));
  return true;
 });
 assert.equal(f.count(),1);
 assert.ok(a.get(shown));
}));
test('a stale approved shared answer checkpoint restores the exact SQLite snapshot without reapproval',()=>fixture(async f=>{
 const a=f.client(),shown=stageJiraPreview(f,a,f.row,true),binding=shown.state.jiraPlan.binding;
 const remote=approvedWithAlteredSharedAnswers(shown);
 f.forceState(remote);
 const stale=await f.store.readForDraftRecovery('1');
 assert.equal(stale.decisionRecovery,true);
 assert.equal(stale.identityRecovery,undefined);
 assert.equal(stale.state.jiraPlanApproval.binding,binding);
 assert.notEqual(jira.prepare(stale.state).binding,binding);
 const reopened=f.client().view(stale);
 assert.equal(reopened.decisionRecovery,false);
 assert.equal(reopened.syncConflict,false);
 assert.deepEqual(reopened.state.answers,shown.state.answers);
 const saved=await f.client().approveForPublication(reopened,binding,destination);
 assert.deepEqual(saved.state.answers,shown.state.answers);
 assert.deepEqual(saved.state.decisionDraft,shown.state.decisionDraft);
 assert.deepEqual(saved.state.jiraPlanApproval,remote.jiraPlanApproval);
 assert.deepEqual(saved.state.requirementIdentities,remote.requirementIdentities);
 assert.deepEqual(saved.state.source,remote.source);
 assert.deepEqual(saved.state.grill,remote.grill);
 assert.deepEqual(jira.prepare(saved.state).items,jira.prepare(shown.state).items);
 assert.equal(saved.state.publicationJournal,undefined);
 assert.equal(saved.state.publicationIntent,undefined);
 assert.equal(a.get(shown),null);
 const retry=await f.client().approveForPublication(shown,binding,destination);
 assert.equal(retry.revision,saved.revision);
 assert.equal(f.count(),1);
}));

test('safe plain JSON preserves spacing and entities in a shared BR checkpoint',()=>fixture(async f=>{
 const a=f.client(),shown=stageJiraPreview(f,a,f.row,true);
 const value='Names  and\u00a0roles &lt;owner&gt; <only>';
 const answers={...shown.state.answers,scope:value};
 const decisionDraft={binding:require('../src/ba-discovery-decision-resolution').binding(answers)};
 const state={...shown.state,answers,decisionDraft};
 state.jiraPlan={...state.jiraPlan,binding:jira.prepare(state).binding};
 f.forceState(state);
 const raw=f.storage();
 // Simulate a storage editor normalizing raw spaces and HTML entities.
 // None of the answer bytes depend on its HTML whitespace/entity handling.
 const edited=raw.replace(/ {2,}|&nbsp;| /g,' ').replace(/&amp;lt;/g,'&lt;');
 assert.equal(edited,raw);
 assert.ok(raw.includes('\\u0020\\u0020'));
 assert.ok(raw.includes('\\u00a0'));
 assert.ok(raw.includes('\\u0026lt;'));
 const reopened=await f.store.read('1');
 assert.equal(reopened.state.answers.scope,value);
 assert.equal(jira.prepare(reopened.state).binding,state.jiraPlan.binding);
}));

test('approved answers cannot be restored over a different Grill record or from a changed preview',()=>fixture(async f=>{
 const a=f.client(),shown=stageJiraPreview(f,a,f.row,true),binding=shown.state.jiraPlan.binding;
 const remote=approvedWithAlteredSharedAnswers(shown);
 f.forceState({...remote,grill:{...remote.grill,answers:['Different recorded answer']}});
 await assert.rejects(a.approveForPublication(shown,binding,destination),{code:approvalCode('STALE_SHARED_DECISION')});
 assert.equal(f.count(),0);
 assert.ok(a.get(shown));
 const changed={...shown,state:{...shown.state,answers:{...shown.state.answers,businessRules:'Unapproved policy'}}};
 f.forceState(remote);
 await assert.rejects(a.approveForPublication(changed,binding,destination),{code:approvalCode('DISPLAYED_BINDING_CHANGED')});
 assert.ok(a.get(shown));
 assert.equal(f.count(),0);
}));

test('recover damaged requirement content and obsolete decisions while retaining verified preflight',()=>fixture(async f=>{
 const a=f.client(),shown=stageJiraPreview(f,a,f.row,true),remote=approvalAndPreflight(shown);
 remote.requirements[0].objective='Damaged shared requirement';
 remote.decisionDraft.binding='f'.repeat(64);
 f.forceState(remote);
 const recovery=await f.store.readForDraftRecovery('1');
 assert.equal(recovery.identityRecovery,true);
 assert.equal(recovery.decisionRecovery,true);
 assert.equal(a.canRecover(recovery),true);
 const saved=await a.approveForPublication(a.view(recovery),shown.state.jiraPlan.binding,{projectId:'101',projectKey:'DEMO'});
 assert.equal(saved.decisionRecovery,undefined);
 assert.equal(saved.identityRecovery,undefined);
 assert.deepEqual(saved.state.publicationIntent,remote.publicationIntent);
 assert.deepEqual(saved.state.jiraPlanApproval,remote.jiraPlanApproval);
 assert.deepEqual(saved.state.requirements,shown.state.requirements);
 assert.deepEqual(saved.state.requirementIdentities,remote.requirementIdentities);
 assert.equal(a.get(shown),null);
 assert.equal(f.count(),1);
}));
test('the recovery envelope rejects tampered preflight and leaves SQLite untouched',()=>fixture(async f=>{
 const a=f.client(),shown=stageJiraPreview(f,a),remote=approvalAndPreflight(shown);
 remote.requirements[0].objective='Damaged shared requirement';
 remote.publicationIntent.projectId='202';
 f.forceState(remote);
 await assert.rejects(a.approveForPublication(shown,shown.state.jiraPlan.binding),/fingerprint mismatch/);
 assert.ok(a.get(shown));
 assert.equal(f.count(),0);
}));

const destination={projectId:'101',projectKey:'DEMO'};
const approvalCode=part=>'ATGV_JIRA_APPROVAL_'+part;
test('an intact SQLite draft with a legacy decision hash resumes past recovered shared preflight',()=>fixture(async f=>{
 const a=f.client(),canonical=stageJiraPreview(f,a,f.row,true);
 const {binding:decisionBinding}=require('../src/ba-discovery-decision-resolution');
 const answers=canonical.state.answers;
 const legacyBinding=decisionBinding(Object.fromEntries(Object.keys(answers).sort().map(k=>[k,answers[k]])));
 assert.notEqual(legacyBinding,canonical.state.decisionDraft.binding);
 const shown=a.stage(canonical,{...canonical.state,decisionDraft:{binding:legacyBinding}});
 const state=approvalAndPreflight(shown),binding=state.jiraPlan.binding;
 // A prior version left obsolete metadata on the shared record after preflight.
 state.decisionDraft.binding='f'.repeat(64);
 f.forceState(state);
 const saved=await a.approveForPublication({...shown,syncPending:false},binding,destination);
 assert.equal(saved.state.decisionDraft.binding,canonical.state.decisionDraft.binding);
 assert.deepEqual(saved.state.publicationIntent,state.publicationIntent);
 assert.deepEqual(saved.state.jiraPlanApproval,state.jiraPlanApproval);
 assert.deepEqual(saved.state.source,shown.state.source);
 assert.deepEqual(saved.state.grill,shown.state.grill);
 assert.deepEqual(saved.state.requirementIdentities,shown.state.requirementIdentities);
 assert.equal(a.get(shown),null);
 const restarted=await f.client().approveForPublication(shown,binding,destination);
 assert.equal(restarted.revision,saved.revision);
 assert.equal(f.count(),1);
}));

test('a saved preflight with an unchanged snapshot is reused, but destination changes are rejected',()=>fixture(async f=>{
 const a=f.client(),shown=stageJiraPreview(f,a),state=approvalAndPreflight(shown),binding=state.jiraPlan.binding;
 f.forceState(state);
 assert.equal(a.view(await f.store.read('1')).syncConflict,false);
 await a.flush(shown);
 assert.ok(a.get(shown));
 await assert.rejects(a.approveForPublication(shown,binding,{projectId:'202',projectKey:'DEMO'}),{code:approvalCode('SAVED_JIRA_DESTINATION_MISMATCH')});
 assert.ok(a.get(shown));
 const saved=await a.approveForPublication({...shown,revision:f.row.revision,syncPending:false},binding,destination);
 assert.deepEqual(saved.state.publicationIntent,state.publicationIntent);
 assert.equal(a.get(shown),null);
 assert.equal(f.count(),0);
}));

test('publisher reuses a verified preflight without overwriting it or rerunning prepare',()=>fixture(async f=>{
 const a=f.client(),shown=stageJiraPreview(f,a),state=approvalAndPreflight(shown);
 const phases=[],reserveReached=Error('test reached BR reservation');
 const {publish}=require('../src/ba-independent-publisher');
 await assert.rejects(publish({row:{...shown,state},store:{save:()=>assert.fail('unexpected state write')},actor,...destination,
  guard:async()=>{},onPhase:async phase=>phases.push(phase),
  inspect:()=>assert.fail('unexpected live preflight replacement'),reserve:()=>{throw reserveReached;}}),error=>error===reserveReached);
 assert.ok(phases.includes('Verify saved Jira preflight'));
}));

test('a different saved approval returns diagnostic revisions and field paths without business content',()=>fixture(async f=>{
 const a=f.client(),shown=stageJiraPreview(f,a),binding=shown.state.jiraPlan.binding;
 const edited=f.stage(a,shown,'save-jira-preview-edits',{binding,edits:[{path:jira.prepare(shown.state).editorItems[0].path,
  summary:'PRIVATE DIFFERENT SUMMARY',description:'PRIVATE DIFFERENT DESCRIPTION',acceptanceCriteria:'Accept',definitionOfDone:'Done'}]});
 f.forceState(approvalAndPreflight(edited));
 await assert.rejects(a.approveForPublication(shown,binding,destination),error=>{
  const d=error.publicationDiagnostics;
  assert.equal(error.code,approvalCode('SAVED_APPROVAL_CONTENT_MISMATCH'));
  assert.equal(d.displayedRevision,shown.revision);
  assert.equal(d.localRevision,edited.revision);
  assert.equal(d.sharedRevision,f.row.revision+1);
  assert.equal(d.baseRevision,f.row.revision);
  assert.equal(d.syncPending,true);
  assert.match(d.sharedDigest,/^[a-f0-9]{64}$/);
  assert.equal(d.requestedBinding,binding);
  assert.ok(d.sharedChangedFields.includes('jiraPreviewEdits[0].summary'));
  assert.ok(d.localChangedFields.includes('jiraPreviewEdits[0].description'));
  assert.doesNotMatch(JSON.stringify(d),/PRIVATE DIFFERENT/);
  assert.match(error.message,/SAVED_APPROVAL_CONTENT_MISMATCH/);
  return true;
 });
 assert.equal(a.get(shown).localRevision,edited.revision);
 assert.equal(f.count(),0);
}));

test('approval locks pause autosave across windows while retaining an actual later user edit',()=>fixture(async f=>{
 const a=f.client(),b=f.client(),shown=stageJiraPreview(f,a),binding=shown.state.jiraPlan.binding;
 let entered,release;
 const arrived=new Promise(r=>{entered=r;});
 f.blockWrite({then(resolve){entered();release=resolve;}});
 const approving=a.approveForPublication(shown,binding);
 await arrived;
 await assert.rejects(b.approveForPublication(shown,binding),{code:approvalCode('ALREADY_APPROVING')});
 const newer=b.stage(shown,change(shown.state,actor,'save-jira-preview-edits',{binding,edits:[{path:jira.prepare(shown.state).editorItems[0].path,
  summary:'Newer local summary',description:'Keep this draft',acceptanceCriteria:'Accept',definitionOfDone:'Done'}]}));
 await b.flush(newer);
 assert.equal(f.count(),0);
 assert.equal(b.get(shown).localRevision,newer.revision);
 release();
 await assert.rejects(approving,{code:approvalCode('APPROVAL_SAVED_NEWER_EDIT')});
 assert.equal(b.get(shown).localRevision,newer.revision);
 assert.equal((await f.store.read('1')).state.jiraPlanApproval.binding,binding);
 assert.equal(f.count(),1);
}));

test('legacy flush compares business content, not audit timestamps',()=>fixture(async f=>{
 const a=f.client(),shown=stageJiraPreview(f,a);
 await a.flush(shown);
 const remote=await f.store.read('1');
 f.forceState({...remote.state,updatedAt:'2099-01-01T00:00:00.000Z'});
 assert.equal((await a.flushApproved(shown)).state.jiraPlan.binding,shown.state.jiraPlan.binding);
 f.forceState({...remote.state,answers:{...remote.state.answers,scope:'New scope'}});
 await assert.rejects(a.flushApproved(shown),{code:approvalCode('FLUSH_SHARED_CONTENT_CHANGED')});
}));

test('stale display binding, stale remote revision, and stale local selection have distinct diagnostics',()=>fixture(async f=>{
 const a=f.client(),shown=stageJiraPreview(f,a),binding=shown.state.jiraPlan.binding;
 await assert.rejects(a.approveForPublication(shown,'f'.repeat(64)),{code:approvalCode('DISPLAYED_BINDING_CHANGED')});
 const original=f.store.read.bind(f.store);
 f.store.read=async id=>({...await original(id),revision:f.row.revision-1});
 await assert.rejects(a.approveForPublication(shown,binding),{code:approvalCode('SHARED_REVISION_OLDER_THAN_BASE')});
 f.store.read=original;
 const newer=f.stage(a,shown,'save-jira-preview-edits',{binding,edits:[{path:jira.prepare(shown.state).editorItems[0].path,
  summary:'Different',description:'Different',acceptanceCriteria:'Accept',definitionOfDone:'Done'}]});
 await assert.rejects(a.approveForPublication(shown,binding),{code:approvalCode('SQLITE_PREVIEW_CHANGED')});
 await assert.rejects(a.flushApproved(shown),{code:approvalCode('FLUSH_SELECTION_CHANGED')});
 assert.equal(a.get(shown).localRevision,newer.revision);
}));

test('a new edit during the legacy flush read is retained with a distinct diagnostic',()=>fixture(async f=>{
 const a=f.client(),shown=stageJiraPreview(f,a),binding=shown.state.jiraPlan.binding;
 await a.flush(shown);
 const read=f.store.read.bind(f.store);
 f.store.read=async id=>{
  const remote=await read(id);
  a.stage(shown,change(shown.state,actor,'save-jira-preview-edits',{binding,edits:[{path:jira.prepare(shown.state).editorItems[0].path,
   summary:'Newer after flush',description:'Newer',acceptanceCriteria:'Accept',definitionOfDone:'Done'}]}));
  return remote;
 };
 await assert.rejects(a.flushApproved(shown),{code:approvalCode('FLUSH_NEW_LOCAL_EDITS')});
 assert.ok(a.get(shown));
}));

test('a changed selection before the Confluence CAS never writes an approval',()=>fixture(async f=>{
 const a=f.client(),shown=stageJiraPreview(f,a),binding=shown.state.jiraPlan.binding;
 const commit=f.store.commitJiraApproval.bind(f.store);
 f.store.commitJiraApproval=(...args)=>{
  f.stage(a,shown,'save-jira-preview-edits',{binding,edits:[{path:jira.prepare(shown.state).editorItems[0].path,
   summary:'Different before CAS',description:'Different',acceptanceCriteria:'Accept',definitionOfDone:'Done'}]});
  return commit(...args);
 };
 await assert.rejects(a.approveForPublication(shown,binding),{code:approvalCode('APPROVAL_SELECTION_CHANGED')});
 assert.equal(f.count(),0);
}));

test('a draft without a matching SQLite checkpoint returns a distinct reason',()=>fixture(async f=>{
 const a=f.client(),shown=stageJiraPreview(f,a),binding=shown.state.jiraPlan.binding;
 await assert.rejects(f.client(actor,[...scope,'other-device']).approveForPublication(shown,binding),
  {code:approvalCode('NO_MATCHING_SQLITE_CHECKPOINT')});
 assert.equal(f.count(),0);
}));

test('ownership changes stop approval without exposing another owner’s draft digest',()=>fixture(async f=>{
 const a=f.client(),shown=stageJiraPreview(f,a);
 f.forceState({...f.row.state,ownerId:'another-owner'});
 await assert.rejects(a.approveForPublication(shown,shown.state.jiraPlan.binding),error=>{
  assert.equal(error.code,approvalCode('SHARED_LIFECYCLE_OR_IDENTITY'));
  assert.equal(error.publicationDiagnostics.sharedDigest,null);
  assert.deepEqual(error.publicationDiagnostics.sharedChangedFields,[]);
  return true;
 });
 assert.equal(f.count(),0);
}));

function newerPreview(f,a,shown){
 const binding=shown.state.jiraPlan.binding,edits=[{path:jira.prepare(shown.state).editorItems[0].path,
  summary:'Newer editor change',description:'Keep for review',acceptanceCriteria:'Accept',definitionOfDone:'Done'}];
 return f.stage(a,shown,'save-jira-preview-edits',{binding,edits});
}

test('existing journal or saved approval blocks an altered preview without replacing evidence',()=>fixture(async f=>{
 const a=f.client(),shown=stageJiraPreview(f,a),approved=approvalAndPreflight(shown);
 f.forceState(approved);
 const remote=await f.store.read('1');
 const newer=newerPreview(f,a,shown);
 await assert.rejects(a.approveForPublication(shown,shown.state.jiraPlan.binding,destination),
  {code:approvalCode('SAVED_APPROVAL_NEWER_LOCAL_EDIT')});
 const journal=await f.store.startPublicationJournal('1',remote.revision,{expectedActor:actor,
  verifyReservations:async({roots})=>roots.map(root=>({root,brId:'BR-021'}))});
 const saved=journal.state.publicationJournal;
 await assert.rejects(a.approveForPublication(newer,newer.state.jiraPlan.binding,destination),{code:approvalCode('JOURNAL_PLAN_MISMATCH')});
 assert.deepEqual((await f.store.read('1')).state.publicationJournal,saved);
 assert.equal(a.get(shown).localRevision,newer.revision);
}));

test('latest verified shared business changes require review',()=>fixture(async f=>{
 const a=f.client(),shown=stageJiraPreview(f,a);
 const remote={...shown.state,title:'Changed shared title',updatedAt:'2099-01-01T00:00:00.000Z'};
 f.forceState(remote);
 await assert.rejects(a.approveForPublication(shown,shown.state.jiraPlan.binding),{code:approvalCode('LATEST_SHARED_PREVIEW_CHANGED')});
 assert.equal(f.count(),0);
}));

test('both history-repair checks leave newer SQLite changes untouched',async()=>{
 for(const where of ['before','after'])await fixture(async f=>{
  const a=f.client(),shown=stageJiraPreview(f,a),{remote,binding}=damagedApprovedState(shown);
  f.forceState(remote);
  const original=f.store.repairApprovedRequirementHistory.bind(f.store);
  let newer;
  f.store.repairApprovedRequirementHistory=async(...args)=>{
   if(where==='before')newer=newerPreview(f,a,shown);
   const durable=await original(...args);
   if(where==='after')newer=newerPreview(f,a,shown);
   return durable;
  };
  await assert.rejects(a.approveForPublication(shown,binding),
   {code:approvalCode(where==='before'?'HISTORY_REPAIR_SELECTION_CHANGED':'HISTORY_REPAIR_NEWER_EDIT')});
  assert.equal(a.get(shown).localRevision,newer.revision);
  assert.equal(f.count(),where==='after'?1:0);
 });
});

test('checkpoint cleanup is conditional on the same semantic state, including cross-window edits',async t=>{
 for(const wasApproved of [false,true])await fixture(async f=>{
  const a=f.client(),shown=stageJiraPreview(f,a),binding=shown.state.jiraPlan.binding;
  f.forceState(wasApproved?approvalAndPreflight(shown):shown.state);
  const original=local.updateCheckpoint;
  let newer;
  const mocked=t.mock.method(local,'updateCheckpoint',(...args)=>{
   // Model another process committing to SQLite just before the conditional
   // cleanup sees the current row. Restore first to avoid recursive hooks.
   mocked.mock.restore();
   newer=newerPreview(f,a,shown);
   return original(...args);
  });
  await assert.rejects(a.approveForPublication(shown,binding,wasApproved?destination:null),
   {code:approvalCode(wasApproved?'SAVED_APPROVAL_CHECKPOINT_MOVED':'SHARED_MATCH_CHECKPOINT_MOVED')});
  assert.equal(a.get(shown).localRevision,newer.revision);
  assert.equal(f.count(),0);
 });
});

