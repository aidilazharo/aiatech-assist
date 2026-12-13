'use strict';
const names=['pre','initial','full'];
const sha=value=>/^[a-f0-9]{40}$/.test(String(value||''));
function presentation(receipt,failure){
 const versions={...(receipt?.previewVersions||{})};
 // Successful local publication can be presented immediately, before refresh.
 if(receipt?.stage==='pre'&&sha(receipt.commit)&&!versions.pre)versions.pre=receipt.commit;
 if(receipt?.stage==='initial'&&receipt.testsRun&&!receipt.requiresRevalidation&&sha(receipt.commit)&&!versions.initial)versions.initial=receipt.commit;
 if(receipt?.stage==='full'&&receipt.pr&&receipt.testsRun&&sha(receipt.mergeSha)&&!versions.full)versions.full=receipt.mergeSha;
 const failedStage=names.includes(failure?.stage)?failure.stage:'';
 const limit=failedStage?names.indexOf(failedStage):names.length;
 const previewStage=names.slice(0,limit).reverse().find(name=>sha(versions[name]))||'';
 const finished=!failedStage&&receipt?.stage==='full'&&!!receipt.pr&&receipt.testsRun===true;
 const nextStage=failedStage||(receipt?.stage==='full'?'full':receipt?.stage==='initial'?(receipt.testsRun?'full':'initial'):receipt?.stage==='pre'?'initial':'pre');
 return {previewVersions:versions,previewStage,previewCommit:previewStage?versions[previewStage]:'',failedStage,failureReason:failedStage?String(failure.reason||'Development interrupted; restart this stage.').slice(0,4000):'',nextStage,finished};
}
module.exports={presentation};
