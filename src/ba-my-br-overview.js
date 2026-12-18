'use strict';
// Personal list removal is a device-local preference, not remote deletion authority.
const sqlite=require('./ba-local-sqlite');
const checkpoint='removed-my-brs-v1';
const scope=binding=>['ba-my-br-overview',binding];
const key=row=>JSON.stringify([String(row.pageId),row.id]);
function rowsForDisplay(rows,{cached=false,removed=[]}={}){
 const hidden=new Set(removed);
 return rows.filter(row=>row.mine===true&&!hidden.has(key(row))).map(row=>{
  const localOnly=cached||row.unverified===true||row.canDelete!==true;
  return {...row,canDelete:true,localOnly,deleteBlocked:localOnly?'':row.deleteBlocked};
 });
}
function exactRow(rows,request){
 const row=rows.find(row=>row.mine===true&&row.pageId===request.pageId&&row.id===request.id&&row.revision===request.revision);
 if(!row||!Number.isSafeInteger(row.revision)||row.revision<1)throw Error('Refresh My BRs before removing this record.');
 return row;
}
function removed(root,binding){
 const values=sqlite.get(root,scope(binding),checkpoint);
 return Array.isArray(values)?values:[];
}
function removeLocally(root,binding,row){
 if(row.mine!==true||row.localOnly!==true)throw Error('Only a displayed My BR can be removed locally.');
 const next=sqlite.updateCheckpoint(root,scope(binding),checkpoint,prior=>[...new Set([...(Array.isArray(prior)?prior:[]),key(row)])]);
 if(!next?.includes(key(row)))throw Error('Could not save the removal on this device.');
}
module.exports={rowsForDisplay,exactRow,removed,removeLocally};
