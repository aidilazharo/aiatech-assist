'use strict';
// Update only Jira identities proven by the completed publication journal.
// Ambiguous hierarchy changes are never guessed and no Jira issue is created.
const crypto=require('node:crypto');
const preview=require('./ba-independent-jira-preview');
const reconciliation=require('./ba-independent-reconciliation');
const intent=require('./ba-independent-publication-intent');
const journal=require('./ba-independent-write-journal');
const publisher=require('./ba-independent-publisher');
const details=require('./jira-preview-details');
const values=require('./jira-field-values');
const {validProjectKey}=require('./remote-actions');
const hash=v=>crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');
const normalized=v=>String(v||'').normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' ');
function title(item){const prefix=item.path+': ';return normalized(item.title.startsWith(prefix)?item.title.slice(prefix.length):item.title);}
function mappingError(message){const error=Error(message);error.code='BR_MAPPING_REQUIRED';return error;}
function prepareMapping(original,revised,actor,projectKey,projectId,selected){
 const old=original?.state,next=revised?.state,link=reconciliation.revisionLink(next);
 if(!old||!next||!link||old.ownerId!==actor||next.ownerId!==actor||old.transfer||next.transfer||old.archivedAt||next.archivedAt||
  original.revision!==link.priorRevision||String(original.pageId)!==link.priorPageId||old.id!==link.priorId||old.source?.checksum!==link.priorChecksum||old.projectId!==next.projectId)
  throw Error('BR revision or ownership changed. Reopen the completed BR before updating Jira.');
 const verifiedIntent=intent.validate(old,old.publicationIntent);
 const verifiedJournal=journal.validate(verifiedIntent,old.publicationJournal);
 if(!publisher.complete(old)||verifiedJournal.actor!==actor||verifiedJournal.projectKey!==validProjectKey(projectKey)||verifiedJournal.projectId!==String(projectId))
  throw Error('The original Jira publication does not match this account and project.');
 const previous=preview.prepare(old),current=preview.prepare(next);
 if(!current.assessment.eligible||next.jiraPlan?.binding!==current.binding)throw Error('Prepare the current BR revision before updating Jira.');
 const oldByPath=new Map(previous.items.map(x=>[x.path,x])),newByPath=new Map(current.items.map(x=>[x.path,x]));
 const entries=new Map(verifiedJournal.items.map(x=>[x.path,x])),mapped=new Map(),used=new Set();
 if(selected!==undefined){
  if(!selected||typeof selected!=='object'||Array.isArray(selected)||Object.keys(selected).length!==current.items.length)throw Error('Select a Jira match or skip for every revised item.');
  for(const item of current.items){
   if(!Object.prototype.hasOwnProperty.call(selected,item.path))throw Error('The Jira mapping is incomplete.');
   const oldPath=selected[item.path];
   if(oldPath===null)continue;
   const prior=oldByPath.get(oldPath);
   if(typeof oldPath!=='string'||!prior||prior.kind!==item.kind||used.has(oldPath))throw Error('Selected Jira mapping is invalid or duplicated.');
   if(item.kind!=='Epic'&&(!mapped.has(item.parent)||prior.parent!==mapped.get(item.parent)))throw Error('Selected Jira mapping does not match the original parent.');
   mapped.set(item.path,oldPath);used.add(oldPath);
  }
  if(!mapped.size)throw Error('Select at least one existing Jira issue to update.');
 }else{
  const comparison=reconciliation.compare(original,revised);
  if(comparison.unmatchedOriginal.length||comparison.pairs.some(pair=>!pair.original)||comparison.pairs.length!==old.requirements.length)
   throw mappingError('BRs were added, removed, renamed or ambiguously matched. Compare the revision before updating Jira.');
  for(const pair of comparison.pairs){
   const a=oldByPath.get(pair.original.id),b=newByPath.get(pair.revised.id);
   if(!a||!b||a.kind!=='Epic'||b.kind!=='Epic'||used.has(a.path))throw mappingError('The BR root mapping is ambiguous.');
   mapped.set(b.path,a.path);used.add(a.path);
  }
  for(const item of current.items){
   if(item.kind==='Epic')continue;
   const oldParent=mapped.get(item.parent);
   if(!oldParent)throw mappingError('The revised Jira hierarchy could not be matched.');
   const matches=previous.items.filter(x=>x.parent===oldParent&&x.kind===item.kind&&title(x)===title(item)&&!used.has(x.path));
   const siblings=current.items.filter(x=>x.parent===item.parent&&x.kind===item.kind&&title(x)===title(item));
   if(!title(item)||matches.length!==1||siblings.length!==1)throw mappingError('Jira task mapping is ambiguous or changed: '+String(item.title).slice(0,120)+'. Compare the revision before updating.');
   mapped.set(item.path,matches[0].path);used.add(matches[0].path);
  }
  if(used.size!==previous.items.length||mapped.size!==current.items.length)throw mappingError('The Jira hierarchy changed. No existing issue was updated.');
 }
 const rows=current.items.filter(item=>mapped.has(item.path)).map(item=>{
  const priorPath=mapped.get(item.path),entry=entries.get(priorPath),parent=entry?.parent?entries.get(entry.parent):null;
  if(!entry||entry.status!=='confirmed'||entry.parent&&!parent?.key)throw Error('The original Jira issue journal is incomplete.');
  const root=next.requirements.find(r=>item.path===r.id||item.path.startsWith(r.id+'/'));
  return {key:entry.key,marker:entry.marker,issueTypeId:entry.issueTypeId,parentKey:parent?.key||'',item,root};
 });
 if(new Set(rows.map(r=>r.key)).size!==rows.length)throw Error('Duplicate Jira issue identities in the original journal.');
 return {rows,skippedRevised:current.items.length-rows.length,untouchedOriginal:previous.items.length-used.size,binding:current.binding,oldFingerprint:verifiedJournal.fingerprint,projectKey:verifiedJournal.projectKey,projectId:verifiedJournal.projectId,actor};
}
async function selectMapping(original,revised,pick){
 const previous=preview.prepare(original.state).items,current=preview.prepare(revised.state).items;
 const entries=new Map((original.state.publicationJournal?.items||[]).map(x=>[x.path,x]));
 const selected=Object.create(null),used=new Set();
 for(const item of current){
  const parent=item.kind==='Epic'?null:selected[item.parent];
  const options=previous.filter(x=>x.kind===item.kind&&!used.has(x.path)&&(item.kind==='Epic'||parent&&x.parent===parent)).map(x=>({
   label:(entries.get(x.path)?.key||'Unverified')+' — '+x.title,description:x.kind,oldPath:x.path}));
  options.push({label:'Skip this revised item',description:'No existing Jira issue will be updated for it.',oldPath:null});
  const choice=await pick(options,'Match revised '+item.kind+': '+item.title);
  if(!choice)return null;
  if(!Object.prototype.hasOwnProperty.call(choice,'oldPath'))throw Error('Invalid Jira mapping selection.');
  selected[item.path]=choice.oldPath;if(choice.oldPath!==null)used.add(choice.oldPath);
 }
 return selected;
}
function identity(issue,row,plan){
 const f=issue?.fields||{},markers=(Array.isArray(f.labels)?f.labels:[]).filter(x=>typeof x==='string'&&/^atgv-[a-f0-9]{24}$/.test(x));
 if(issue?.key!==row.key||f.project?.key!==plan.projectKey||String(f.project?.id)!==plan.projectId||
  String(f.issuetype?.id)!==row.issueTypeId||String(f.parent?.key||'')!==row.parentKey||f.reporter?.accountId!==plan.actor||
  markers.length!==1||markers[0]!==row.marker)throw Error('Jira identity changed for '+row.key+'. No update was applied to that issue.');
}
function target(row,metadata,automatic){
 const checks=details.generalize(row.item,row.root,undefined,automatic),extraFields={},fields=[];
 for(const section of ['acceptanceCriteria','definitionOfDone']){
  for(const field of metadata.filter(x=>details.fieldSection(x.name)===section)){
   if(!values.canSet(field))throw Error(row.key+': Jira '+field.name+' is not editable.');
   extraFields[field.id]=values.encode(field,checks[section]||'');fields.push(field);
  }
 }
 const description=details.publishDescription(row.item,checks,new Set());
 if(!metadata.some(x=>x.id==='summary'&&values.canSet(x))||!metadata.some(x=>x.id==='description'&&values.canSet(x)))
  throw Error(row.key+': Jira summary or description is not editable.');
 if(!row.item.title.trim()||row.item.title.length>254||description.length>32000)throw Error(row.key+': Jira content is invalid or too long.');
 return {summary:row.item.title,description,extraFields,fields};
}
function matches(issue,target){
 return String(issue.fields?.summary||'')===target.summary&&values.richTextValue(issue.fields?.description)===target.description&&
  target.fields.every(field=>values.sameValue(field,target.extraFields[field.id],issue.fields?.[field.id]));
}
async function execute({plan,automatic,read,metadata,write,checkpoint,guard=async()=>{},onProgress=()=>{}}){
 const prepared=[];
 for(const row of plan.rows){
  await guard();const issue=await read(row.key);identity(issue,row,plan);const schema=await metadata(row.key);
  if(!Array.isArray(schema))throw Error(row.key+': Jira edit metadata is unavailable.');
  prepared.push({...row,target:target(row,schema,automatic),schema});
 }
 const fingerprint=hash({binding:plan.binding,oldFingerprint:plan.oldFingerprint,projectKey:plan.projectKey,projectId:plan.projectId,actor:plan.actor,
  rows:prepared.map(r=>({key:r.key,marker:r.marker,parentKey:r.parentKey,issueTypeId:r.issueTypeId,summary:r.target.summary,description:r.target.description,extraFields:r.target.extraFields}))});
 const initial=()=>({schema:1,fingerprint,items:prepared.map(r=>({key:r.key,status:'pending'}))});
 function verifyJournal(current){
  if(!current||current.schema!==1||current.fingerprint!==fingerprint||!Array.isArray(current.items)||current.items.length!==prepared.length||
   current.items.some((x,i)=>x.key!==prepared[i].key||!['pending','in-flight','confirmed'].includes(x.status)))throw Error('Saved rerun update journal differs from this BR revision.');
  return current;
 }
 const mutate=fn=>{const result=checkpoint(current=>fn(verifyJournal(current||initial())));if(!result)throw Error('Local rerun journal unavailable; no Jira update attempted.');return result;};
 let state=mutate(x=>x);
 for(let i=0;i<prepared.length;i++){
  const row=prepared[i];await guard();let current=await read(row.key);identity(current,row,plan);
  const status=state.items[i].status;
  if(status==='confirmed'){
   if(!matches(current,row.target))throw Error(row.key+': a previously updated issue changed. Start a new rerun to overwrite it.');
   continue;
  }
  if(matches(current,row.target)){
   state=mutate(j=>{j.items[i].status='confirmed';return j;});onProgress(i+1,prepared.length,row.key);continue;
  }
  if(status==='in-flight')throw Error(row.key+': a previous Jira update may still be in flight. Verify Jira before retrying.');
  state=mutate(j=>{if(j.items[i].status!=='pending')throw Error('Another rerun update is in progress.');j.items[i].status='in-flight';return j;});
  await guard();current=await read(row.key);identity(current,row,plan);
  await write(row.key,row.target,row.schema);
  await guard();const after=await read(row.key);identity(after,row,plan);
  if(!matches(after,row.target))throw Error(row.key+': Jira update could not be verified; check the issue before retrying.');
  state=mutate(j=>{if(j.items[i].status!=='in-flight')throw Error('Rerun update journal changed.');j.items[i].status='confirmed';return j;});
  onProgress(i+1,prepared.length,row.key);
 }
 return {count:prepared.length,fingerprint};
}
module.exports={prepareMapping,selectMapping,identity,target,matches,execute};
