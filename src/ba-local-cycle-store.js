'use strict';
// The local page adapter reuses CycleStore's record, ownership, revision and
// journal validation. None of these adapters can make a provider request.
const crypto=require('node:crypto');
const sqlite=require('./ba-local-sqlite');
const {CycleStore,body,change,decode,titleFor,validateDraft}=require('./ba-independent-cycle-store');
const SPACE='0';
const localPageId=id=>/^0[1-9]\d{0,38}$/.test(String(id));
function create({root,site,jiraProjectId,actor,identity}){
 const origin=new URL(site);
 if(origin.protocol!=='https:'||origin.username||origin.password||!/^[1-9]\d*$/.test(jiraProjectId)||!actor)
  throw Error('Verified Jira project and BA account are required.');
 const digest=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
 const projectId='jira-'+digest([origin.origin,jiraProjectId]).slice(0,40);
 const scope=[projectId,actor];
 const sourceScope=id=>[...scope,id,'original-sources'];
 const pages=sqlite.localPages(root,scope);
 const readPage=id=>pages.read(id);
 const store=new CycleStore({projectId,spaceId:SPACE,identity,local:true,
  createPage:({title,bodyHtml})=>{
   const id='0'+BigInt('0x'+crypto.randomBytes(16).toString('hex')).toString();
   pages.create(id,title,bodyHtml);
   return {id};
  },
  listPages:()=>pages.list(),
  readPage,updatePage:({pageId,title,bodyHtml,version,emptyOnly})=>pages.update(pageId,title,bodyHtml,version,{emptyOnly}),
  attachments:id=>pages.attachments(id),
  upload:(id,title,bytes)=>{
   const digest=crypto.createHash('sha256').update(bytes).digest('hex');
   sqlite.saveSource(root,sourceScope(id),digest,title,bytes);
   pages.attach(id,title,digest);
   return {title,digest};
  },
  download:(id,entry,digest)=>{
   if(entry.digest!==digest)throw Error('Local source attachment identity changed.');
   return sqlite.source(root,sourceScope(id),digest);
  }});
 // Draft UI commits synchronously between cancellation/identity checks. CAS
 // guarantees another window's updates cannot be overwritten.
 store.saveLocalDraft=(row,expectedActor,action,payload)=>{
  if(actor!==expectedActor||!localPageId(row.pageId))throw Error('Local BR owner is not verified.');
  const next=change(row.state,actor,action,payload);
  validateDraft(next);
  pages.update(row.pageId,titleFor(projectId,next.id),body(next),row.revision);
  return decode(readPage(row.pageId),projectId,SPACE);
 };
 return store;
}
module.exports={create,localPageId};
