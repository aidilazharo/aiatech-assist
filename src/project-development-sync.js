'use strict';
// Advance only a clean, detached output worktree to a verified descendant.
// Never reset, stash, force checkout, push, or discard an unfinished checkpoint.
const SHA=/^[a-f0-9]{40}$/;
async function advance({app,git,approvedSha,baseSha,remoteSha,record,check=()=>{}}){
 if(![approvedSha,baseSha,remoteSha].every(v=>SHA.test(String(v||''))))throw Error('Invalid development baseline identity.');
 check();
 if(await git(app,'rev-parse','HEAD')!==baseSha||await git(app,'branch','--show-current'))throw Error('Output checkout changed before synchronization.');
 await git(app,'merge-base','--is-ancestor',approvedSha,remoteSha).catch(()=>{throw Error('The remote development branch does not contain the approved technology stack. Ask the Solution Architect to reconcile it.');});
 if(baseSha===remoteSha)return {status:'current',baseSha};
 await git(app,'merge-base','--is-ancestor',baseSha,remoteSha).catch(()=>{throw Error('The remote development branch diverged from the output baseline. Existing work is preserved; reconcile before continuing.');});
 if(await git(app,'status','--porcelain','--untracked-files=all'))throw Object.assign(Error('New development source is available, but output has unfinished local changes. Preserve or integrate the current BR checkpoint before synchronizing; no files were changed.'),{code:'ATGV_OUTPUT_DIRTY'});
 check();await record({pendingBaseSha:remoteSha});check();
 await git(app,'checkout','--quiet','--detach','--no-overwrite-ignore',remoteSha);
 if(await git(app,'rev-parse','HEAD')!==remoteSha||await git(app,'branch','--show-current'))throw Error('Output synchronization did not verify the expected commit.');
 await record({baseSha:remoteSha,pendingBaseSha:null});check();
 return {status:'advanced',baseSha:remoteSha};
}

// Distinguish a negative ancestry result from Git operational failures.
async function ancestor(git,root,a,b){
 try{await git(root,'merge-base','--is-ancestor',a,b);return true;}
 catch(error){if(Number(error.code)===1)return false;throw error;}
}
// An isolated merge candidate is a Git object/ref only: no shared checkout,
// index, application files, or remote branches are touched.
async function prepareCandidate({root,git,approvedSha,remoteSha,check=()=>{},branchLabel='development'}){
 if(!/^(?:development|BR-\d{1,6})$/.test(branchLabel))throw Error('Invalid reconciliation branch.');
 const base=await git(root,'merge-base',remoteSha,approvedSha).catch(()=> '');
 if(!SHA.test(base))throw Error('Development and approved stack have no verified common history. No remote changes were made.');
 let tree;
 try{tree=await git(root,'merge-tree','--write-tree',remoteSha,approvedSha);}
 catch(error){
  if(Number(error.code)===1)throw Error('Development and approved stack have merge conflicts. Both branches and local output are preserved. Resolve and validate the merge before retrying.');
  throw Error('Unable to prepare isolated merge candidate. Git 2.38 or newer is required. No remote changes were made.');
 }
 if(!SHA.test(tree))throw Error('Merge candidate tree was not verified.');
 check();
 const ref='refs/heads/atgv-reconcile/'+branchLabel+'-'+remoteSha.slice(0,12)+'-'+approvedSha.slice(0,12);
 let sha=await git(root,'rev-parse','--verify',ref).catch(()=> '');
 if(!sha){
  sha=await git(root,'-c','user.name=ATGV','-c','user.email=atgv-local@localhost','commit-tree',tree,'-p',remoteSha,'-p',approvedSha,'-m','Prepare '+branchLabel+' stack reconciliation for review');
  if(!SHA.test(sha))throw Error('Invalid reconciliation candidate commit.');
  check();await git(root,'update-ref',ref,sha,'0'.repeat(40));
 }
 if(!SHA.test(sha)||await git(root,'show','-s','--format=%T %P',sha)!==tree+' '+remoteSha+' '+approvedSha)throw Error('Existing reconciliation candidate does not match the reviewed merge.');
 return {sha,branch:ref.replace('refs/heads/','')};
}
async function reconcile({root,git,approvedSha,readRemote,publish,canWrite=false,baseSha=approvedSha,check=()=>{},onProgress=async()=>{},resolveConflict,validateCandidate}){
 if(!SHA.test(String(approvedSha||''))||!SHA.test(String(baseSha||'')))throw Error('Invalid approved technology stack identity.');
 await git(root,'cat-file','-e',approvedSha+'^{commit}');
 check();
 let remoteSha=await readRemote();check();
 if(remoteSha&&!SHA.test(remoteSha))throw Error('Invalid remote development SHA.');
 if(remoteSha&&await ancestor(git,root,approvedSha,remoteSha))return {status:'current',remoteSha};
 if(remoteSha&&!await ancestor(git,root,remoteSha,approvedSha)){
  await onProgress('Development and approved stack diverged; preparing an isolated merge candidate for review.');check();
  let candidate;
  if(!canWrite||typeof validateCandidate!=='function'){
   candidate=await prepareCandidate({root,git,approvedSha,remoteSha,check});
   throw Error('Development reconciliation requires validation. Local merge candidate '+candidate.branch+' @ '+candidate.sha.slice(0,12)+' is ready for review and testing. No remote changes were made.');
  }
  if(!await ancestor(git,root,baseSha,remoteSha)&&baseSha!==approvedSha)throw Error('Remote development lost the previously synchronized output baseline; manual reconciliation required.');
  const previous=remoteSha;
  // The regular merge is preferred. Conflict resolution is restricted to a
  // separate checkout, and never changes the shared branch until checks pass.
  try{candidate=await prepareCandidate({root,git,approvedSha,remoteSha,check});}
  catch(error){
   if(!/have merge conflicts/.test(String(error.message))||typeof resolveConflict!=='function')throw error;
   candidate=await require('./project-development-conflicts').resolveConflicts({root,git,approvedSha,remoteSha,resolve:resolveConflict,check,onProgress});
  }
  check();await onProgress('Validating the isolated development merge (unit tests and build)…');
  const proof=await validateCandidate(candidate);check();
  if(!proof?.passed)throw Error('Development merge failed validation. Both branches and local output are preserved.');
  if(await git(root,'show','-s','--format=%P',candidate.sha)!==previous+' '+approvedSha)throw Error('Merge candidate parents changed.');
  if(await readRemote()!==previous)throw Error('Development changed during merge validation. Retry against the latest remote revision.');
  check();await publish(candidate.sha);check();
  remoteSha=await readRemote();check();
  if(!SHA.test(String(remoteSha||''))||!await ancestor(git,root,candidate.sha,remoteSha)||!await ancestor(git,root,approvedSha,remoteSha))throw Error('Published merge could not be verified.');
  await onProgress('Validated development reconciliation published @ '+remoteSha.slice(0,12));
  return {status:'merged',remoteSha};
 }
 if(baseSha!==approvedSha)throw Error('Development is missing or behind a previously synchronized output baseline. Reconcile the remote history before publishing; local work is preserved.');
 if(!canWrite)throw Error('Development needs the approved stack. Connect GitHub with project repository write access before retrying.');
 const status=remoteSha?'fast-forwarded':'initialized';
 await onProgress(remoteSha?'Fast-forwarding development to the approved stack…':'Initializing development from the approved stack…');
 check();
 if(await readRemote()!==remoteSha)throw Error('Development changed during reconciliation. Retry using the latest remote revision.');
 check();await publish(approvedSha);
 check();remoteSha=await readRemote();check();
 if(!SHA.test(String(remoteSha||''))||!await ancestor(git,root,approvedSha,remoteSha))throw Error('Published development branch could not be verified.');
 await onProgress('Approved stack integrated into development @ '+remoteSha.slice(0,12));
 return {status,remoteSha};
}
module.exports={advance,reconcile,prepareCandidate};
