'use strict';
// Read only. Never provision branches, mutate local workflow records, or invoke AI.
async function read({manager,scope,hash}){
 for(const branch of [scope.brId,'development']){
  const sha=await manager.read(branch);if(!sha)continue;
  const saved=await manager.readDesign(scope.brId,sha);if(!saved)continue;
  const value=saved.value;
  if(saved.revision!==sha||value?.schema!==1||value.brId!==scope.brId||value.key!==scope.key||String(value.issueId)!==String(scope.issueId)||value.status!=='approved'||value.sourceBRHash!==hash||!Number.isSafeInteger(value.revisionNumber)||value.revisionNumber<1||!value.reviewedAt)throw Error('Saved Git design does not match the current approved BR. No design was regenerated.');
  const screens=value.prototype?.screens;
  if(!Array.isArray(screens)||!screens.length||screens.length>12||screens.some(s=>typeof s?.name!=='string'||!s.name||!Array.isArray(s.components)||!Array.isArray(s.interactions))||!Array.isArray(value.flow?.nodes)||!Array.isArray(value.flow?.edges)||!Array.isArray(value.handoff?.screenNames))throw Error('Saved Git design is incomplete. No design was regenerated.');
  for(const screen of screens)if(Object.hasOwn(screen,'visualContract'))require('./ux-screen-contract').validate(screen.visualContract,screen);
  require('./ux-approved-snapshot').validateRecord(value);
  const record={...value,exists:true,sourceBrId:scope.brId,revision:sha,branchReadOnly:true,gitBranch:branch,gitSha:sha};
  const previews={};for(const kind of ['wireframe','mockup'])previews[kind]={key:scope.key,kind,exists:true,previews:require('./ux-design-visual').renderScreens({screens},kind,scope.key,null)};
  return {record,previews};
 }
 return null;
}
module.exports={read};
