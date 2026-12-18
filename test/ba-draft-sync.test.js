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
  let count=0,ready=true,failAfterWrite=false,failBeforeWrite=false,block=null,staleRead=null;
  const store=new CycleStore({projectId,spaceId:'2',identity:async()=>({scope:'jira-confluence',me:actor}),
   readPage:async()=>{if(!ready)throw Error('provider down');return structuredClone(staleRead||page);},
   updatePage:async({version,bodyHtml})=>{
    if(block)await block;
    if(failBeforeWrite){failBeforeWrite=false;throw Error('write unavailable');}
    assert.equal(version,page.version.number);
    count++;page.version.number++;page.body.storage.value=bodyHtml;
    if(failAfterWrite){failAfterWrite=false;throw Error('response lost');}
   }});
  const client=(who=actor,key=scope)=>sync.create({root,actor:who,scope:()=>key,store,verify:async()=>{}});
  const stage=(client,row,action,payload)=>client.stage(row,change(row.state,actor,action,payload));
  await fn({store,client,stage,row:await store.read('1'),root,count:()=>count,offline:()=>{ready=false;},online:()=>{ready=true;},loseResponse:()=>{failAfterWrite=true;},rejectWrite:()=>{failBeforeWrite=true;},blockWrite:p=>{block=p;},
  bumpRevision:()=>{page.version.number++;},
  changePageStorage:value=>{page.body.storage.value+=value;page.version.number++;},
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
test('a human edit outside the Confluence record marker cannot be overwritten as metadata',()=>fixture(async f=>{
 const a=f.client();
 const saved=f.stage(a,f.row,'grill-save',{sourceChecksum:checksum,answers:['Keep locally']});
 f.changePageStorage('<p>Confluence-only reviewer note</p>');
 const remote=await f.store.read('1');
 assert.equal(a.view(remote).syncConflict,true);
 await assert.rejects(a.flushApproved(saved),{code:'ATGV_BR_SYNC_CONFLICT'});
 assert.equal(f.count(),0);
 assert.equal(a.get(saved).state.grill.answers[0],'Keep locally');
}));
test('a concurrent Confluence edit is never overwritten and both drafts are retained',()=>fixture(async f=>{
 const a=f.client();
 const localRow=f.stage(a,f.row,'grill-save',{sourceChecksum:checksum,answers:['Private answer']});
 const remote=await f.store.save('1',f.row.revision,'grill-save',{sourceChecksum:checksum,answers:['Remote answer']});
 await assert.rejects(a.flush(localRow),{code:'ATGV_BR_SYNC_CONFLICT'});
 assert.equal(f.count(),1);
 assert.equal((await f.store.read('1')).state.grill.answers[0],'Remote answer');
 assert.equal(a.view(remote).state.grill.answers[0],'Private answer');
 assert.equal(a.view(remote).syncConflict,true);
 const comparison=await a.compare(localRow);
 assert.match(comparison,/Grill questions and answers/);
 assert.match(comparison,/Private answer/);
 assert.match(comparison,/Remote answer/);
 assert.equal(f.count(),1);
 assert.throws(()=>f.stage(a,f.row,'grill-save',{sourceChecksum:checksum,answers:['Stale window']}),/Local draft changed/);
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
 await assert.rejects(client.flushApproved(latest),{code:'ATGV_BR_SYNC_CONFLICT'});
 assert.equal(f.count(),1);
 assert.equal(client.view(await f.store.read('1')).state.grill.answers[0],'Unreviewed');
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

test('owner can choose the reviewed local draft, retaining Confluence evidence before approving Jira',()=>fixture(async f=>{
 const a=f.client();
 const saved=f.stage(a,f.row,'grill-save',{sourceChecksum:checksum,answers:['Local chosen content']});
 await f.store.save('1',f.row.revision,'grill-save',{sourceChecksum:checksum,answers:['Shared competing content']});
 const compared=await a.inspectConflict(saved);
 assert.equal(compared.useLocal,true);
 assert.match(compared.content,/Shared competing content/);
 const recovered=await a.resolveConflict(saved,compared,'local');
 assert.equal(f.count(),1);
 assert.equal(a.get(saved).previousConflict.state.grill.answers[0],'Shared competing content');
 assert.notEqual(recovered.revision,saved.revision);
 await assert.rejects(a.flushApproved(saved),/review the latest/i);
 const verified=await a.flushApproved(recovered);
 assert.equal(f.count(),2);
 assert.equal(verified.state.grill.answers[0],'Local chosen content');
 assert.ok(!verified.state.jiraPlanApproval&&!verified.state.publicationJournal);
}));
test('choosing Confluence retains a local recovery copy and makes no remote write',()=>fixture(async f=>{
 const a=f.client();
 const saved=f.stage(a,f.row,'grill-save',{sourceChecksum:checksum,answers:['Local draft']});
 await f.store.save('1',f.row.revision,'grill-save',{sourceChecksum:checksum,answers:['Shared draft']});
 const compared=await a.inspectConflict(saved);
 const current=await a.resolveConflict(saved,compared,'shared');
 assert.equal(f.count(),1);
 assert.equal(current.state.grill.answers[0],'Shared draft');
 assert.equal(a.get(saved),null);
 const entry=local.get(f.root,[...scope,f.row.pageId],'draft-confluence-outbox-v1');
 assert.equal(entry.previousConflict.state.grill.answers[0],'Local draft');
 assert.equal(entry.clean,true);
}));
test('resolution refuses to replace outside edits or a draft changed since comparison',()=>fixture(async f=>{
 const a=f.client();
 const saved=f.stage(a,f.row,'grill-save',{sourceChecksum:checksum,answers:['Local draft']});
 f.changePageStorage('<p>Human review note</p>');
 const compared=await a.inspectConflict(saved);
 assert.equal(compared.useLocal,false);
 await assert.rejects(a.resolveConflict(saved,compared,'local'),/cannot safely replace/);
 const newer=f.stage(a,saved,'grill-save',{sourceChecksum:checksum,answers:['More local changes']});
 await assert.rejects(a.resolveConflict(newer,compared,'shared'),/local draft changed/);
 const current=await a.inspectConflict(newer);
 f.bumpRevision();
 await assert.rejects(a.resolveConflict(newer,current,'shared'),/Confluence changed after/);
 assert.equal(f.count(),0);
 assert.equal(a.get(newer).state.grill.answers[0],'More local changes');
}));
