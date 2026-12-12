'use strict';
// A project-scoped Confluence attachment carries the actual human-reviewed
// handoff between Designer and Developer workstations, not a draft or HTML.
const {getConfluenceSpace}=require('./clients');
const {Blob}=require('node:buffer');
const {ConfluenceSourceVault}=require('./confluence-source-vault');
const {safeKey}=require('./developer-task-artifacts');
const handoff=require('./developer-design-handoff');
const MAX=512*1024;
function binding(register,brId){
 const epic=register.synced?.[brId];
 if(!epic?.key||!/^\d+$/.test(String(epic.issueId||'')))throw Error('No verified Jira Epic identity for '+brId+'. Refresh Jira.');
 return {brId,key:safeKey(epic.key),issueId:String(epic.issueId)};
}
function validate(value,scope){
 if(value?.schema!==1||value.brId!==scope.brId||value.key!==scope.key||value.issueId!==scope.issueId||
  !['approved','rejected'].includes(value.status)||!value.reviewerId||!value.reviewedAt||!Number.isInteger(value.revisionNumber)||value.revisionNumber<1)
  throw Error('Invalid shared UI/UX handoff identity.');
 if(value.status==='approved'&&(!/^[a-f0-9]{64}$/.test(value.sourceBRHash||'')||value.sourceBRHashScope!=='br-v1'||!Array.isArray(value.prototype?.screens)||!value.prototype.screens.length||value.prototype.screens.length>12||
  value.prototype.screens.some(s=>typeof s.name!=='string'||!s.name||!Array.isArray(s.components)||!Array.isArray(s.interactions))))
  throw Error('Invalid approved shared UI/UX screen contract.');
 if(value.status==='approved')for(const screen of value.prototype.screens)if(Object.hasOwn(screen,'visualContract'))require('./ux-screen-contract').validate(screen.visualContract,screen);
 if(value.status==='approved')require('./ux-approved-snapshot').validateRecord(value);
 return {...value,exists:true};
}
function payload(record,register,brId,reviewerId,status=record.status){
 const scope=binding(register,brId);
 if(record.key!==scope.key||record.sourceBrId!==brId||!reviewerId||!['approved','rejected'].includes(status))throw Error('Only the verified whole-BR design may be synchronized.');
 if(status==='approved'&&(record.status!=='approved'||!record.reviewedBy||!handoff.matchesSnapshot(record,register,brId)))throw Error('Review and approve the current BR design before synchronization.');
 return validate({schema:1,...scope,status,sourceBrId:brId,sourceStoryKey:scope.key,sourceBRHash:handoff.scopedInputs(register,brId).hash,sourceBRHashScope:'br-v1',
  reviewerId:String(reviewerId),reviewedBy:String(record.reviewedBy||reviewerId),reviewedAt:status==='rejected'?new Date().toISOString():String(record.reviewedAt||''),generatedAt:String(record.generatedAt||''),revisionNumber:record.revisionNumber,
  designReferenceHash:String(record.designReferenceHash||''),repositorySource:record.repositorySource||null,designFramework:record.designFramework,
  sourceTaskKeys:record.sourceTaskKeys||[],prototype:status==='approved'?record.prototype:null,flow:status==='approved'?record.flow:null,handoff:status==='approved'?record.handoff:null},scope);
}
class Store{
 constructor({registry,projectId,config,token}){this.registry=registry;this.projectId=projectId;this.config=config;this.token=token;this.vault=new ConfluenceSourceVault({registry,projectId,config,token});}
 async location(scope,create){
  const space=await getConfluenceSpace(this.config,this.token),page=await this.vault.page(space,create);
  if(!page)return null;
  const pageId=String(page.id),name='ATGV-approved-UX-'+scope.key+'.json';
  const entries=(await this.vault.attachments(pageId)).filter(x=>x.title===name);
  if(entries.length>1)throw Error('Duplicate shared UI/UX handoff attachments. Reconcile before development.');
  return {pageId,name,entry:entries[0]};
 }
 async read(scope){
  const loc=await this.location(scope,false);
  let value=null;
  if(loc?.entry){
   const bytes=await this.vault.download(loc.pageId,loc.entry);
   if(bytes.length>MAX)throw Error('Shared UI/UX handoff exceeds size limit.');
   value=validate(JSON.parse(bytes.toString('utf8')),scope);
  }
  // Mirror verified handoff metadata and structured screens; never return a cached approval from read().
  try{
   const cache=require('./project-read-cache');
   const key=String(this.config.get('jira.projectKey')||'').trim().toUpperCase();
   cache.save(this.registry,this.projectId,{scope:'shared-ux-'+scope.key.toLowerCase()+'-'+scope.issueId,binding:cache.binding(this.config,key,this.token),value});
  }catch{}
  return value;
 }
 async write(scope,value,{onlyIfMissing=false,expectedReview=null,allowOverwrite=false}={}){
  const verified=validate(value,scope),loc=await this.location(scope,true);
  if(!loc)throw Error('Could not create shared UI/UX handoff location.');
  if(loc.entry){
   const prior=await this.read(scope);
   if(onlyIfMissing)return prior;
   if(JSON.stringify(prior)===JSON.stringify(verified))return prior;
   if(!prior)throw Error('Shared UI/UX handoff changed during synchronization.');
   if(verified.status==='rejected'){
    if(prior.status==='rejected')return prior;
    if(!allowOverwrite&&(!expectedReview||prior.reviewedAt!==expectedReview.reviewedAt||prior.revisionNumber!==expectedReview.revisionNumber))
     throw Error('A different shared design was approved. Reload it before disapproving or deleting.');
   }else if(!allowOverwrite&&(!verified.generatedAt||!(Date.parse(verified.generatedAt)>Date.parse(prior.reviewedAt)))){
    throw Error('A newer shared review exists. Regenerate and review the current BR before replacing it.');
   }
   const latest=await this.location(scope,false);
   if(!latest?.entry||latest.entry.id!==loc.entry.id||latest.entry.version?.number!==loc.entry.version?.number)
    throw Error('Shared UI/UX handoff changed during synchronization. Retry.');
  }
  const bytes=Buffer.from(JSON.stringify(verified));
  if(bytes.length>MAX)throw Error('Shared UI/UX handoff exceeds size limit.');
  if(loc.entry){
   // Confluence creates an attachment with POST /attachment; a new version
   // of an existing attachment uses POST /attachment/{id}/data.
   if(!require('./confluence-source-vault').validAttachmentId(loc.entry.id))throw Error('Invalid shared handoff attachment ID.');
   const form=new FormData();form.append('file',new Blob([bytes]),loc.name);
   await this.vault.requestBinary(this.vault.base+'/rest/api/content/'+encodeURIComponent(loc.pageId)+'/child/attachment/'+encodeURIComponent(loc.entry.id)+'/data',
    {method:'POST',body:form,headers:{'X-Atlassian-Token':'nocheck',Accept:'application/json'},max:1024*1024});
  }else await this.vault.upload(loc.pageId,loc.name,bytes);
  const saved=await this.read(scope);
  if(!saved||JSON.stringify(saved)!==JSON.stringify(verified))throw Error('Shared UI/UX handoff write could not be verified.');
  return saved;
 }
}
module.exports={binding,validate,payload,Store};
