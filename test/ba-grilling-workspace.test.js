'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {workspaceEvidence}=require('../src/ba-epic-drafts');
const g=require('../src/ba-grilling-decisions');
test('workspace evidence preserves selected sources, pending decisions, readiness, draft and publication without raw unchecked content',()=>{
 const q=g.questions({questions:[{decisionKey:'approval',sourceIds:['APP-11'],severity:'Critical',checks:['actorsAndRules'],question:'Who approves?',why:'Unspecified role',impact:'Authorization cannot be tested',recommendation:'Verify role',tradeoff:'Time to clarify'}]},[{id:'APP-11',reference:'APP-11'}]);
 const checks=g.emptyChecks(),decisions=g.decisions(q,['Not yet decided'],[],[]);
 const reviewEvidence=g.summary(decisions,checks);
 const d={sourceType:'jira',stage:'complete',revision:7,reviewVersion:1,items:[{id:'APP-11',summary:'Selected',status:'ready',text:'Selected text'},{id:'APP-13',summary:'Unchecked',status:'ready',text:'UNCHECKED_PRIVATE_MARKER'}],selectedIds:['APP-11'],questions:q,answers:['Not yet decided'],checks,reviewEvidence,draft:'Reviewed requirement',publication:{epic:{key:'EPIC-100'},complete:true,journal:{files:{snapshot:{name:'review.md',status:'attached',attachmentId:'1'}}}}};
 const e=workspaceEvidence(d);
 assert.equal(e.sources.filter(s=>s.selected).length,1);
 assert.deepEqual(e.decisions,[]);
 assert.deepEqual(e.jiraBAQuestions.map(q=>q.question),['Who approves?']);
 assert.equal(reviewEvidence.decisions[0].status,'Pending');
 assert.equal(e.readiness.recommendFinish,false);
 assert.equal(e.draft,'Reviewed requirement');
 assert.equal(e.publication.key,'EPIC-100');
 assert.equal(e.publication.files[0].attachmentId,'1');
 assert.doesNotMatch(JSON.stringify(e),/UNCHECKED_PRIVATE_MARKER/);
});
test('guided BR workspace uses six expandable sections without separate dialogs',()=>{
 const ui=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
 for(const name of ['Business Documents / Jira Sources','Complexity Assessment','Grill Questions and Decisions','Readiness Assessment','Generated Business Requirements','Jira Publication'])assert.ok(ui.includes(name),name);
 assert.match(ui,/detail\.dataset\.brGrillingSection=key/);
 assert.match(ui,/expandedGrillingSections\.has\(key\)/);
 assert.match(ui,/const body=bodies\[activeSection\]/);
});

test('full BR hides manual discovery and keeps Grill, review, readiness and Jira publication visible',()=>{
 const ui=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
 for(const name of ['Complexity Assessment','Grill Questions and Decisions','AI Review and Source Mapping','Readiness Assessment','Generated Requirements','Jira Work Items','Jira Publication'])assert.ok(ui.includes('section(\''+name+'\''),name);
 assert.doesNotMatch(ui,/hostRequirementFullWorkflow/);
 assert.match(ui,/manualPublish:true/);
 assert.match(ui,/Document attachment review/);
});

test('full BR source bundle includes only selected verified source references',()=>{
 const {fullBRBundle}=require('../src/ba-epic-drafts');
 for(const sourceType of ['documents','jira']){
  const d={fullBR:true,stage:'questions',sourceType,epicKey:'APP-1',selectedIds:['one'],items:[{id:'one',reference:'Selected source',sourceType,status:'ready',text:'Selected business rules'},{id:'two',reference:'Unchecked',sourceType,status:'ready',text:'UNCHECKED_PRIVATE_MARKER'}]};
  const bundle=fullBRBundle(d);assert.match(bundle.bytes.toString(),/Selected business rules/);assert.doesNotMatch(bundle.bytes.toString(),/UNCHECKED_PRIVATE_MARKER/);assert.match(bundle.checksum,/^[a-f0-9]{64}$/);
  assert.throws(()=>fullBRBundle({...d,selectedIds:['missing']}),/Selected source/);
 }
});

test('guided and full BR stage headers display centered progress and professional statuses',()=>{
 const ui=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
 assert.doesNotMatch(ui,/section\('Grill UI'|current\?'Current step'|\?'Earlier step':'Upcoming'/);
 assert.match(ui,/detail\.dataset\.brProgressSection=key/);assert.match(ui,/el\('progress',undefined,heading,'atgv-independent-section-progress'\)/);
 assert.match(ui,/function brProgressSection/);assert.match(ui,/Awaiting Approval/);assert.match(ui,/Awaiting Input/);
 assert.match(ui,/if\(!root\.querySelector\('\[data-br-progress-section\]'\)\)/);
});

test('BR source mapping stays automatic without a manual Discovery section',()=>{
 const ui=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
 assert.ok(!ui.includes("section('Discovery','12 questions'"));
 assert.ok(!ui.includes("['discovery','Discovery — 12 Questions']"));
 assert.ok(!ui.includes('else if(discoverySave)return'));
 assert.ok(ui.includes("if(w.writable&&w.autoMap&&get('map'))sendAnswer(get('map').index)"));
 assert.ok(ui.includes("if(/Mapping source|Preparing source document/i.test(text))return 'ai-review'"));
});

test('BR progress routes explicit phase keys and legacy Grill assessment messages correctly',()=>{
 const ui=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
 const start=ui.indexOf('function brProgressSection('),end=ui.indexOf('function paintIndependentBRProgress(',start);
 const vm=require('node:vm');const route=vm.runInNewContext(ui.slice(start,end)+';brProgressSection');
 assert.equal(route({title:'Assessing remaining Grill information',message:'Checking remaining information (1/3)',section:0},false),'grill');
 assert.equal(route({title:'Preparing BR locally, then synchronizing',message:'2/4 BRs ready',sectionKey:'ai-review'},false),'ai-review');
 assert.equal(route({title:'Preparing BR locally, then synchronizing',message:'2/4 BRs ready',sectionKey:'draft'},false),'draft');
 assert.equal(route({title:'Checking saved discovery locally',sectionKey:'readiness'},false),'readiness');
 assert.equal(route({title:'Checking live Jira permissions',sectionKey:'jira-items'},false),'jira-items');
 assert.ok(ui.includes("w.reviewConfirmed?'ready':'not-started',w.reviewConfirmed?100:0"));
 assert.ok(ui.includes("done?'completed':record?'awaiting-input':'not-started'"));
});

test('ready sections collapse and prepared completion history awaits publication without claiming Jira verification',()=>{
 const ui=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
 assert.ok(ui.includes("if(['ready','completed'].includes(state)&&detail.dataset.status!==state)detail.open=false"));
 assert.ok(!ui.includes("source.closest('details').open=true"));
 assert.ok(!ui.includes("jira.closest('details').open=true"));
 assert.ok(ui.includes("w.canPublish||w.planPrepared||w.journalExists?'awaiting-approval':'not-started'"));
 assert.ok(ui.includes("publish.classList.add('atgv-br-publish-button')"));
 assert.ok(ui.includes("const idleNote=w.canPublish&&!w.publicationComplete"));
});

test('publication combines verified completion with approval and Grill count stays inside the panel',()=>{
 const ui=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
 const css=fs.readFileSync(path.join(__dirname,'../media/atgv-consistency.css'),'utf8');
 assert.ok(!ui.includes("section('Completed requirements'"));
 assert.ok(!ui.includes("['completed','Completed Requirements']"));
 assert.equal((ui.match(/section\('Jira Publication'/g)||[]).length,1);
 assert.ok(ui.includes("el('strong','Completed Requirements',publishBody)"));
 assert.ok(ui.includes("requirements verified in Jira.',publishBody"));
 assert.ok(ui.includes("section('Grill Questions and Decisions','',done?"));
 assert.ok(ui.includes("answered+' of '+total+' questions answered'"));
 assert.ok(css.includes('width:156px;min-width:156px;max-width:156px'));
 assert.ok(css.includes('42px 156px!important'));
});

test('Grill controls require a separate impact preview before confirm and keep unanswered warnings red',()=>{
 const ui=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
 const start=ui.indexOf("}else if(step.kind==='governed-questions'){"),end=ui.indexOf("}else if(step.kind==='governed-readiness'){",start);
 const section=ui.slice(start,end);
 for(const label of ['Verify answers','Save review depth','Save and revise sources','Review depth'])assert.ok(!section.includes(label),label);
 assert.match(section,/Continue Grilling/);assert.match(section,/Confirm Grilling/);assert.match(section,/for\(const i of indices\)/);assert.match(section,/batchAnswers\(\)\.every\(a=>!atgvGrillUnanswered\(a\)\)/);
 const helperStart=ui.indexOf('function atgvGrillUnanswered('),helperEnd=ui.indexOf('function atgvGrillChoices(',helperStart);
 const vm=require('node:vm'),element=()=>({style:{},children:[],append(...items){this.children.push(...items);},appendChild(item){this.children.push(item);},setAttribute(){},addEventListener(_name,fn){this.click=fn;}});
 const helpers=vm.runInNewContext(ui.slice(helperStart,helperEnd)+';({atgvGrillUnanswered,atgvGrillFinishAction,atgvGrillImpactNotice,atgvSetGrillNotice,atgvGrillPreviewMatches})',{document:{createElement:element},ATGVGrillText:require('../media/atgv-grill-text')});
 const btn=element();let previews=0,confirms=0,preview=null,answers=[''];helpers.atgvGrillFinishAction(btn,()=>helpers.atgvGrillPreviewMatches(preview,answers),()=>previews++,()=>confirms++);
 btn.click();assert.equal(previews,1);assert.equal(confirms,0);preview={answers:[''],impacts:[]};btn.click();assert.equal(confirms,1);
 answers=['New answer'];btn.click();assert.equal(previews,2);assert.equal(confirms,1);
 const row=element(),notice=helpers.atgvGrillImpactNotice(row,{scope:'Navigation menu scope not determined.',delivery:'MVP1a menu sign-off remains pending.',implementation:'Route registration and disabled control behavior cannot be finalized.',validation:'QA cannot verify hidden versus disabled menus.'});
 assert.equal(notice.hidden,true);helpers.atgvSetGrillNotice(notice,true);assert.equal(notice.hidden,false);assert.match(notice.style.color,/errorForeground/);
 assert.equal(notice.children.length,2);assert.equal(notice.children[0].textContent,'Project and development impact');
 assert.match(notice.children[1].textContent,/Navigation menu scope not determined.*sign-off.*Route registration.*QA cannot verify/);
 assert.equal(helpers.atgvGrillImpactNotice(row,undefined).children.length,0);
 for(const answer of ['','Pending','Skipped','TBD','Not yet decided'])assert.equal(helpers.atgvGrillUnanswered(answer),true);
 assert.equal(helpers.atgvGrillUnanswered('Manager approves'),false);
});

test('Continue Grilling shares the secondary button style in each ATGV workspace',()=>{
 const ui=require('node:fs').readFileSync(require('node:path').join(__dirname,'../media/start.js'),'utf8');
 const lines=ui.split('\n').filter(line=>/primary\('Continue Grilling'|el\('button','Continue Grilling'|step.confirm==='Continue Grilling'|requirementStep\?\.confirm==='Continue Grilling'/.test(line));
 assert.equal(lines.length,5);
 for(const line of lines)assert.match(line,/'secondary'/);
});

test('Jira handoff renders pending approval distinctly from verified publication',()=>{
 const ui=require('node:fs').readFileSync(require('node:path').join(__dirname,'../media/start.js'),'utf8');
 const start=ui.indexOf('function atgvRenderBAJiraHandoff('),end=ui.indexOf('function atgvGrillUnanswered(',start);
 const element=()=>({children:[],append(...items){this.children.push(...items);}});
 const render=require('node:vm').runInNewContext(ui.slice(start,end)+';atgvRenderBAJiraHandoff',{document:{createElement:element},ATGVGrillText:require('../media/atgv-grill-text')});
 const pending=element(),published=element(),questions=[{question:'Who approves &ldquo;Healthcare&rdquo;?'}];
 render(pending,questions,false);render(published,questions,true,'BR-1');
 assert.match(pending.children[1].textContent,/Nothing is sent before Approved and Publish/);
 assert.match(published.children[1].textContent,/Published.* BR-1/);
 assert.equal(pending.children[2].children[0].textContent,'Who approves “Healthcare”?');
});

test('each Jira item renders editable sections and collects only saved changed items',()=>{
 const ui=require('node:fs').readFileSync(require('node:path').join(__dirname,'../media/start.js'),'utf8');
 const start=ui.indexOf('function atgvRenderEditableJiraPreview('),end=ui.indexOf('function atgvRenderBAJiraHandoff(',start);
 const element=()=>({children:[],events:{},style:{},append(...items){this.children.push(...items);},setAttribute(){},addEventListener(name,fn){this.events[name]=fn;}});
 const render=require('node:vm').runInNewContext(ui.slice(start,end)+';atgvRenderEditableJiraPreview');
 const el=(tag,text,parent)=>{const e=Object.assign(element(),{tag,text});parent.append(e);return e;};
 const first={path:'r',kind:'Epic',summary:'First',description:'Initial',acceptanceCriteria:'Evidence',definitionOfDone:'Check',maxSummary:205,locked:'Outstanding BA questions'};
 const second={...first,kind:'Story',path:'r/child',summary:'Second',locked:''};
 const parent=element(),sent=[],dirty=[];
 render(parent,{editable:true,items:[first,second]},el,x=>sent.push(x),x=>dirty.push(x));
 const sections=parent.children.filter(x=>x.tag==='details');assert.equal(sections.length,2);
 const fields=sections[0].children[1].children.filter(x=>x.tag==='label');
 assert.deepEqual(fields.map(x=>x.children[0].text),['Summary','Description','Acceptance criteria','Definition of done']);
 const save=parent.children.find(x=>x.tag==='button');assert.equal(save.disabled,true);
 fields[1].children[1].value='New description';parent.events.input();
 assert.equal(dirty.at(-1),true);assert.equal(save.disabled,false);assert.deepEqual(sent,[]);
 save.events.click();assert.equal(JSON.stringify(sent[0]),JSON.stringify([{path:'r',summary:'First',description:'New description',acceptanceCriteria:'Evidence',definitionOfDone:'Check'}]));
 const readonly=element();render(readonly,{editable:false,items:[first]},el,null,()=>{});
 assert.equal(readonly.children.some(x=>x.tag==='button'),false);
});
