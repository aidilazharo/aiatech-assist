'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {QUESTIONS}=require('../src/ba-discovery');
const {publicationIssues}=require('../src/ba-automatic-workflow');
const ui=fs.readFileSync(require.resolve('../media/ba-automatic-ui.js'),'utf8');
const first=ui.indexOf(' function currentJiraPreview('),last=ui.indexOf(' // Percentages describe verified section evidence',first);
const build=new Function('state','activeId','brState','busy','baBusyTask','requirements',ui.slice(first,last)+'\nreturn canPublishPrepared;');
function register(mappingCompleted){return {revision:'r',sourceDocuments:[{digest:'a'},{digest:'b'}],mappingCompleted,discoveryRevision:'d',reviewRevision:'d',discoveryAnswers:Object.fromEntries(QUESTIONS.map(([k])=>[k,'Answer'])),brs:[{id:'BR-001',status:'draft'}]};}
const sourceBlocked=r=>publicationIssues({...r,brs:[]}).some(issue=>issue.startsWith('Business Documents:'));
const uiReady=r=>build({projectId:'p',preview:{revision:'r',conflicts:[],reopenSkipped:[{key:'TC-1'}]}},'p',r,()=>false,false,()=>r.brs)('ready',false);
test('upload snapshot cannot stand in for partial mapping evidence',()=>{
 const r=register({digests:['a'],sourceDigests:['a','b']});assert.equal(sourceBlocked(r),true);assert.equal(uiReady(r),false);
 r.mappingCompleted.digests=[];assert.equal(sourceBlocked(r),true);assert.equal(uiReady(r),false);
});
test('all mapped sources permit preparation and retain Jira transition warning behavior',()=>{
 const r=register({digests:['a','b'],sourceDigests:['a','b']});assert.equal(sourceBlocked(r),false);assert.equal(uiReady(r),true);
 r.sourceDocuments.push({digest:'c'});assert.equal(sourceBlocked(r),true);assert.equal(uiReady(r),false);
});
test('legacy mapping snapshots remain compatible; malformed explicit coverage is rejected',()=>{
 const r=register({sourceDigests:['a','b']});assert.equal(sourceBlocked(r),false);assert.equal(uiReady(r),true);
 r.mappingCompleted.digests='ab';assert.equal(sourceBlocked(r),true);assert.equal(uiReady(r),false);
});
test('all BA source progress and publication checks prefer the mapped subset',()=>{
 assert.equal((ui.match(/mappingCompleted\?\.sourceDigests\|\|/g)||[]).length,0);
 assert.equal((ui.match(/new Set\(Array\.isArray\([^)]*mappingCompleted\?\.digests\?\?/g)||[]).length,4);
});
