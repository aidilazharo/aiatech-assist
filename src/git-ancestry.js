'use strict';
const SHA=/^[a-f0-9]{40}$/i;
function failure(code,message,cause){return Object.assign(new Error(message,{cause}),{code});}
async function requireAncestor(git,root,earlier,later,context='Git ancestry verification'){
 if(![earlier,later].every(s=>typeof s==='string'&&SHA.test(s)))throw failure('ATGV_INVALID_REVISION',context+': expected two valid Git commit IDs. Refresh project references; existing work is preserved.');
 const describe=earlier.slice(0,12)+' -> '+later.slice(0,12);
 for(const sha of new Set([earlier,later])){
  try{await git(root,'cat-file','-e',sha+'^{commit}');}
  catch(e){throw failure('ATGV_COMMIT_UNAVAILABLE',context+': cannot verify commit '+sha.slice(0,12)+' locally (Git exit '+String(e.code??'unknown')+'). Fetch project branches and retry; existing work is preserved.',e);}
 }
 try{await git(root,'merge-base','--is-ancestor',earlier,later);}
 catch(e){
  if(e.code===1&&!e.signal&&!e.killed)throw failure('ATGV_NOT_ANCESTOR',context+': '+describe+' is not an ancestor relationship. Reconcile branch history before retrying; no history was rewritten.',e);
  throw failure('ATGV_ANCESTRY_FAILED',context+': Git could not compare '+describe+' (exit '+String(e.code??'unknown')+'). Check repository health and retry; existing work is preserved.',e);
 }
}
module.exports={requireAncestor};
