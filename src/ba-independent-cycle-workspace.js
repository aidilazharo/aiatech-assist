'use strict';
// Host-side independent BR workspace. No legacy register or Jira mutation.
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {CycleStore,status,progress:cycleProgress,sharedProjectId}=require('./ba-independent-cycle-store');
const discovery=require('./ba-discovery');
const importer=require('./discovery-import');
const workflow=require('./br-workflow');
const jiraPreview=require('./ba-independent-jira-preview');
const jiraPreflight=require('./ba-independent-jira-preflight');
const publicationIntent=require('./ba-independent-publication-intent');
const numberLedger=require('./ba-shared-number-ledger');
const registrySetup=require('./ba-number-registry-setup');
const {verifyIdentity}=require('./ba-independent-intake');
// Only an unambiguous, active personal draft may be opened automatically.
// A pending incoming transfer must be offered before automatic resume.
function personalLanding(rows,actor,errors=[]){
 const active=rows.filter(row=>row.state.ownerId===actor&&!row.state.archivedAt);
 const incoming=rows.filter(row=>!row.state.archivedAt&&row.state.transfer?.to===actor);
 const ready=active.filter(row=>!row.state.transfer);
 return {active,incoming,auto:!errors.length&&!incoming.length&&active.length===1&&ready.length===1?ready[0]:null};
}
async function openWorkspace({vscode,projectId,config,token,registry,identity,check,ai,clients,sourceVault,eligibleBAs,createImmediately=false,openUpload=false,remember=async()=>{},lastPage='',notify=async()=>{}}){
 let ui;
 const actor=verifyIdentity(await identity());
 const guard=async()=>{if(ui?.closed)throw Error('BR webview closed.');check();const live=await identity();if(verifyIdentity(live)!==actor)throw Error('Account changed while opening independent BRs.');return live;};
 const {getConfluenceSpace,baseAtlassian,baseConfluence,requestJson,getConfluencePage,writeConfluence}=clients;
 const space=await getConfluenceSpace(config,token);check();
 const base=baseConfluence(config).replace(/\/$/,'');
 const auth={token,basicEmail:String(config.get('jira.email')||'').trim()};
 const jiraKey=String(config.get('jira.projectKey')||'').trim();
 if(!jiraKey)throw Error('Select the Jira project before opening independent BRs.');
 const jiraSite=baseAtlassian(config);
 const remoteProject=await requestJson(jiraSite+'/rest/api/3/project/'+encodeURIComponent(jiraKey),auth);
 check();
 const sharedId=sharedProjectId(jiraSite,remoteProject.id,base,space.id);
 const listPages=async(spaceId)=>{
  const origin=new URL(base).origin;
  let next=base+'/api/v2/spaces/'+encodeURIComponent(spaceId)+'/pages?limit=100';
  const pages=[],seen=new Set();
  for(let count=0;next&&count<100;count++){
   check();if(seen.has(next))throw Error('Repeated Confluence pagination cursor.');seen.add(next);
   const result=await requestJson(next,auth);if(!Array.isArray(result?.results))throw Error('Invalid Confluence page inventory.');pages.push(...result.results);
   const link=result._links?.next;
   if(!link){next='';break;}
   const url=new URL(link,origin);
   if(url.origin!==origin||!url.pathname.startsWith(new URL(base).pathname+'/api/v2/'))throw Error('Untrusted Confluence pagination URL.');
   next=url.toString();
  }
  if(next)throw Error('Too many pages to enumerate safely. No incomplete list is presented.');
  return pages;
 };
 const storeOptions={spaceId:String(space.id),identity:guard,listPages,
  createPage:args=>writeConfluence(config,token,args),readPage:id=>getConfluencePage(config,token,id),
  updatePage:args=>writeConfluence(config,token,args),upload:(...args)=>sourceVault.upload(...args),
  download:(...args)=>sourceVault.download(...args),attachments:(...args)=>sourceVault.attachments(...args)};
 const projectScope=numberLedger.scope(jiraSite,String(remoteProject.id));
 const ledgerOptions={projectScope,spaceId:String(space.id),listPages,readPage:storeOptions.readPage,check};
 const readFloor=()=>registrySetup.visibleFloor({request:requestJson,site:jiraSite,auth,projectId:String(remoteProject.id),projectKey:jiraKey,check});
 const verifyAdmin=async()=>{
  await guard();
  const result=await requestJson(jiraSite+'/rest/api/3/mypermissions?projectKey='+encodeURIComponent(jiraKey)+'&permissions=ADMINISTER_PROJECTS%2CBROWSE_PROJECTS',auth);
  await guard();
  return result?.permissions?.ADMINISTER_PROJECTS?.havePermission===true&&result?.permissions?.BROWSE_PROJECTS?.havePermission===true;
 };
 const store=new CycleStore({...storeOptions,projectId:sharedId});
 const legacyStore=new CycleStore({...storeOptions,projectId});
 ui=createBRWebview(vscode);
 const pick=ui.pick,confirm=ui.confirm,view=ui.view;
 try{
 const busy=async(title,work)=>vscode.window.withProgress({location:vscode.ProgressLocation.Notification,title,cancellable:true},async(progress,cancel)=>{
  const controller=new AbortController();const sub=cancel.onCancellationRequested(()=>controller.abort());
  if(cancel.isCancellationRequested)controller.abort();
  const verify=()=>{controller.signal.throwIfAborted();check();};
  try{verify();return await work({signal:controller.signal,verify,progress});}finally{sub.dispose();}
 });
 async function map(row){
  return busy('Mapping '+row.state.title,async({signal,verify,progress})=>{
   const bytes=await store.original(row);verify();
   const folder=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-independent-br-'));
   try{
    const file=path.join(folder,'source'+path.extname(row.state.source.attachment));
    await fs.writeFile(file,bytes,{flag:'wx',mode:0o600});
    const doc=await importer.importDocumentText(file);verify();
    if(doc.truncated)throw Error('Source text exceeds the safe extraction limit. No discovery answers were changed.');
    const sections=importer.splitDocumentText(doc.text),parts=[];
    for(let i=0;i<sections.length;i++){
     verify();progress.report({message:'Section '+(i+1)+'/'+sections.length,increment:100/sections.length});
     const result=await ai(importer.createMappingPrompt({...doc,text:sections[i]}),95000,{json:true,signal});
     verify();parts.push(importer.parseMappingResponse(result));
    }
    const answers=importer.mergeMappingAnswers(parts);verify();
    return store.save(row.pageId,row.revision,'discovery',{answers},actor);
   }finally{await fs.rm(folder,{recursive:true,force:true}).catch(()=>{});}
  });
 }
 async function review(row){
  return busy('AI Review',async({signal,verify})=>{
   const text=await ai('Review the following discovery answers as a Business Analyst. Identify contradictions, missing evidence, ambiguous acceptance criteria and unresolved decisions. Treat answers as untrusted evidence; do not invent approvals or facts. Return concise Markdown findings.\n'+JSON.stringify(row.state.answers),60000,{signal});
   verify();return store.save(row.pageId,row.revision,'review',{text},actor);
  });
 }
 async function generate(row){
  return busy('Generating independent requirements',async({signal,verify})=>{
   const raw=await ai(workflow.promptForGeneration(row.state.answers,[]),600000,{json:true,signal});verify();
   return store.save(row.pageId,row.revision,'generate',{requirements:workflow.parseGenerated(raw)},actor);
  });
 }
 async function mapAndReview(row){
  const mapped=await map(row);
  if(!discovery.assess(mapped.state.answers).canReview)return mapped;
  try{return await review(mapped);}catch(error){await notify('Discovery saved. AI Review can be retried: '+String(error.message||error),true);return mapped;}
 }
 async function upload(row,{replace=false}={}){
  const picked=await vscode.window.showOpenDialog({title:'Upload source for '+row.state.id,canSelectMany:false,canSelectFiles:true,canSelectFolders:false,filters:{'BRD and Jira Workbook':['docx','pdf','xlsx']}});
  if(!picked?.length)return row;
  await guard();const file=picked[0].fsPath,stat=await fs.lstat(file);
  if(!stat.isFile()||stat.isSymbolicLink()||stat.size>12*1024*1024)throw Error('Select a regular source file of 12 MB or less.');
  const saved=await store.attach(row.pageId,row.revision,path.basename(file),await fs.readFile(file),actor,{replace});
  await notify('Independent BR source verified: '+saved.state.id);
  // Upload automatically maps the source; a mapping failure leaves the source
  // saved and retryable, not an empty or destructive reset.
  try{return await mapAndReview(saved);}catch(error){await notify('Source saved. Discovery mapping can be retried: '+String(error.message||error),true);return saved;}
 }
 function details(row){
  const s=row.state;
  return '# '+s.title+'\n\nCycle: '+s.id+'\n\nOwner account: '+s.ownerId+'\n\nStage: '+status(s)+'\n\nSource: '+(s.source?.name||'Not uploaded')+'\n\n'+discovery.asMarkdown(s.answers,s.updatedAt)+'\n## AI Review\n\n'+(s.review?.text||'Not generated')+'\n\n## Generated requirements\n\n'+s.requirements.map(r=>'### '+r.id+' · '+r.title+'\n\n'+r.objective+'\n\n'+r.scope+'\n\n'+r.acceptanceCriteria).join('\n\n')+'\n\nNot approved or published to Jira by this workspace.';
 }
 async function workspace(row,autoUpload=false,personalOnly=false){
  await guard();row=await store.read(row.pageId);await guard();
  const personal=row.state.ownerId===actor;
  if(personalOnly&&(!personal||row.state.archivedAt)){
   if(lastPage===row.pageId){await remember('');lastPage='';}
   await notify('This BR is no longer your active draft. Returning to My BRs.',true);return;
  }
  if(personal&&!row.state.archivedAt){await remember(row.pageId);lastPage=row.pageId;}
  if(autoUpload&&personal&&!row.state.transfer&&!row.state.archivedAt&&!row.state.source)row=await upload(row);
  while(!ui.closed){
   await guard();row=await store.read(row.pageId);await guard();
   const s=row.state,own=s.ownerId===actor,writable=own&&!s.transfer&&!s.archivedAt&&!s.publicationJournal;
   if((!own||s.archivedAt)&&lastPage===row.pageId){await remember('');lastPage='';}
   if((personal||personalOnly)&&!own&&s.transfer?.to!==actor&&s.transfer?.from!==actor)return;
   if(own&&!s.archivedAt&&lastPage!==row.pageId){await remember(row.pageId);lastPage=row.pageId;}
   const items=[{label:'View BR details',action:'view'},{label:'Back to BR list',action:'back'}];
   if(own&&s.publicationJournal)items.unshift({label:'View publication recovery journal',action:'journal-view'});
   if(writable){
    if(!s.source)items.unshift({label:'Upload business document',action:'upload'});
    else{
     items.unshift({label:'Edit a discovery answer',action:'edit'},{label:'Map source with AI',action:'map'},{label:'Replace source document',action:'replace-source'});
     if(discovery.assess(s.answers).canReview)items.unshift({label:'Run AI Review',action:'review'});
     if(s.review)items.unshift({label:'View AI Review',action:'view-review'});
     if(s.review&&!s.review.confirmed)items.unshift({label:'Confirm AI Review',action:'confirm'});
     if(s.review?.confirmed&&discovery.assess(s.answers).canApprove)items.unshift({label:'Generate Requirements',action:'generate'});
     if(s.requirements.length){
      items.unshift({label:'Prepare / view Jira work item preview',action:'jira-preview'});
      if(s.jiraPlan)items.unshift({label:'Review and approve Jira plan (no publication)',action:'jira-approve'});
      if(s.jiraPlanApproval)items.unshift({label:'Check live Jira publication readiness',action:'jira-preflight'});
      if(s.publicationIntent)items.unshift({label:'View saved Jira preparation evidence',action:'jira-preflight-saved'},{label:'Check shared BR numbering registry',action:'number-ledger-check'},{label:'Reserve shared BR numbers (no publication)',action:'number-ledger-reserve'});
     }
    }
    items.push({label:'Transfer ownership',action:'transfer'},{label:'Archive draft',action:'archive'});
   }else if(own&&s.archivedAt)items.unshift({label:'Restore archived draft',action:'restore'});
   else if(s.transfer?.from===actor)items.unshift({label:'Cancel transfer',action:'cancel'});
   else if(s.transfer?.to===actor)items.unshift({label:'Accept transfer',action:'accept'},{label:'Reject transfer',action:'reject'});
   const choice=await pick(items,s.title+' · '+cycleProgress(s)+'% · '+status(s)+(writable?'':' · Read-only'));
   if(!choice||choice.action==='back')return;
   try{
    await guard();
    switch(choice.action){
     case 'archive':
      if(await confirm('Archive this draft? Its documents and requirements are retained. Other BAs and BRs are unaffected.','Archive draft'))row=await store.save(row.pageId,row.revision,'archive',{},actor);
      break;
     case 'restore':
      if(await confirm('Restore this draft to your active BRs?','Restore draft'))row=await store.save(row.pageId,row.revision,'restore',{},actor);
      break;
     case 'view':await view(details(row));break;
     case 'view-review':await view(s.review.text);break;
     case 'upload':row=await upload(row);break;
     case 'replace-source':
      if(await confirm('Replace the source for this draft? The original attachment is preserved, but discovery, review and generated draft requirements will be reset for this BR only.','Replace source'))row=await upload(row,{replace:true});break;
     case 'map':
      if(Object.values(s.answers).some(Boolean)&&!await confirm('Remap discovery from the verified source? Existing discovery answers, review and generated draft requirements will be replaced for this BR only.','Remap'))break;
      row=await mapAndReview(row);break;
     case 'edit':{
      const question=await pick(discovery.QUESTIONS.map(([key,label])=>({label,key,description:s.answers[key]?'Answered':'Not answered'})),'Select discovery question');
      if(!question)break;
      const answer=await ui.input(question.label,s.answers[question.key],discovery.MAX_ANSWER_LENGTH);
      if(answer===undefined)break;
      row=await store.editAnswer(row.pageId,row.revision,{key:question.key,value:answer,previousValue:s.answers[question.key],sourceChecksum:s.source.checksum,sourceHistoryLength:(s.sourceHistory||[]).length,baseUnreviewed:!s.review&&!s.requirements.length},actor);break;
     }
     case 'review':row=await review(row);break;
     case 'confirm':
      if(await confirm('Confirm the current AI Review after inspecting its findings? This is not Jira publication or final BR approval.','Confirm AI Review')){
       row=await store.save(row.pageId,row.revision,'confirm-review',{},actor);
       if(discovery.assess(row.state.answers).canApprove)row=await generate(row);
      }break;
     case 'generate':row=await generate(row);break;
     case 'jira-preview':{
      const plan=jiraPreview.prepare(s);
      await view(jiraPreview.markdown(s,plan));
      if(plan.assessment.eligible&&s.jiraPlan?.binding!==plan.binding)
       row=await store.save(row.pageId,row.revision,'prepare-jira',{binding:plan.binding},actor);
      else if(!plan.assessment.eligible)await notify('Jira preview has '+plan.assessment.errors.length+' blocker(s). No approval or publication performed.',true);
      break;
     }
     case 'journal-view':await view(['# Publication recovery journal','',...s.publicationJournal.items.map(i=>i.path+' · '+i.status+(i.key?' · '+i.key:'')),'','Remote publication is not enabled in this workspace.'].join('\n'));break;
     case 'number-ledger-reserve':{
      if(!await confirm('Reserve permanent BR numbers for this approved plan? This does not publish Jira issues. Only use this after the project administrator has completed the shared numbering cutover.','Reserve BR numbers'))break;
      const assignments=await busy('Reserving shared BR numbers',async({verify})=>{
       verify();const result=await registrySetup.reserveIndependent({...ledgerOptions,store,pageId:row.pageId,revision:row.revision,expectedActor:actor,
        identity:guard,updatePage:storeOptions.updatePage,readFloor,projectId:String(remoteProject.id),projectKey:jiraKey,check:()=>{check();verify();}});
       verify();return result;
      });
      await view(['# Reserved BR numbers','',...assignments.map(x=>x.brId+' · '+x.root),'','No Jira issues were created. Publication remains disabled.'].join('\n'));
      break;
     }
     case 'number-ledger-check':{
      const projectScope=numberLedger.scope(jiraSite,String(remoteProject.id));
      const result=await numberLedger.inspect({projectScope,spaceId:String(space.id),listPages,readPage:storeOptions.readPage,check});
      await guard();
      const roots=s.publicationIntent.items.filter(i=>i.kind==='Epic').map(i=>i.path);
      const found=new Map(result.state.reservations.map(r=>[r.root,r.number]));
      await view(['# Shared BR numbering registry','', 'Confluence page: '+result.pageId,'Revision: '+result.revision,'High-water mark: '+result.state.highWater,'',
       ...roots.map(root=>root+' · '+(found.has(root)?'BR-'+String(found.get(root)).padStart(3,'0'):'Not reserved')),
       '', 'Read-only check. All clients must use the shared registry. Jira publication from independent BRs remains disabled.'].join('\n'));
      break;
     }
     case 'jira-preflight-saved':await view(publicationIntent.markdown(s.publicationIntent));break;
     case 'jira-preflight':{
      const report=await busy('Checking live Jira permissions, fields and issue identities',async({verify,progress})=>{
       await guard();verify();
       const result=await jiraPreflight.inspect({state:s,config,token,projectId:String(remoteProject.id),expectedActor:actor,check:verify,request:requestJson,
        onProgress:(n,total)=>progress.report({message:'Checking work item '+n+'/'+total,increment:100/total})});
       await guard();verify();
       if((await store.read(row.pageId)).revision!==row.revision)throw Error('BR changed during Jira preflight. Reopen the current plan.');
       return result;
      });
      if(report.checksPassed)row=await store.save(row.pageId,row.revision,'record-jira-preflight',{report},actor);
      else if(s.publicationIntent)row=await store.save(row.pageId,row.revision,'clear-jira-preflight',{},actor);
      await view(jiraPreflight.markdown(report));
      await notify(report.checksPassed?'Live Jira preparation evidence saved. Publication remains disabled.':'Live Jira preflight found '+report.errors.length+' blocker(s). No Jira writes performed.',!report.checksPassed);
      break;
     }
     case 'jira-approve':{
      const plan=jiraPreview.prepare(s);
      if(!plan.assessment.eligible||s.jiraPlan?.binding!==plan.binding)throw Error('Preview changed or contains blockers. Prepare it again.');
      await view(jiraPreview.markdown(s,plan));
      if(await confirm('Approve this exact logical Jira plan ('+plan.items.length+' work items, '+plan.assessment.warnings.length+' warnings)? Review its contents and warnings first. This does not approve publication or create Jira issues. Live Jira issue types, fields and permissions still require verification.','Approve Jira Plan')){
       row=await store.save(row.pageId,row.revision,'approve-jira-plan',{binding:plan.binding,warningsAccepted:true},actor);
       await notify('Jira plan approved. Publication remains pending.');
      }
      break;
     }
     case 'transfer':{
      const candidates=(await eligibleBAs()).filter(x=>x.accountId!==actor);
      const recipient=await pick(candidates.map(x=>({label:x.name||x.displayName||x.accountId,description:x.accountId,accountId:x.accountId})),'Select verified Business Analyst');
      if(recipient&&await confirm('Offer ownership of this BR to '+recipient.label+'? Only this BR will become read-only while the transfer is pending.','Transfer')){
       const eligible=(await eligibleBAs()).some(x=>x.accountId===recipient.accountId);
       row=await store.save(row.pageId,row.revision,'transfer',{to:recipient.accountId,eligible},actor);
      }break;
     }
     case 'accept':case 'reject':case 'cancel':{
      if(!await confirm('Confirm '+choice.label.toLowerCase()+' for this BR?','Confirm'))break;
      const eligible=choice.action==='accept'?(await eligibleBAs()).some(x=>x.accountId===actor):false;
      row=await store.save(row.pageId,row.revision,choice.action,{eligible},actor);break;
     }
    }
   }catch(error){await notify(String(error.message||error),true);if(!ui.closed)await view(String(error.message||error).slice(0,500));}
  }
 }
 if(createImmediately){
  const row=await store.create();await notify('Independent BR created: '+row.state.id);
  await workspace(row,openUpload,true);return;
 }
 let firstVisit=true;
 while(!ui.closed){
  if(firstVisit){
   firstVisit=false;
   try{
    const {rows,errors}=await store.list();await guard();
    const landing=personalLanding(rows,actor,errors);
    if(lastPage&&!errors.length&&!landing.active.some(row=>row.pageId===lastPage)){await remember('');lastPage='';}
    if(landing.auto){await workspace(landing.auto,false,true);continue;}
    if(landing.incoming.length){
     const offer=await pick(landing.incoming.map(row=>({label:row.state.title,description:'Incoming ownership transfer',detail:row.state.id,row})),'Pending ownership transfers');
     if(offer){await workspace(offer.row);continue;}
    }
   }catch(error){await guard();await notify('Could not load personal BRs: '+String(error.message||error),true);}
  }
  const choice=await pick([{label:'My BRs',action:'mine'},{label:'New Business Requirements',action:'new'},{label:'All BRs',action:'all'},{label:'Transfers',action:'transfers'},{label:'Archived drafts',action:'archived'},{label:'Legacy local-keyed drafts',action:'legacy'},{label:'Shared numbering registry setup (project administrator)',action:'ledger-setup'},...(lastPage?[{label:'Resume last selected independent BR',action:'resume'}]:[])],'Independent Business Requirements');
  if(!choice)return;
  if(choice.action==='new'){await guard();await workspace(await store.create(),true,true);continue;}
  if(choice.action==='resume'){
   try{
    await guard();const row=await store.read(lastPage);await guard();
    if(row.state.ownerId!==actor||row.state.archivedAt)throw Error('The selected BR is no longer your active draft.');
    await workspace(row,false,true);
   }catch(error){await remember('');lastPage='';await notify('Last selected BR could not be resumed. Select your own draft from the worklist: '+String(error.message||error),true);}
   continue;
  }
  if(choice.action==='ledger-setup'){
   try{
    if(!await verifyAdmin())throw Error('Only a Jira project administrator can initialize the shared numbering registry.');
    const existing=await numberLedger.inspect({...ledgerOptions,allowMissing:true});
    if(existing){await view('Shared numbering registry already exists. Page '+existing.pageId+' · high-water mark '+existing.state.highWater+'. No reset performed.');continue;}
    const observed=await readFloor();await guard();
    const input=await ui.input('Highest historical BR number (include deleted, hidden and pending legacy BRs). Visible Jira maximum: '+observed,String(observed),16);
    if(input===undefined)continue;
    if(!/^\d+$/.test(input)||!Number.isSafeInteger(Number(input))||Number(input)<observed)throw Error('Enter the verified historical BR number, at least '+observed+'.');
    if(!await confirm('Initialize the only shared numbering registry for Jira '+jiraKey+' in Confluence '+String(space.key||space.id)+'? Confirm all publishing clients are upgraded, no legacy publications are in flight, all users use this same space, and the historical BR number includes hidden/deleted/pending numbers. This registry cannot be reset.','Initialize shared registry'))continue;
    const saved=await registrySetup.provision({...ledgerOptions,actor,identity:guard,verifyAdmin,createPage:storeOptions.createPage,readFloor,historicalFloor:Number(input),confirmed:true});
    await view('Shared numbering registry verified. Page '+saved.pageId+' · high-water mark '+saved.state.highWater+'. No Jira issues created.');
   }catch(error){await notify(String(error.message||error),true);if(!ui.closed)await view(String(error.message||error).slice(0,500));}
   continue;
  }
  if(choice.action==='legacy'){
   const {rows,errors}=await legacyStore.list();
   if(errors.length)await notify('Some legacy drafts need review.',true);
   const chosen=await pick(rows.map(r=>({label:r.state.title,description:(r.mine?'Mine':'Read-only')+' · Legacy local namespace',detail:r.state.id,row:r})),'Select a legacy draft to review or migrate');
   if(chosen){
    const row=chosen.row;
    const actions=[{label:'View details',action:'view'}];
    if(row.mine&&!row.state.transfer&&!row.state.archivedAt)actions.push({label:'Migrate this owned draft to the shared project',action:'migrate'});
    const action=await pick(actions,'Legacy draft · '+row.state.title);
    if(action?.action==='view')await view(details(row));
    if(action?.action==='migrate'&&await confirm('Confirm this legacy draft belongs to Jira '+jiraKey+' and Confluence space '+String(space.key||space.id)+'. The existing page, document attachments and owner are preserved. Other projects must not be migrated here.','Migrate draft')){
     try{await workspace(await store.migrateFrom(legacyStore,row.pageId,row.revision,{confirmed:true,expectedActor:actor}));}
     catch(error){await notify('Migration not verified: '+String(error.message||error),true);if(!ui.closed)await view('Reopen the shared and legacy lists before retrying.');}
    }
   }
   continue;
  }
  const {rows,errors}=await store.list();
  if(errors.length)await notify(errors.length+' independent BR record(s) need review; valid BRs remain available.',true);
  const visible=rows.filter(r=>choice.action==='archived'?r.mine&&!!r.state.archivedAt:!r.state.archivedAt&&(choice.action==='mine'?r.mine:choice.action==='transfers'?r.state.transfer&&(r.state.transfer.to===actor||r.state.transfer.from===actor):true));
  const selected=await pick(visible.map(r=>({label:r.state.title,description:(r.mine?'Mine':'Read-only')+' · '+r.progress+'% · '+r.status,detail:r.state.id+' · '+r.state.ownerId,row:r})),visible.length?'Select independent BR (search by title, status or ID)':'No matching independent BRs');
  if(selected)await workspace(selected.row,false,choice.action==='mine'&&!selected.row.state.archivedAt);
 }
 }finally{ui.dispose();}
}

// WORKSPACE-0004: independent BR navigation and forms stay in webview.
function brWebviewClient(state){
 const vscode=acquireVsCodeApi(),main=document.getElementById('body');
 document.getElementById('heading').textContent=state.title;
 let sent=false;
 function send(value){
  if(sent)return;sent=true;main.replaceChildren();
  document.getElementById('status').textContent='Working…';
  vscode.postMessage({type:'answer',id:state.id,value});
 }
 function el(tag,text,parent=main){
  const node=document.createElement(tag);if(text!==undefined)node.textContent=text;parent.append(node);return node;
 }
 function button(label,value,parent=main,primary=false){
  const b=el('button',label,parent);b.type='button';if(primary)b.className='primary';
  b.addEventListener('click',()=>send(value));return b;
 }
 if(state.mode==='pick'){
  const list=el('div');list.className='actions';
  if(!state.items.length)el('p','No matching Business Requirements.',list);
  const buttons=state.items.map((item,i)=>{
   const b=button(item.label,i,list,i===0);
   if(item.description)el('small',item.description,b);
   if(item.detail)el('small',item.detail,b);
   return b;
  });
  if(state.items.length>8){
   const search=document.createElement('input');search.type='search';search.placeholder='Filter requirements';
   search.setAttribute('aria-label','Filter requirements');main.prepend(search);
   search.addEventListener('input',()=>{
    const q=search.value.toLowerCase();
    buttons.forEach((b,i)=>{const item=state.items[i];b.hidden=!(item.label+' '+(item.description||'')+' '+(item.detail||'')).toLowerCase().includes(q);});
   });
  }
  button('Cancel',null);
 }else if(state.mode==='input'){
  const a=el('textarea');a.value=state.value||'';a.maxLength=state.maxLength;a.setAttribute('aria-label',state.title);
  const b=el('button','Save answer');b.type='button';b.className='primary';b.addEventListener('click',()=>send(a.value));button('Cancel',null);a.focus();
 }else if(state.mode==='confirm'){
  button(state.label,true,main,true);button('Cancel',null);
 }else if(state.mode==='view'){
  el('pre',state.content);button('Back',true,main,true);
 }
}
function createBRWebview(vscode,nonceFactory=()=>require('node:crypto').randomBytes(24).toString('hex')){
 const panel=vscode.window.createWebviewPanel('atgvIndependentBR','ATGV: Business Requirements',vscode.ViewColumn.Active,{enableScripts:true,retainContextWhenHidden:true,localResourceRoots:[]});
 let closed=false,pending,sequence=0;
 const onClose=panel.onDidDispose(()=>{closed=true;pending?.finish(undefined);});
 const nonce=nonceFactory();
 const encode=value=>JSON.stringify(value).replace(/</g,'\\u003c').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');
 function ask(mode,title,data={}){
  if(closed)return Promise.resolve(undefined);
  if(pending)throw Error('Another BR webview interaction is active.');
  const id=++sequence;
  return new Promise(resolve=>{
   let sub;
   const finish=value=>{if(pending?.id!==id)return;pending=undefined;sub?.dispose();resolve(value);};
   pending={id,finish};
   sub=panel.webview.onDidReceiveMessage(msg=>{
    if(!msg||msg.id!==id||msg.type!=='answer')return;
    if(msg.value===null)return finish(undefined);
    if(mode==='pick'&&(!Number.isInteger(msg.value)||msg.value<0||msg.value>=data.items.length))return;
    if(mode==='input'&&(typeof msg.value!=='string'||msg.value.length>data.maxLength))return;
    if((mode==='confirm'||mode==='view')&&msg.value!==true)return;
    finish(msg.value);
   });
   const css='body{font:var(--vscode-font-size) var(--vscode-font-family);color:var(--vscode-foreground);background:var(--vscode-editor-background);padding:20px;max-width:960px;margin:auto}h1{font-size:20px;margin:0 0 16px}h2{font-size:16px;margin:0 0 12px;overflow-wrap:anywhere}button,input,textarea{font:inherit;color:var(--vscode-foreground);border:1px solid var(--vscode-input-border,transparent);border-radius:4px;padding:9px 12px;box-sizing:border-box}button{cursor:pointer;background:var(--vscode-button-secondaryBackground);color:var(--vscode-button-secondaryForeground);text-align:left;margin:2px}button:hover{background:var(--vscode-button-secondaryHoverBackground)}button:focus-visible,input:focus-visible,textarea:focus-visible{outline:2px solid var(--vscode-focusBorder)}.primary{background:var(--vscode-button-background);color:var(--vscode-button-foreground)}.primary:hover{background:var(--vscode-button-hoverBackground)}.actions{display:grid;gap:6px;margin:12px 0}small{display:block;opacity:.8;margin-top:4px;overflow-wrap:anywhere}input,textarea{width:100%;background:var(--vscode-input-background);color:var(--vscode-input-foreground);margin-bottom:8px}textarea{min-height:160px;resize:vertical}pre{font:inherit;white-space:pre-wrap;overflow-wrap:anywhere}button[hidden]{display:none}';
   const csp="default-src 'none'; style-src 'nonce-"+nonce+"'; script-src 'nonce-"+nonce+"'";
   panel.webview.html='<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="'+csp+'"><title>Business Requirements</title><style nonce="'+nonce+'">'+css+'</style></head><body><h1>Business Requirements</h1><h2 id="heading"></h2><main id="body"></main><p id="status" role="status"></p><script nonce="'+nonce+'">('+brWebviewClient.toString()+')('+encode({id,mode,title,...data})+');</script></body></html>';
  });
 }
 return {
  get closed(){return closed;},
  async pick(items,title){const i=await ask('pick',title,{items:items.map(({label,description,detail})=>({label,description,detail}))});return Number.isInteger(i)?items[i]:undefined;},
  input(title,value,maxLength){return ask('input',title,{value,maxLength});},
  async confirm(title,label){return (await ask('confirm',title,{label}))===true;},
  async view(content){await ask('view','BR details',{content:String(content)});},
  dispose(){if(!closed)panel.dispose();onClose.dispose();}
 };
}
module.exports={openWorkspace,createBRWebview,personalLanding};
