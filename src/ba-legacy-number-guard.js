'use strict';
// Never auto-create a registry. A missing registry permits legacy mode only.
const ledger=require('./ba-shared-number-ledger');
function claimsFor(items,markerFor){
 return items.filter(i=>i.action==='create'&&i.kind==='Epic').map(i=>{
  const number=Number(/^BR-([0-9]{3,})$/.exec(i.path)?.[1]);
  const marker=markerFor(i.path);
  if(!Number.isSafeInteger(number)||number<1||!/^atgv-[a-f0-9]{24}$/.test(marker))throw Error('Unverified legacy BR number or marker.');
  return {root:'LEGACY-'+marker.slice(5),number};
 });
}
async function protect({items,markerFor,jiraSite,jiraProjectId,spaceId,listPages,readPage,updatePage,identity,actor,check=()=>{}}){
 const claims=claimsFor(items,markerFor);
 if(!claims.length)return {mode:'no-new-epics'};
 const projectScope=ledger.scope(jiraSite,String(jiraProjectId));
 const record=await ledger.inspect({projectScope,spaceId,listPages,readPage,check,allowMissing:true});
 if(!record)return {mode:'legacy-only'};
 check();const assignments=await ledger.reserveLegacy({projectScope,spaceId,pageId:record.pageId,readPage,updatePage,identity,actor,claims});
 check();return {mode:'shared',assignments};
}
module.exports={claimsFor,protect};
