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
 if(await git(app,'status','--porcelain','--untracked-files=all'))throw Error('New development source is available, but output has unfinished local changes. Preserve or integrate the current BR checkpoint before synchronizing; no files were changed.');
 check();await record({pendingBaseSha:remoteSha});check();
 await git(app,'checkout','--quiet','--detach','--no-overwrite-ignore',remoteSha);
 if(await git(app,'rev-parse','HEAD')!==remoteSha||await git(app,'branch','--show-current'))throw Error('Output synchronization did not verify the expected commit.');
 await record({baseSha:remoteSha,pendingBaseSha:null});check();
 return {status:'advanced',baseSha:remoteSha};
}
module.exports={advance};
