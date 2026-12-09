'use strict';
// Completed refers to generated design artifacts, not designer approval or Jira closure.
function status(record,row,referenceHash){
 if(!record?.exists||record.status==='rejected')return 'Ready';
 if(!['review','approved'].includes(record.status)||record.sourceBrId!==row.brId||record.sourceBRHashScope!=='br-v1'||record.sourceBRHash!==row.hash||String(record.designReferenceHash||'')!==String(referenceHash||'')||!record.flow?.nodes?.length||!record.prototype?.screens?.length||!record.wireframeRevision||!record.mockupRevision||!record.handoff)return 'Error';
 return 'Completed';
}
module.exports={status};