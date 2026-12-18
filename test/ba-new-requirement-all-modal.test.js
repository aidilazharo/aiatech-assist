'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
test('New Requirement has no native Quick Pick, input, warning or information prompts',()=>{
 const s=fs.readFileSync(path.join(__dirname,'../src/ba-new-requirement-ui.js'),'utf8');
 assert.doesNotMatch(s,/showQuickPick|showInputBox|showWarningMessage|showInformationMessage/);
 for(const kind of ['questions','draft','destination','evidence','confirm','result'])assert.ok(s.includes("kind:'"+kind+"'"),kind);
 assert.match(s,/if\(confirmed!=='Confirm and Publish'\)return/);
 assert.match(s,/core\.createEvidencePlan/);
});

test('the fallback review delivers eleven questions in batches of five, five and one',async()=>{
 const {openNewRequirement}=require('../src/ba-new-requirement-ui');
 const root=await fs.promises.mkdtemp(path.join(require('node:os').tmpdir(),'atgv-fallback-batch-'));
 try{
  const source={id:'TC-1',reference:'TC-1',sourceType:'jira',status:'ready',text:'Business process for approvals.',type:'Epic'};
  const questions=Array.from({length:11},(_,i)=>({sourceId:source.id,question:'Business question '+i+'?'}));
  const rounds=[];
  await openNewRequirement({root,vscode:{window:{},ProgressLocation:{}},chooseSource:async()=>({id:'jira',url:'https://example.atlassian.net/browse/TC-1'}),
   getJira:async()=>({importEpic:async()=>({items:[source]})}),reviewSources:async()=>({action:'start',selectedIds:[source.id]}),
   runProgress:async(_title,_section,run)=>run(),ai:async prompt=>{
    if(!prompt.startsWith('Generate an editable'))return JSON.stringify({questions});
    const evidence=JSON.parse(prompt.slice(prompt.indexOf('JSON:\n')+6));
    assert.deepEqual(evidence.answers.map(q=>q.answer),questions.map((_,i)=>'Answer '+i));
    return '# Draft';
   },requirementStep:async step=>{
    if(step.kind!=='questions')return undefined;
    rounds.push([step.questions.length,step.confirm]);
    return step.questions.map(q=>q.question.replace('Business question ','Answer ').replace('?',''));
   }});
  assert.deepEqual(rounds,[[5,'Continue Grilling'],[5,'Continue Grilling'],[1,'Complete Grill & Continue']]);
 }finally{await fs.promises.rm(root,{recursive:true,force:true});}
});
