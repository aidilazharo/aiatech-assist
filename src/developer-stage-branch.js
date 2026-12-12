'use strict';
const {requireAncestor}=require('./git-ancestry');
async function contains(net,repo,base,head,label){
 try{await requireAncestor(net.git,repo,base,head,label);return true;}
 catch(error){if(error.code==='ATGV_NOT_ANCESTOR')return false;throw error;}
}
// Merge only in isolated Git objects; validate divergent histories before push.
// Neither local working files nor previously published commits are rewritten.
async function reconcileBranch({net,repo,branch,head,base,check,progress,validateCandidate}){
 if(head&&await contains(net,repo,base,head,branch+' baseline'))return head;
 check();let next=base;
 if(head&&!await contains(net,repo,head,base,branch+' fast-forward')){
  await progress('analyze','Reconciling divergent '+branch+' history in isolation.');
  const candidate=await require('./project-development-sync').prepareCandidate({root:repo,git:net.git,approvedSha:base,remoteSha:head,check,branchLabel:branch});
  if(typeof validateCandidate!=='function')throw Error('Reconciliation candidate '+candidate.branch+' requires validation. No remote changes were made.');
  const proof=await validateCandidate(candidate);check();
  if(!proof?.passed)throw Error(branch+' reconciliation failed validation. Existing commits preserved.');
  if(await net.git(repo,'show','-s','--format=%P',candidate.sha)!==head+' '+base)throw Error('Reconciliation candidate parents changed.');
  next=candidate.sha;
 }
 if(head)await requireAncestor(net.git,repo,head,next,branch+' safe publication');
 await requireAncestor(net.git,repo,base,next,branch+' reconciled baseline');
 check();if(await net.remote(branch)!==head)throw Error(branch+' changed during reconciliation. Retry; no history was rewritten.');
 await progress('analyze','Publishing reconciled '+branch+' baseline.');
 await net.push(branch,next,head);const actual=await net.fetch(branch);
 if(actual!==next)throw Error(branch+' changed during reconciliation. Retry.');
 return actual;
}
async function prepareStageBranch({net,repo,id,approvalSha,stage,check=()=>{},progress=async()=>{},validateCandidate}){
 if(!/^BR-\d{1,6}$/.test(id)||!['pre','initial','full'].includes(stage))throw Error('Invalid BR branch or development stage.');
 check();await progress('analyze','Fetching development branch and verifying approved stack for '+id+'.');
 let development=await net.fetch('development');
 if(development){
  development=await reconcileBranch({net,repo,branch:'development',head:development,base:approvalSha,check,progress,validateCandidate});
 }else{
  await requireAncestor(net.git,repo,approvalSha,approvalSha,'Approved stack');
  development=await reconcileBranch({net,repo,branch:'development',head:'',base:approvalSha,check,progress,validateCandidate});
 }
 check();await progress('analyze','Checking GitHub branch '+id+'.');
 let remote=await net.fetch(id);
 if(!remote){
  if(stage!=='pre')throw Error('Complete Pre-development first; GitHub branch '+id+' does not exist.');
  check();await progress('analyze','Creating GitHub branch '+id+' from development.');
  await net.push(id,development,'');remote=await net.fetch(id);
  if(remote!==development)throw Error('New BR branch changed before checkout. Retry; no history was overwritten.');
 }
 // Always integrate the current approved stack. Pre and full also need the
 // current development baseline; initial retains its prior stage where safe.
 const base=stage==='initial'&&await contains(net,repo,approvalSha,remote,'Approved stack in BR branch')?approvalSha:development;
 remote=await reconcileBranch({net,repo,branch:id,head:remote,base,check,progress,validateCandidate});
 await requireAncestor(net.git,repo,approvalSha,remote,'Approved stack in BR branch');
 check();if(await net.remote(id)!==remote)throw Error('BR branch changed before checkout. Retry; no history was overwritten.');
 if(await net.remote('development')!==development)throw Error('Development changed before checkout. Retry against the current baseline.');
 await progress('analyze','GitHub branch '+id+' verified at '+remote.slice(0,12)+'.');
 return {development,remote};
}
module.exports={prepareStageBranch,reconcileBranch};
