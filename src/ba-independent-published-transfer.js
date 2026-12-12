'use strict';
// Accept a whole published document without rewriting its original publication
// evidence. Only Epic Reporters are current BA ownership; child assignees and
// immutable creator/publication audit data are never changed.
async function execute({row,store,actor,target,eligible,projectId,projectKey,site,auth,request,guard,verify,onProgress=()=>{},direct=false}){
 const initial=row.state,transfer=initial.transfer||(direct?{from:actor,to:target}:null),journal=initial.publicationJournal;
 const recipient=transfer?.to;
 if(!eligible||!transfer||!recipient||recipient===transfer.from||(direct?(actor!==transfer.from||target!==recipient||!!initial.transfer&&!initial.transfer.direct):(recipient!==actor||!!transfer.direct))||initial.ownerId!==transfer.from||initial.archivedAt||!journal?.items?.length||!journal.items.every(item=>item.status==='confirmed')||journal.projectId!==projectId||journal.projectKey!==projectKey)throw Error('A verified published BR transfer is required.');
 const roots=journal.items.filter(item=>item.parent===null);
 if(!roots.length||roots.length!==journal.assignments.length||new Set(roots.map(item=>item.key)).size!==roots.length||roots.some(item=>!journal.assignments.some(a=>a.root===item.path)))throw Error('Published BR membership could not be verified.');
 const verifyContext=async()=>{
  verify();await guard({force:true});verify();
  const current=await store.read(row.pageId);
  if(current.revision!==row.revision||current.state.ownerId!==transfer.from||(row.state.transfer?(current.state.transfer?.to!==recipient||current.state.transfer?.from!==transfer.from||!!current.state.transfer?.direct!==direct):!!current.state.transfer)||current.state.publicationJournal?.fingerprint!==journal.fingerprint)throw Error('BR ownership or transfer changed. Reopen the latest record.');
 };
 const permissions=await request(site+'/rest/api/3/mypermissions?projectKey='+encodeURIComponent(projectKey)+'&permissions=BROWSE_PROJECTS%2CMODIFY_REPORTER',auth);
 if(!permissions?.permissions?.BROWSE_PROJECTS?.havePermission||!permissions?.permissions?.MODIFY_REPORTER?.havePermission)throw Error('The account performing the transfer needs Jira Browse Projects and Modify Reporter permission.');
 const endpoint=item=>site+'/rest/api/3/issue/'+encodeURIComponent(item.key);
 async function readRoot(item){
  const issue=await request(endpoint(item)+'?fields=project,issuetype,parent,labels,reporter',auth),f=issue?.fields;
  const markers=(f?.labels||[]).filter(label=>typeof label==='string'&&label.startsWith('atgv-'));
  if(issue?.key!==item.key||String(f?.project?.id)!==projectId||f?.project?.key!==projectKey||String(f?.issuetype?.id)!==item.issueTypeId||f?.parent?.key||markers.length!==1||markers[0]!==item.marker)throw Error('Published BR identity could not be verified: '+item.key);
  const owner=f?.reporter?.accountId;
  if(owner!==transfer.from&&owner!==recipient)throw Error('Jira BR owner changed outside this transfer: '+item.key);
  return owner;
 }
 // Preflight all roots before writing. Persist acceptance before first PUT;
 // a failed or interrupted acceptance resumes rather than allowing cancellation
 // after ownership might have changed in Jira.
 await verifyContext();
 for(const item of roots){verify();await readRoot(item);}
 if(!transfer.acceptedAt){await verifyContext();row=await store.save(row.pageId,row.revision,direct?'begin-direct-transfer':'begin-transfer-acceptance',{eligible:true,to:recipient},actor);}
 for(const [index,item] of roots.entries()){
  await verifyContext();
  if(await readRoot(item)!==recipient){
   await request(endpoint(item),{...auth,method:'PUT',data:{fields:{reporter:{accountId:recipient}}}});
   if(await readRoot(item)!==recipient)throw Error('Jira ownership verification failed: '+item.key);
  }
  await onProgress(index+1,roots.length);
 }
 await verifyContext();
 for(const item of roots){verify();if(await readRoot(item)!==recipient)throw Error('BR owner verification incomplete: '+item.key);}
 await verifyContext();
 return store.save(row.pageId,row.revision,direct?'finish-direct-transfer':'accept',{eligible:true,reportersVerified:true,to:recipient},actor);
}
const accept=options=>execute(options);
const transferNow=options=>execute({...options,direct:true});
module.exports={accept,transferNow};
