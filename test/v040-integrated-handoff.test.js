'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const base=path.join(__dirname,'..'),h=fs.readFileSync(path.join(base,'test/generated/extension-source.txt'),'utf8'),web=fs.readFileSync(path.join(base,'media/start.js'),'utf8');
const {generate}=require('../src/ux-frontend-code');
const role=require('../src/jira-role-eligibility');
test('frontend generates React TypeScript scaffold with Story and UI/UX provenance',()=>{
 const record={exists:true,status:'approved',key:'TC-392',revisionNumber:2,designFramework:'aia-qi',sourceStoryKey:'TC-390',prototype:{screens:[{name:'Dashboard',purpose:'Display system health',components:['Status card'],interactions:['Filter status']}]}};
 const doc=generate(record,record.sourceStoryKey),names=Object.keys(doc.files);
 assert.equal(names.length,4);assert.ok(names.every(n=>n.startsWith('src/atgv-design/tc-390/')));
 assert.match(doc.files[names.find(n=>n.endsWith('.tsx'))],/TC-392/);assert.match(doc.files[names.find(n=>n.endsWith('.tsx'))],/TC-390/);
});
test('frontend cannot be generated from draft or empty design',()=>{
 assert.throws(()=>generate({status:'review',exists:true,key:'TC-392',prototype:{screens:[]}},'TC-390'),/approved/);
 assert.throws(()=>generate({status:'approved',exists:true,key:'TC-392',prototype:{screens:[]}},'TC-390'),/screens/);
});
test('role task labels protect claim, while legacy unlabeled issues remain eligible',()=>{
 const issue={fields:{project:{key:'TC'},labels:['atgv-role-ux-designer']}};
 assert.equal(role.requireRole(issue,'ux-designer','TC'),'atgv-role-ux-designer');
 assert.throws(()=>role.requireRole(issue,'software-developer','TC'),/another SDLC role/);
 assert.equal(role.roleMatches([], 'software-developer'),true);
 assert.equal(role.storyKey({fields:{parent:{key:'TC-390'}}}),'TC-390');
 assert.equal(role.storyKey({fields:{parent:{key:'TC-120'}}},'Jira parent Story: TC-390'),'TC-390');
});
test('solution architect approval records the saved revision without publishing to GitHub',()=>{
 const start=h.indexOf("case 'architectApproveStack':{"),end=h.indexOf("case 'devCopilotArtifacts':{",start);
 assert.ok(start>=0&&end>start,'Locate the architect approval handler');
 const code=h.slice(start,end);
 assert.match(code,/gate\.approval\(project,repo,actor\)/);
 assert.match(code,/techStackApproval:\{\.\.\.proof,\.\.\.remote\}/);
 assert.match(code,/No GitHub push or merge will occur/);
 assert.doesNotMatch(code,/publishApprovedStack|remotePushed!==true/);
});
test('UI/UX approval saves the reviewed revision for Developer Pre-development',()=>{
 assert.equal([...h.matchAll(/<button\b[^>]*\bid="uxApproveDesign"[^>]*>Approve UI\/UX<\/button>/g)].length,1);
 assert.ok(!/id="ux(?:Generate|Publish)Frontend"/.test(h),'Legacy frontend controls must stay retired');
 assert.ok(!/send\('ux(?:Generate|Publish)Frontend'/.test(web),'Legacy frontend commands must stay retired');
 assert.ok(!/case 'uxPublishFrontend':/.test(h),'The retired publication command must stay unavailable');

 const click=web.indexOf("$('uxApproveDesign').addEventListener('click'");
 const nextClick=web.indexOf("$('uxRejectDesign').addEventListener('click'",click);
 assert.ok(click>=0&&nextClick>click,'Locate the UI/UX approval click handler');
 assert.match(web.slice(click,nextClick),/send\('uxPipelineDecide',\{key:uxSelectedKey,decision:'approved',expectedRevision:uxPipeline\.revision\}\)/);

 const start=h.indexOf("case 'uxPipelineDecide':{");
 const end=h.indexOf("case 'uxPipelineDelete':{",start);
 assert.ok(start>=0&&end>start,'Locate the UI/UX review handler');
 const review=h.slice(start,end);
 const revisionGuard=review.indexOf("if(current.revision!==String(msg.expectedRevision||''))throw");
 const recordDecision=review.indexOf('const result=await uxDesignPipeline.decide(aiRoot(),key,decision,msg.expectedRevision,');
 const savePrototype=review.indexOf("await require('./project-predevelopment-output').savePrototype(aiRoot(),result);");
 assert.ok(revisionGuard>=0&&recordDecision>revisionGuard&&savePrototype>recordDecision,'Verify the revision, record the decision, then save the reviewed prototype');
 assert.match(review,/if\(decision==='approved'\)\{\s*if\(result\.sourceBrId\)\{\s*try\{await sharedUXStore\(projectId,config,token\)\.write\(shared\.binding\(roleRegister,result\.sourceBrId\),shared\.payload\(result,/);
 assert.match(review,/type:'uxPipelineLoaded',projectId:activeProject\.id,key,value:result,reviewed:true/);
 assert.doesNotMatch(review,/publishDesign\(/);

 const previewStart=h.indexOf('async function runDeveloperDraftPreview(');
 const previewEnd=h.indexOf('async function runDeveloperBrAutomation(',previewStart);
 assert.ok(previewStart>=0&&previewEnd>previewStart,'Locate Developer Pre-development');
 const preview=h.slice(previewStart,previewEnd);
 assert.match(preview,/draft\.requireApprovedHandoff\(handoff\)/);
 assert.match(preview,/preOutput\.begin\(outputRoot,brId,br\.approvedRevision,handoff,/);
 assert.match(preview,/sharedUi\.prepare\(run\.worktree,handoff,frontendRoots,output\.sources\)/);
});
