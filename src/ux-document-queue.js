'use strict';
// Completed refers to generated design artifacts, not designer approval or Jira closure.
function status(record,row,referenceHash){
 if(!record?.exists||record.status==='rejected')return 'Ready';
 if(!['review','approved'].includes(record.status)||record.sourceBrId!==row.brId||record.sourceBRHashScope!=='br-v1'||record.sourceBRHash!==row.hash||String(record.designReferenceHash||'')!==String(referenceHash||'')||!record.flow?.nodes?.length||!record.prototype?.screens?.length||!record.wireframeRevision||!record.mockupRevision||!record.handoff)return 'Error';
 return 'Completed';
}
// Use the same linked-role discovery as the webview, not all BRs in a document.
function members(register,rows,name,order){
 const history=require('../media/completed-br-history'),discovery=require('../media/ba-jira-epics');
 name=String(name||'').trim();
 if(!name||name===history.unknownDocument||name.length>1000)throw Error('Select a verified source document.');
 const brs=new Map((register?.brs||[]).map(br=>[br.id,br]));
 const projected=new Map(order.project(rows).map(row=>[row.key,row]));
 const selected=discovery.visibleRoleBrRoots(rows,'ux-designer').filter(root=>history.documentName(brs.get(root.brId),root)===name);
 if(!selected.length)throw Error('No Business Requirements with linked UI/UX tasks for this document.');
 const digests=new Set();
 for(const root of selected){
  const br=brs.get(root.brId),values=Array.isArray(root.sourceDocument?.digests)&&root.sourceDocument.digests.length?root.sourceDocument.digests:[br?.source?.digest||br?.source?.checksum||br?.approval?.sourceDigest].filter(Boolean);
  if(values.length)digests.add(JSON.stringify([...new Set(values)].sort()));
 }
 if(digests.size>1)throw Error('Multiple source documents share this filename; select individual BRs until the sources are reconciled.');
 return require('./developer-document-queue').sortEntries(selected.map(root=>{
  const br=brs.get(root.brId);
  return {brId:root.brId,key:root.key,revision:br?.approvedRevision??null,title:String(br?.approvedContent?.title||br?.title||root.summary||root.brId),priority:String(root.priority||'Not set'),dependencies:order.directDependencies(root).map(key=>projected.get(key)?.completionBrRoot||key).filter(key=>key!==root.key),duplicate:!!root.duplicate};
 }));
}
module.exports={status,members};