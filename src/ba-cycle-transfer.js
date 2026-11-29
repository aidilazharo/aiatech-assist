'use strict';
const {accountIdentifier}=require('./ownership');
const keyFor=register=>{
 const source=register?.sourceDocuments?.[0],id=String(source?.sourceId||source?.digest||'');
 return /^[a-zA-Z0-9._-]{1,80}$/.test(id)?'ba-cycle-'+id:'';
};
const memberIds=register=>(register.brs||[]).filter(b=>!b.archivedFromRestart&&b.status!=='retired').map(b=>'ba-br-'+b.id);
function transition(documents,{document,action,actor,actorName,target,targetName,expectedRevision,scope=[],initialOwner,title}){
 accountIdentifier(actor);
 if(!/^ba-cycle-[a-zA-Z0-9._-]{1,80}$/.test(document))throw Error('Invalid BR cycle identity.');
 const previous=documents[document]||{ownerId:action==='claim'?null:initialOwner,revision:0,pending:null};
 if(previous.revision!==expectedRevision||action!=='claim'&&!previous.ownerId)throw Error('BR ownership changed. Refresh and retry.');
 const next={...previous},now=new Date().toISOString(),updated={...documents};
 if(action==='claim'){
  if(previous.ownerId||previous.pending)throw Error('This BR already has an owner or pending transfer. Request a transfer instead.');
  const ids=[...new Set(scope)];
  if(ids.some(id=>!/^ba-br-BR-[0-9]+$/.test(id)))throw Error('Invalid BR claim scope.');
  for(const id of ids){const row=documents[id];if(row?.pending||row?.ownerId&&row.ownerId!==actor)throw Error('BR requirement ownership differs. Request transfer instead.');}
  next.ownerId=actor;next.ownerName=String(actorName||actor).slice(0,160);next.pending=null;next.outcome=null;
 }else if(action==='offer'){
  accountIdentifier(target);
  if(previous.ownerId!==actor||target===actor||previous.pending)throw Error('Only the current owner may offer a BR without a pending transfer.');
  const ids=[...new Set(scope)];
  if(ids.some(id=>!/^ba-br-BR-[0-9]+$/.test(id)))throw Error('Invalid BR transfer scope.');
  for(const id of ids){const row=documents[id];if(row?.pending||row?.ownerId&&row.ownerId!==actor)throw Error('BR requirement ownership differs. Resolve before transfer.');}
  next.pending={from:actor,to:target,fromName:String(actorName||actor).slice(0,160),toName:String(targetName||target).slice(0,160),scope:ids,requestedAt:now,title:String(title||'Business Requirements').slice(0,220)};
  next.outcome=null;
 }else{
  const pending=previous.pending;
  if(!pending)throw Error('No pending BR transfer.');
  if(action==='cancel'&&actor!==pending.from||['accept','reject'].includes(action)&&actor!==pending.to||!['cancel','accept','reject'].includes(action))throw Error('You cannot decide this BR transfer.');
  if(action==='accept'){
   for(const id of pending.scope){const row=documents[id];if(row?.pending||row?.ownerId&&row.ownerId!==pending.from)throw Error('BR ownership changed during transfer. Sender must cancel and retry.');}
   for(const id of pending.scope){const row=documents[id]||{revision:0};updated[id]={...row,ownerId:actor,ownerName:String(actorName||actor).slice(0,160),pending:null,revision:row.revision+1,updatedAt:now};}
   next.ownerId=actor;next.ownerName=String(actorName||actor).slice(0,160);
  }
  next.outcome={action,from:pending.from,to:pending.to,toName:pending.toName,title:pending.title,at:now};next.pending=null;
 }
 next.revision++;next.updatedAt=now;updated[document]=next;
 return {documents:updated,record:next};
}
module.exports={keyFor,memberIds,transition};
