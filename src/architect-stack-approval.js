'use strict';
const CATALOG_ID=/^[a-z][a-z0-9-]{0,48}$/;
function selection(stackId, companionId='') {
  if (!CATALOG_ID.test(stackId)) throw Error('Select a supported technology stack.');
  if (companionId && (!CATALOG_ID.test(companionId)||companionId===stackId)) throw Error('Choose a different supported companion stack.');
  // Frontend/backend pairing is checked against stackType from the remote catalog during Save Stack.
  return {stackId, companionId};
}
function evidence({stackId,companionId='',repo,results,at=new Date().toISOString()}={}) {
  selection(stackId,companionId);
  if (!repo?.clean || !repo.sha || !repo.root) throw Error('Commit the reviewed skeleton and use a clean Git working tree before testing.');
  if (!Array.isArray(results)||!results.length) throw Error('A runnable application test target is required.');
  if (results.some(row=>!row||row.passed!==true||!row.relative&&row.relative!==''||!['test','build','run'].includes(row.operation))) throw Error('All test, build, and run checks must pass.');
  const targets=new Map();
  for(const row of results){if(row.head!==repo.sha)throw Error('The repository revision changed while validating the stack.');const ops=targets.get(row.relative)||new Set();ops.add(row.operation);targets.set(row.relative,ops);}
  if([...targets.values()].some(ops=>!['test','build','run'].every(x=>ops.has(x)))) throw Error('Every application target must pass test, build, and run checks.');
  return {status:'tested',stackId,companionId,root:repo.root,sha:repo.sha,at,results:results.map(({relative,operation,passed,head,at})=>({relative,operation,passed,head,at}))};
}
function serverVerified(project) {
  const proof=project?.techStackServerVerification,prepared=project?.techStackPrepared;
  return !!(proof?.status==='verified' && prepared && proof.stackId===project.techStackId &&
    (proof.companionId||'')===(project.techStackCompanionId||'') &&
    proof.sha && proof.sha===prepared.sha && proof.root===prepared.root &&
    proof.branch===prepared.branch && proof.at);
}
function requireServerVerification(project) {
  if(!serverVerified(project))throw Error('Run Server successfully for the current saved stack revision before approving it for Developers.');
  return project.techStackServerVerification;
}
function repositoryVerified(project){
  if(serverVerified(project))return true;
  return project?.techStackId==='custom'&&require('./architect-custom-handoff').matches(project)&&project.techStackCustomPreview.status==='verified';
}
function prototypeVerified(project){
  const p=project?.techStackPrepared,v=project?.techStackPrototypeVerification;
  return !!(p&&v?.status==='verified'&&v.stackId===project.techStackId&&
    (v.companionId||'')===(project.techStackCompanionId||'')&&v.root===p.root&&v.sha===p.sha&&v.branch===p.branch&&v.at);
}
function requireDualVerification(project){
  if(!repositoryVerified(project))throw Error('Run Server successfully from the saved project repository first.');
  if(!prototypeVerified(project))throw Error('Run Prototype successfully from artifacts/output/application before approval.');
}
function approval(project,repo,actor,at=new Date().toISOString()) {
  const prepared=project?.techStackPrepared;
  const stackId=project?.techStackId;
  const companionId=project?.techStackCompanionId||'';
  selection(stackId,companionId);
  if(!prepared?.root||!prepared.sha||!prepared.branch||prepared.stackId!==stackId||(prepared.companionId||'')!==companionId)
    throw Error('Save the current technology stack before approval.');
  if(!repo?.clean||repo.root!==prepared.root||repo.sha!==prepared.sha)
    throw Error('The saved repository changed. Save the current revision before approval.');
  requireDualVerification(project);
  if(!actor||!String(actor).trim())throw Error('The architect identity is required for approval.');
  const proof=project.techStackValidation;
  const tested=proof?.status==='tested'&&proof.stackId===stackId&&proof.sha===prepared.sha&&proof.root===prepared.root&&(proof.companionId||'')===companionId;
  return {status:'approved',stackId,companionId,root:repo.root,sha:repo.sha,approvedAt:at,approvedBy:String(actor).trim(),testStatus:tested?'tested':'unverified',serverStatus:'verified',prototypeStatus:'verified'};
}
// Approval belongs to the committed baseline, not to a running process or a Save button.
function sameSavedRevision(project,repo,stackId=project?.techStackId,companionId=project?.techStackCompanionId||'') {
  const p=project?.techStackPrepared;
  if(!p?.root||!repo?.root||!p.branch||!p.sha||!/^[a-f0-9]{40}$/.test(p.sha))return false;
  const path=require('node:path');
  return project.techStackId===stackId&&(project.techStackCompanionId||'')===companionId&&
    p.stackId===stackId&&(p.companionId||'')===companionId&&p.sha===repo.sha&&p.branch===repo.branch&&
    path.relative(p.root,repo.root)==='';
}
function approvalProblem(project) {
  const a=project?.techStackApproval,p=project?.techStackPrepared;
  if(!project?.techStackId)return 'No technology stack selected.';
  if(!a||a.status!=='approved')return 'No saved Developer handoff approval was found; Install & Run confirmation is not Developer approval.';
  if(a.stackId!==project.techStackId||(a.companionId||'')!==(project.techStackCompanionId||''))return 'Approved stack selection differs from the current selection.';
  if(!a.sha||!a.approvedBy)return 'Approval is missing the Git revision or Architect identity.';
  if(project.techStackId==='custom'){
    if(!p?.sha||p.sha!==a.sha||p.root!==a.root||p.branch!==a.branch)return 'Custom Stack prepared revision differs from the approval.';
    if(p.remotePushed!==true||a.remoteVerified!==true||a.remoteSha!==p.sha||!a.remoteBranch)return 'Approved Custom Stack remote handoff is missing or differs from the saved SHA.';
    if(!require('./architect-custom-handoff').matches(project))return 'Saved Custom Stack mock-preview evidence is missing or mismatched.';
    return 'Custom Stack development-mock validation does not match the approved revision.';
  }
  return 'The saved approval is incomplete.';
}
function developerAllowed(project) {
  if(project?.techStackId==='custom')return require('./architect-custom-handoff').developerAllowed(project)||require('./shared-architect-handoff').developerAllowed(project);
  const a=project?.techStackApproval;
  return !!(a?.status==='approved'&&a.stackId&&a.stackId===project?.techStackId&&(a.companionId||'')===(project?.techStackCompanionId||'')&&a.sha&&a.approvedBy);
}
function requireDeveloperApproval(project) {
  if(!developerAllowed(project))throw Error('Solution Architect must approve the saved technology stack before developers can use it. '+approvalProblem(project));
  return project.techStackApproval;
}
module.exports={selection,evidence,serverVerified,requireServerVerification,approval,developerAllowed,requireDeveloperApproval,sameSavedRevision,approvalProblem,repositoryVerified,prototypeVerified,requireDualVerification};
