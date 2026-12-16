'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {store,run}=require('../src/ba-epic-drafts'),rubric=require('../src/ba-grilling-rubric'),structure=require('../src/ba-grilling-structure');
test('FSD sections use exact selected-source boundaries and independent scores',()=>{
 const source={id:'fsd',label:'Billing FSD',text:'Introduction\nCapture New Address\nForm fields\nApproval and Finance Sync\nHandoff rules'};
 const s=structure.components({isFsd:true,headings:['Approval and Finance Sync','Capture New Address']},source);
 assert.equal(s.components.length,2);assert.equal(s.components[0].text,'Capture New Address\nForm fields');
 assert.throws(()=>structure.components({isFsd:true,headings:['Invented heading']},source),/absent or ambiguous/);
 assert.equal(structure.compare({sourceId:'fsd',index:56},[{sourceId:'story',index:40}],rubric.rollupGap).length,1);
 assert.equal(structure.compare({sourceId:'fsd',index:55},[{sourceId:'story',index:40}],rubric.rollupGap).length,0);
});
test('multiple documents are stored individually; unchecked text never reaches model; partial answers resume',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-grill-docs-'));
 try{
  const files=['FSD.txt','Support.txt','Unchecked.txt'].map(name=>({scheme:'file',fsPath:path.join(root,name)}));
  await fs.writeFile(files[0].fsPath,'FSD\nCapture New Address\nForm fields\nApproval and Finance Sync\nHandoff rules');
  await fs.writeFile(files[1].fsPath,'Supporting evidence');
  await fs.writeFile(files[2].fsPath,'UNSELECTED_SECRET_92713');
  const st=store({root,projectId:'demo',site:'https://example.atlassian.net',projectKey:'TC',actor:'ba'});
  let d=await st.createDocuments(files);
  const selected=d.items.slice(0,2).map(x=>x.id);
  const raw={dimensions:rubric.DIMENSIONS.map(([name])=>({name,score:2,rationale:'Fixture evidence'})),confidence:'Medium',risks:[],assumptions:[],questions:[],dependencies:[],nextStep:'Review evidence'};
  const prompts=[];
  const ai=async p=>{prompts.push(p);assert.doesNotMatch(p,/UNSELECTED_SECRET_92713/);
   if(p.startsWith('Assess ONLY'))return JSON.stringify(raw);
   if(p.startsWith('Classify the selected'))return JSON.stringify(p.includes('Capture New Address')?{isFsd:true,headings:['Capture New Address','Approval and Finance Sync']}:{isFsd:false,headings:[]});
   return JSON.stringify({questions:[{decisionKey:'approver',sourceIds:[selected[0]],severity:'Critical',checks:['actorsAndRules'],question:'Who approves?',why:'Missing approval role',impact:'Cannot test authorization',recommendation:'Confirm role',tradeoff:'Clarification takes time'}]});
  };
  const ui={runProgress:async(_t,_s,fn)=>fn({signal:new AbortController().signal,progress:{report(){}}}),guided:async step=>{
   if(step.kind==='sources'){assert.equal(step.items.filter(x=>x.selected).length,0);return {action:'start',selectedIds:selected};}
   assert.equal(step.kind,'governed-questions');return {action:'pause',answers:['Manager']};
  }};
  await run({record:d,store:st,ui,ai});d=await st.read(d.id);
  assert.equal(d.stage,'answers');assert.deepEqual(d.answers,['Manager']);assert.equal(d.assessments.length,4);
  assert.equal(d.assessments.filter(a=>!a.parentId).length,2);assert.ok(prompts.length>=7);
  assert.equal((await st.list())[0].sourceType,'documents');
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
