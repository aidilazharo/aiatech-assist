'use strict';
// Start a linked draft from the verified original source. The prior publication
// journal is immutable; the linked revision remains blocked from Jira creates.
const crypto=require('node:crypto');
const {sourceReplacementAllowed}=require('./ba-independent-cycle-store');
const {complete}=require('./ba-independent-publisher');
async function start({store,row,actor,verify=()=>{},onCreated=async()=>{},saveSource=async()=>{}}){
 verify();
 const original=await store.read(row.pageId);verify();
 if(original.revision!==row.revision||original.state.id!==row.state.id||!complete(original.state)||!sourceReplacementAllowed(original.state,actor))
  throw Error('Completed BR ownership or publication changed. Reopen it before rerunning.');
 const source=original.state.source,bytes=await store.original(original);verify();
 if(!Buffer.isBuffer(bytes)||bytes.length<10||bytes.length>12*1024*1024||
  crypto.createHash('sha256').update(bytes).digest('hex')!==source.checksum)
  throw Error('The saved source could not be verified. No BR rerun was started.');
 const next=await store.create({revisionOf:{id:original.state.id,pageId:original.pageId,revision:original.revision},expectedActor:actor});
 await onCreated(next);verify();
 await saveSource(next,source,bytes);verify();
 return store.attach(next.pageId,next.revision,source.name,bytes,actor);
}
module.exports={start};
