'use strict';
// An actual current shared designer approval is required, not Jira status,
// a locally generated prototype or a cached UI flag.
function approved(record,{brId,key,issueId,hash}){
 return !!(record&&record.status==='approved'&&record.sourceBrId===brId&&record.brId===brId&&record.key===key&&String(record.issueId)===String(issueId)&&/^[a-f0-9]{64}$/.test(hash||'')&&record.sourceBRHashScope==='br-v1'&&record.sourceBRHash===hash&&record.reviewerId&&record.reviewedAt&&Array.isArray(record.prototype?.screens)&&record.prototype.screens.length>0);
}
function selectable(row,revision){return row?.revision===revision&&row.uxApproved===true;}
module.exports={approved,selectable};
