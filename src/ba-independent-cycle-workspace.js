'use strict';
// Host-side independent BR workspace. No legacy register or Jira mutation.
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {CycleStore,status,progress:cycleProgress,sharedProjectId}=require('./ba-independent-cycle-store');
const discovery=require('./ba-discovery');
const importer=require('./discovery-import');
const workflow=require('./br-workflow');
const jiraPreview=require('./ba-independent-jira-preview');
const jiraPreflight=require('./ba-independent-jira-preflight');
const {verifyIdentity}=require('./ba-independent-intake');
async function openWorkspace({vscode,projectId,config,token,registry,identity,check,ai,clients,sourceVault,eligibleBAs,createImmediately=false,openUpload=false,remember=async()=>{},lastPage='',notify=async()=>{}}){
 const actor=verifyIdentity(await identity());
 const guard=async()=>{check();const live=await identity();if(verifyIdentity(live)!==actor)throw Error('Account changed while opening independent BRs.');return live;};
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
   const result=await requestJson(next,auth);pages.push(...(result.results||[]));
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
 const store=new CycleStore({...storeOptions,projectId:sharedId});
 const legacyStore=new CycleStore({...storeOptions,projectId});
 const pick=(items,placeHolder)=>vscode.window.showQuickPick(items,{placeHolder,ignoreFocusOut:true});
 const confirm=async(message,label)=>await vscode.window.showWarningMessage(message,{modal:true},label)===label;
 const view=async(content,language='markdown')=>{
  const doc=await vscode.workspace.openTextDocument({language,content});
  await vscode.window.showTextDocument(doc,{preview:true,viewColumn:vscode.ViewColumn.Beside});
 };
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
 async function workspace(row,autoUpload=false){
  await remember(row.pageId);lastPage=row.pageId;if(autoUpload&&!row.state.source)row=await upload(row);
  while(true){
   await guard();row=await store.read(row.pageId);const s=row.state,own=s.ownerId===actor,writable=own&&!s.transfer&&!s.archivedAt;
   const items=[{label:'View BR details',action:'view'},{label:'Back to BR list',action:'back'}];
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
     }
    }
    items.push({label:'Transfer ownership',action:'transfer'},{label:'Archive draft',action:'archive'});
   }else if(own&&s.archivedAt)items.unshift({label:'Restore archived draft',action:'restore'});
   else if(s.transfer?.from===actor)items.unshift({label:'Cancel transfer',action:'cancel'});
   else if(s.transfer?.to===actor)items.unshift({label:'Accept transfer',action:'accept'},{label:'Reject transfer',action:'reject'});
   const choice=await pick(items,s.title+' · '+cycleProgress(s)+'% · '+status(s)+(writable?'':' · Read-only'));
   if(!choice||choice.action==='back')return;
   try{
    switch(choice.action){
     case 'archive':
      if(await confirm('Archive this draft? Its documents and requirements are retained. Other BAs and BRs are unaffected.','Archive draft'))row=await store.save(row.pageId,row.revision,'archive',{},actor);
      break;
     case 'restore':
      if(await confirm('Restore this draft to your active BRs?','Restore draft'))row=await store.save(row.pageId,row.revision,'restore',{},actor);
      break;
     case 'view':await view(details(row));return;
     case 'view-review':await view(s.review.text);return;
     case 'upload':row=await upload(row);break;
     case 'replace-source':
      if(await confirm('Replace the source for this draft? The original attachment is preserved, but discovery, review and generated draft requirements will be reset for this BR only.','Replace source'))row=await upload(row,{replace:true});break;
     case 'map':
      if(Object.values(s.answers).some(Boolean)&&!await confirm('Remap discovery from the verified source? Existing discovery answers, review and generated draft requirements will be replaced for this BR only.','Remap'))break;
      row=await mapAndReview(row);break;
     case 'edit':{
      const question=await pick(discovery.QUESTIONS.map(([key,label])=>({label,key,description:s.answers[key]?'Answered':'Not answered'})),'Select discovery question');
      if(!question)break;
      const answer=await vscode.window.showInputBox({prompt:question.label,value:s.answers[question.key],ignoreFocusOut:true,validateInput:v=>v.length>discovery.MAX_ANSWER_LENGTH?'Answer too long':undefined});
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
     case 'jira-preflight':{
      const report=await busy('Checking live Jira permissions, fields and issue identities',async({verify,progress})=>{
       await guard();verify();
       const result=await jiraPreflight.inspect({state:s,config,token,projectId:String(remoteProject.id),expectedActor:actor,check:verify,request:requestJson,
        onProgress:(n,total)=>progress.report({message:'Checking work item '+n+'/'+total,increment:100/total})});
       await guard();verify();
       if((await store.read(row.pageId)).revision!==row.revision)throw Error('BR changed during Jira preflight. Reopen the current plan.');
       return result;
      });
      await view(jiraPreflight.markdown(report));
      await notify(report.checksPassed?'Live Jira checks found no blockers. Publication remains disabled.':'Live Jira preflight found '+report.errors.length+' blocker(s). No Jira writes performed.',!report.checksPassed);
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
   }catch(error){await notify(String(error.message||error),true);await vscode.window.showErrorMessage(String(error.message||error).slice(0,500));}
  }
 }
 if(createImmediately){
  const row=await store.create();await notify('Independent BR created: '+row.state.id);
  await workspace(row,openUpload);return;
 }
 while(true){
  const choice=await pick([{label:'New Business Requirements',action:'new'},{label:'My BRs',action:'mine'},{label:'All BRs',action:'all'},{label:'Transfers',action:'transfers'},{label:'Archived drafts',action:'archived'},{label:'Legacy local-keyed drafts',action:'legacy'},...(lastPage?[{label:'Resume last selected independent BR',action:'resume'}]:[])],'Independent Business Requirements');
  if(!choice)return;
  if(choice.action==='new'){await workspace(await store.create(),true);continue;}
  if(choice.action==='resume'){
   try{await workspace(await store.read(lastPage));}catch(error){await notify('Last selected shared BR could not be resumed. Select it from the worklist: '+String(error.message||error),true);lastPage='';}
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
     catch(error){await notify('Migration not verified: '+String(error.message||error),true);await vscode.window.showErrorMessage('Reopen the shared and legacy lists before retrying.');}
    }
   }
   continue;
  }
  const {rows,errors}=await store.list();
  if(errors.length)await notify(errors.length+' independent BR record(s) need review; valid BRs remain available.',true);
  const visible=rows.filter(r=>choice.action==='archived'?!!r.state.archivedAt:!r.state.archivedAt&&(choice.action==='mine'?r.mine:choice.action==='transfers'?r.state.transfer&&(r.state.transfer.to===actor||r.state.transfer.from===actor):true));
  const selected=await vscode.window.showQuickPick(visible.map(r=>({label:r.state.title,description:(r.mine?'Mine':'Read-only')+' · '+r.progress+'% · '+r.status,detail:r.state.id+' · '+r.state.ownerId,row:r})),{placeHolder:visible.length?'Select independent BR (search by title, status or ID)':'No matching independent BRs',ignoreFocusOut:true,matchOnDescription:true,matchOnDetail:true});
  if(selected)await workspace(selected.row);
 }
}
module.exports={openWorkspace};
