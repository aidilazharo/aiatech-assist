'use strict';
// Shared independent intake records, one Confluence page per draft.
// Do not mutate the legacy active-cycle register or its source vault.
const crypto=require('node:crypto');
const path=require('node:path');
const esc=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function verifyJiraIdentity(identity){
 if(!identity?.me||identity.cached||identity.offline||!['jira','jira-confluence'].includes(identity.scope))
  throw Error('A live verified Jira account is required for independent BRs.');
 return String(identity.me);
}
function verifyIdentity(identity){
 if(!identity?.me||identity.cached||identity.offline||identity.scope!=='jira-confluence')
  throw Error('A live verified Jira and Confluence account is required to create an independent BR.');
 return String(identity.me);
}
function requiresIndependentDraft(register,access,transfer){
 const active=!!register.restartPending||!!register.sourceDocuments?.length||
  (register.brs||[]).some(br=>!br.archivedFromRestart&&br.status!=='retired');
 return !!transfer?.pending||!access.writable||active;
}
async function create({projectId,identity,filename,bytes,createPage,upload,download,updatePage,uuid=crypto.randomUUID}){
 const owner=verifyIdentity(identity);
 if(!/^[a-z][a-z0-9-]{0,48}$/.test(String(projectId)))throw Error('Invalid independent BR project identity.');
 const name=path.basename(String(filename||''));
 const ext=require('./ba-document-formats').sourceExtension(name);
 if(!name||!Buffer.isBuffer(bytes)||bytes.length<10||bytes.length>12*1024*1024)
  throw Error('Select one nonempty source document of 12 MB or less.');
 const cycleId='BR-DRAFT-'+uuid();
 if(!/^BR-DRAFT-[a-f0-9-]{36}$/i.test(cycleId))throw Error('Invalid independent draft identity.');
 const checksum=crypto.createHash('sha256').update(bytes).digest('hex');
 const title='ATGV · Independent BR Draft · '+projectId+' · '+cycleId;
 const attachment='source-'+checksum+ext;
 const body=status=>'<h1>Independent Business Requirements draft</h1><p>Project: '+esc(projectId)+'</p><p>Draft ID: '+esc(cycleId)+'</p><p>Verified creator account: '+esc(owner)+'</p><p>Source: '+esc(name)+'</p><p>SHA-256: '+checksum+'</p><p>Status: '+esc(status)+'</p><p>Not approved or published to Jira. Independent intake only; the ATGV discovery, review and publication workflow is not yet connected to this draft.</p>';
 const page=await createPage({title,bodyHtml:body('Awaiting verified source attachment')});
 const pageId=String(page?.id||'');
 if(!/^\d+$/.test(pageId))throw Error('Confluence did not confirm the independent draft page identity.');
 try{
  const entry=await upload(pageId,attachment,bytes);
  const verified=await download(pageId,entry,checksum);
  if(!Buffer.isBuffer(verified)||!verified.equals(bytes))throw Error('Original attachment verification failed.');
  const version=Number(page.version?.number);
  if(!Number.isSafeInteger(version)||version<1)throw Error('Confluence did not confirm the draft page revision.');
  await updatePage({pageId,title,bodyHtml:body('Source verified; awaiting independent workflow integration'),version});
 }catch(error){
  throw Error('Independent draft '+cycleId+' was created on Confluence page '+pageId+', but source intake was not fully confirmed. Review that page before retrying; the existing BR register is unchanged.',{cause:error});
 }
 return {cycleId,pageId,ownerId:owner,checksum,status:'intake'};
}
module.exports={create,requiresIndependentDraft,verifyIdentity,verifyJiraIdentity};
