'use strict';
// A baseline-only failure has not created locked RED criteria. Accept changed
// hashes ONLY when they match a newer completed draft for the exact same scope.
// Never overwrite files or treat a refreshed checkpoint as a passing test.
function canReconcile({record,draft,actual,different,isTestPath}){
 if(!record||!draft||!actual?.files||!Array.isArray(different)||!different.length)return false;
 if(record.preflightCheckpoint!==true||record.setupComplete===true||record.steps?.baseline===true||(record.criteria||[]).length||(record.testFiles||[]).length)return false;
 if(!draft.initial||draft.preDevelopment||draft.partialPreview||draft.status!=='untested-preview'||!draft.checkpoint?.files)return false;
 for(const key of ['projectId','brId','revision','approvalSha','baseSha','worktree'])if(!record[key]||record[key]!==draft[key])return false;
 if(!record.repositorySource?.sha||record.repositorySource.sha!==draft.repositorySource?.sha)return false;
 if(!record.designSourceFingerprint||record.designSourceFingerprint!==draft.designSourceFingerprint)return false;
 if(!(Date.parse(draft.checkpoint.at)>Date.parse(record.checkpoint?.at)))return false;
 return different.every(file=>!isTestPath(file)&&Object.hasOwn(draft.checkpoint.files,file)&&draft.checkpoint.files[file]===actual.files[file]);
}
module.exports={canReconcile};
