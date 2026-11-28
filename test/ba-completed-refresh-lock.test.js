'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const host=fs.readFileSync(path.join(__dirname,'../src/lib/runtime/extension-runtime.js'),'utf8');
const ui=fs.readFileSync(path.join(__dirname,'../media/ba-automatic-ui.js'),'utf8');
const segment=(s,a,b)=>s.slice(s.indexOf(a),s.indexOf(b,s.indexOf(a)));
const complete=new Function('brWorkflow','baAutomatic',segment(host,'function baPublicationComplete(','async function postBAPreparation(')+';return baPublicationComplete;')({plan:r=>r.planned||[]},{hasQualityFinding:(r,br)=>!!br.finding});
const locked=new Function(segment(ui,' function publishedArtifactsLocked(',' function currentJiraPreview(')+';return publishedArtifactsLocked;')();
const fixture=()=>({revision:'r',sourceDocuments:[{digest:'d'}],mappingCompleted:{digests:['d']},discoveryRevision:'d1',reviewRevision:'d1',discoveryAnswers:Object.fromEntries(Array.from({length:12},(_,i)=>['q'+i,'answer'])),brs:[{id:'BR-1',status:'approved',approvedContent:{title:'Requirement'}}],synced:{'BR-1':{key:'TC-1'}},pending:{}});
test('completed publication locks Refresh on the exact saved revision',()=>{
 const register=fixture();assert.equal(complete(register),true);
 const session={projectId:'p',phase:'published',publishedRevision:'r'};
 assert.equal(locked(session,register,'p'),true);
 assert.equal(locked(session,{...register,revision:'edited'},'p'),false);
 assert.equal(locked(session,register,'other'),false);
});
test('incomplete work, source changes and edited BRs remain refreshable',()=>{
 const r=fixture();
 for(const changed of [{...r,planned:[{action:'create'}]},{...r,pending:{x:{}}},{...r,baPendingReopen:{rows:[]}},{...r,sourceDocuments:[...r.sourceDocuments,{digest:'new'}]},{...r,reviewRevision:''},{...r,brs:[{...r.brs[0],status:'draft'}]},{...r,brs:[{...r.brs[0],needsRefresh:true}]},{...r,brs:[{...r.brs[0],finding:true}]},{...r,synced:{}}])assert.equal(complete(changed),false);
});
test('host guards both reopening the workspace and manual refresh',()=>{
 assert.match(segment(host,"case 'baPreparationState':","case 'baAutoResolveAttention':"),/if\(baPublicationComplete\(register\)\)/);
 assert.match(segment(host,"case 'baRefreshArtifacts':","case 'baStopPreparation':"),/if\(baPublicationComplete\(register\)\)/);
 assert.match(ui,/refresh\.disabled=.*\|\|publicationComplete;/);
});
