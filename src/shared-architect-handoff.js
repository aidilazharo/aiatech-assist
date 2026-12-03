'use strict';
// An explicit, portable SA sign-off is separate from the informational STACK flags.
// Never reconstruct local runtime/test evidence or approve an arbitrary checkout.
const path=require('node:path');
const SHA=/^[a-f0-9]{40}$/;
const REPO=/^[A-Za-z0-9-]{1,39}\/[-.A-Za-z0-9_]{1,100}$/;
const REF=/^tech-stack\/custom-v[0-9]+(?:-[a-f0-9]+)?$/;
function normalize(value){
 if(!value||value.schema!==1||value.stackId!=='custom'||value.scope!=='development-mock'||
  !REPO.test(value.repository||'')||!SHA.test(value.sha||'')||!REF.test(value.remoteBranch||'')||
  typeof value.approvedBy!=='string'||!value.approvedBy.trim()||value.approvedBy.length>140||
  typeof value.approvedAt!=='string'||value.approvedAt.length>60||!Number.isFinite(Date.parse(value.approvedAt))||
  !['tested','unverified'].includes(value.testStatus)||!['verified','unverified'].includes(value.previewStatus))
  throw Error('Invalid portable Solution Architect handoff.');
 return {schema:1,stackId:'custom',scope:'development-mock',repository:value.repository.toLowerCase(),sha:value.sha,
  remoteBranch:value.remoteBranch,approvedBy:value.approvedBy,approvedAt:value.approvedAt,
  testStatus:value.testStatus,previewStatus:value.previewStatus};
}
function fromLocal(project,repository){
 const a=project?.techStackApproval;
 if(project?.techStackId!=='custom'||a?.source==='verified-shared-handoff'||!require('./architect-custom-handoff').developerAllowed(project))return null;
 try{return normalize({schema:1,stackId:'custom',scope:a.scope,repository,sha:a.sha,remoteBranch:a.remoteBranch,
  approvedBy:a.approvedBy,approvedAt:a.approvedAt,testStatus:a.testStatus,previewStatus:a.previewStatus});}
 catch{return null;}
}
function fromRecord(record,repository){
 if(!record?.handoff)return null;
 const h=normalize(record.handoff);
 const flags=String(record.status||'').split(',');
 if(record.subject!=='STACK'||record.type!=='technology_stack'||record.title!=='custom'||record.role!=='solution-architect'||
  !flags.includes('approved')||!flags.includes('published')||record.revision!==h.sha||record.actorId!==h.approvedBy||
  !record.id||h.repository!==String(repository||'').toLowerCase())throw Error('Shared Solution Architect handoff identity or repository does not match.');
 return h;
}
function recoveryPatch(project,h,recordId,root){
 if(project.techStackId&&project.techStackId!=='custom')throw Error('Shared Custom Stack approval differs from the locally selected technology stack.');
 if(project.techStackCompanionId)throw Error('Shared Custom Stack approval differs from the locally selected companion stack.');
 const p=project.techStackPrepared;
 if(p?.sha&&(p.sha!==h.sha||p.stackId!=='custom'||!p.root||path.relative(p.root,root)!==''))throw Error('The saved local stack differs from the shared approved revision. No approval was overwritten.');
 const keep=!!(p?.sha===h.sha&&p.branch);
 const prepared=keep?{...p,remotePushed:true}:{stackId:'custom',companionId:'',root,branch:h.remoteBranch,sha:h.sha,remotePushed:true,at:h.approvedAt,previewUrl:''};
 return {...project,techStackId:'custom',techStackCompanionId:'',techStackPrepared:prepared,
  techStackCustomPreview:keep?project.techStackCustomPreview:null,techStackValidation:keep?project.techStackValidation:null,
  techStackServerVerification:keep?project.techStackServerVerification:null,
  techStackApproval:{status:'approved',stackId:'custom',scope:'development-mock',synthetic:true,source:'verified-shared-handoff',
   recordId,repository:h.repository,root:prepared.root,branch:prepared.branch,sha:h.sha,remoteBranch:h.remoteBranch,
   remoteSha:h.sha,remoteVerified:true,approvedBy:h.approvedBy,approvedAt:h.approvedAt,
   testStatus:h.testStatus,previewStatus:h.previewStatus,limitations:['Shared approved committed baseline; local runtime not verified','Synthetic mock development only; no production approval']}};
}
function developerAllowed(project){
 const a=project?.techStackApproval,p=project?.techStackPrepared;
 return !!(project?.techStackId==='custom'&&!(project.techStackCompanionId||'')&&a?.source==='verified-shared-handoff'&&
  a.status==='approved'&&a.scope==='development-mock'&&a.synthetic===true&&a.stackId==='custom'&&a.recordId&&
  REPO.test(a.repository||'')&&a.approvedBy&&a.approvedAt&&p?.stackId==='custom'&&p.root&&path.isAbsolute(p.root)&&p.root===a.root&&
  p.branch&&p.branch===a.branch&&SHA.test(p.sha||'')&&p.sha===a.sha&&a.remoteSha===a.sha&&
  REF.test(a.remoteBranch||'')&&p.remotePushed===true&&a.remoteVerified===true);
}
module.exports={normalize,fromLocal,fromRecord,recoveryPatch,developerAllowed};
