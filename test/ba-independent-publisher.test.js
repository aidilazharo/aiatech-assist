'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {complete,completedRequirements,publish,retryPublication,retryable}=require('../src/ba-independent-publisher');
test('requirements are completed only after every descendant is confirmed',()=>{
 const s={requirements:[{id:'r',title:'Login'}],publicationJournal:{assignments:[{root:'r',brId:'BR-001'}],items:[{path:'r',status:'confirmed',key:'P-1'},{path:'r/t',status:'pending'}]}};
 assert.equal(complete(s),false);assert.deepEqual(completedRequirements(s),[]);
 s.publicationJournal.items[1].status='confirmed';
 assert.equal(complete(s),true);assert.deepEqual(completedRequirements(s),[{id:'BR-001',title:'Login',key:'P-1'}]);
});
test('automatic publication cannot run for a different owner',async()=>{
 await assert.rejects(publish({row:{state:{ownerId:'other'}},actor:'me',guard:async()=>{}}),/current BR owner/);
});
test('embedded BR exposes preview and requires a manual publish click',()=>{
 const ui=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
 const host=fs.readFileSync(path.join(__dirname,'../src/ba-independent-cycle-workspace.js'),'utf8');
 assert.match(ui,/function atgvIndependentBRSectionsReady\(workflow\)\{return !!workflow;\}/);
 assert.match(ui,/Jira field mapping/);
 assert.doesNotMatch(ui,/w\.autoPublish/);
 assert.match(ui,/publish\.addEventListener\('click',\(\)=>\{if\(!jiraEditsPending\)sendAnswer\(\{index:publishAction\.index,manualPublish:true,binding:w\.jiraPreview\?\.binding\}\)/);
 assert.match(ui,/if\(!w\.publicationComplete\)\{/);
 assert.match(host,/const choice=await pick\(items,s\.title/);
 assert.match(host,/if\(!canPublish\|\|choice\.manualPublish!==true\)break/);
 assert.match(host,/current\.state\.jiraPlan\?\.binding!==approvedBinding/);
 assert.match(host,/if\(unsynced&&!localActions\.includes\(choice\.action\)&&!\[[^\]]*'jira-publish'[^\]]*\]\.includes\(choice\.action\)\)/);
 assert.match(host,/drafts\.approveForPublication\(shown,approvedBinding,[\s\S]*?publisher\.publish\(/);
 assert.match(host,/if\(mode==='pick'&&Number\.isInteger\(msg\.value\)&&\[[^\]]*'jira-publish'[^\]]*\]\.includes\(data\.items\[msg\.value\]\?\.action\)\)return;/);
});

test('transient failures retry automatically but uncertain writes never retry',async()=>{
 let attempts=0;
 const result=await retryPublication({run:async()=>{if(++attempts===1)throw Error('HTTP 503');return 'done';},read:async()=>({state:{}}),delay:async()=>{}});
 assert.equal(result,'done');assert.equal(attempts,2);
 attempts=0;
 await assert.rejects(retryPublication({run:async()=>{attempts++;throw Error('HTTP 503');},read:async()=>({state:{publicationJournal:{items:[{status:'in-flight'}]}}}),delay:async()=>{}}),/503/);
 assert.equal(attempts,1);assert.equal(retryable(Error('Shared BR number ledger not provisioned in this space.')),false);
});
test('BA omits empty publication notice and generated requirement count',()=>{
 const ui=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
 assert.doesNotMatch(ui,/No published Business Requirements\./);
 assert.match(ui,/section\('Generated Requirements','',/);
 assert.match(ui,/w\.publicationBlocked\?'blocked'/);
});

 test('unresolved checkpoint blocks only its own descendants',()=>{const {blockedByCheckpoint}=require('../src/ba-independent-publisher');const items=[{path:'a',status:'uncertain',parent:null},{path:'a/child',status:'pending',parent:'a'},{path:'b',status:'pending',parent:null}];assert.equal(blockedByCheckpoint(items[0],items,new Map()),true);assert.equal(blockedByCheckpoint(items[1],items,new Map()),true);assert.equal(blockedByCheckpoint(items[2],items,new Map()),false);});
 test('only a direct Jira create rejection permits replay',()=>{const {rejectedCreate}=require('../src/ba-independent-publisher');const err=(status,route)=>Object.assign(Error('HTTP '+status+' from example.atlassian.net '+route+': failure'),{status});assert.equal(rejectedCreate(err(400,'POST /rest/api/3/issue')),true);assert.equal(rejectedCreate(err(404,'GET /rest/api/3/issue/TC-1201')),false);assert.equal(rejectedCreate(err(503,'POST /rest/api/3/issue')),false);});

test('checkpoint CAS conflict retries only the same immutable row and keeps other progress',async()=>{
 const {persistCheckpoint}=require('../src/ba-independent-publisher');
 const journal={actor:'me',projectId:'1',projectKey:'TC',binding:'b',fingerprint:'f',assignments:[],items:[{path:'r',status:'in-flight',attemptId:'attempt-1234567890'},{path:'other',status:'pending'}]};
 const row={pageId:'1',revision:1,state:{ownerId:'me',publicationJournal:journal}};
 const fresh=structuredClone(row);fresh.revision=2;fresh.state.publicationJournal.items[1].status='confirmed';
 let calls=0;
 const store={read:async()=>fresh,advancePublicationJournal:async(_id,revision,t)=>{calls++;if(revision===1)throw Error('Confluence version conflict');assert.equal(revision,2);const next=structuredClone(fresh);next.state.publicationJournal.items[0].observedKey=t.observedKey;return next;}};
 const result=await persistCheckpoint({store,row,actor:'me',transition:{action:'record-response',path:'r',attemptId:'attempt-1234567890',observedKey:'TC-1'}});
 assert.equal(calls,2);assert.equal(result.state.publicationJournal.items[0].observedKey,'TC-1');assert.equal(result.state.publicationJournal.items[1].status,'confirmed');
 fresh.state.publicationJournal.items[0].attemptId='another-attempt-123';
 await assert.rejects(persistCheckpoint({store,row,actor:'me',transition:{action:'record-response',path:'r',attemptId:'attempt-1234567890',observedKey:'TC-1'}}),/version conflict/);
});
test('reserved BR search returns exact summary candidates only, not proof of a write',async()=>{
 const {readReservedRootCandidates}=require('../src/ba-independent-jira-preflight');
 const issue=(key,summary)=>({key,fields:{project:{key:'TC',id:'1'},summary}});
 const result=await readReservedRootCandidates({site:'https://example.atlassian.net',auth:{},projectKey:'TC',projectId:'1',brId:'BR-005',summary:'BR-005: Login',request:async(_url,opts)=>{
  assert.match(opts.data.jql,/summary ~/);assert.match(opts.data.jql,/BR-005/);
  return {isLast:true,issues:[issue('TC-1','BR-005: Login'),issue('TC-2','BR-005: Other')]};
 }});
 assert.deepEqual(result,[{key:'TC-1'}]);
});

test('legacy root inventory checks actual labels independently of indexed marker query',async()=>{
 const {scanLegacyRoot}=require('../src/ba-independent-jira-preflight');
 const marker='atgv-'+'a'.repeat(24);
 const issue=(key,summary,labels)=>({key,fields:{project:{key:'TC',id:'1'},issuetype:{id:'2'},summary,labels}});
 const args={site:'https://example.atlassian.net',auth:{},projectKey:'TC',projectId:'1',brId:'BR-005',entry:{parent:null,issueTypeId:'2',marker}};
 const result=await scanLegacyRoot({...args,request:async(_url,opts)=>{assert.doesNotMatch(opts.data.jql,/labels|summary/);return {isLast:true,issues:[issue('TC-1','Edited title',[marker]),issue('TC-2','BR-005: Unmarked',[]),issue('TC-3','BR-0050: Other',[])]};}});
 assert.deepEqual(result,[{key:'TC-1',markerMatch:true},{key:'TC-2',markerMatch:false}]);
 await assert.rejects(scanLegacyRoot({...args,request:async()=>({isLast:false,issues:[]})}),/Incomplete/);
});


test('uploaded approved source labels only the generated BR root',()=>{
 const {publicationLabels}=require('../src/ba-independent-publisher');
 const state={source:{name:'Approved BRD.pdf',digest:'source'},requirements:[{id:'r'}]};
 assert.deepEqual(publicationLabels({kind:'Epic',path:'r',parent:null},state),['atgv-br-approved']);
 assert.deepEqual(publicationLabels({kind:'Epic',path:'other',parent:null},state),[]);
 assert.deepEqual(publicationLabels({kind:'Epic',path:'r',parent:null},{...state,source:null}),[]);
 assert.deepEqual(publicationLabels({kind:'Task',path:'r/t',parent:'r',roleLabel:'atgv-role-ux-designer'},state),['atgv-role-ux-designer']);
});

test('legacy BR preparation stops at preview and publication requires its manual command',()=>{
 const host=fs.readFileSync(path.join(__dirname,'../src/lib/runtime/extension-runtime.js'),'utf8');
 const ui=fs.readFileSync(path.join(__dirname,'../media/ba-automatic-ui.js'),'utf8');
 const preparation=host.slice(host.indexOf('async function runBRPreparation('),host.indexOf('async function runPreparedPublication('));
 assert.ok(preparation.includes('baPreparationRun=null'));
 assert.doesNotMatch(preparation,/runPreparedPublication\(/);
 assert.match(host,/case 'baPublishPrepared':\{\s*await runPreparedPublication\(msg\)/);
 assert.match(ui,/get\('baAutoPublish'\)\.addEventListener\('click'/);
});

test('child recovery scans verified parent/type across pages without relying on the label index',async()=>{
 const {scanLegacyChild}=require('../src/ba-independent-jira-preflight');
 const marker='atgv-'+'b'.repeat(24),entry={parent:'root/F-1',issueTypeId:'3',marker};
 const issue=(key,summary,labels,parent='TC-10')=>({key,fields:{project:{key:'TC',id:'1'},issuetype:{id:'3'},parent:{key:parent},summary,labels}});
 const args={site:'https://example.atlassian.net',auth:{},projectKey:'TC',projectId:'1',parentKey:'TC-10',summary:'BR-013 Story 1',entry};
 const found=await scanLegacyChild({...args,request:async(_url,opts)=>{
  assert.match(opts.data.jql,/parent = "TC-10"/);assert.match(opts.data.jql,/issuetype = 3/);assert.doesNotMatch(opts.data.jql,/labels|summary/);
  return opts.data.nextPageToken?{isLast:true,issues:[issue('TC-13','BR-013 Story 1',[])]}:{isLast:false,nextPageToken:'next',issues:[issue('TC-11','Renamed story',[marker]),issue('TC-12','Unrelated',[])]};
 }});
 assert.deepEqual(found,[{key:'TC-11',markerMatch:true},{key:'TC-13',markerMatch:false}]);
 await assert.rejects(scanLegacyChild({...args,request:async()=>({isLast:true,issues:[issue('TC-11','Story',[marker],'TC-99')]})}),/Unverified child/);
 await assert.rejects(scanLegacyChild({...args,request:async()=>({isLast:false,issues:[]})}),/Incomplete/);
});
test('an uncertain child can only be released by explicit recovery evidence matching its confirmed parent',()=>{
 const {transition}=require('../src/ba-independent-write-journal');
 const marker='atgv-'+'b'.repeat(24),attemptId='attempt-child-12345678',path='root/F-1/S-1';
 const journal={schema:1,actor:'me',projectKey:'TC',assignments:[{root:'root',brId:'BR-013'}],items:[{path:'root/F-1',status:'confirmed',key:'TC-10'},{path,parent:'root/F-1',status:'uncertain',attemptId,marker}]};
 const evidence={authorized:true,actor:'me',attemptId,marker,brId:'BR-013',parentKey:'TC-10'};
 const args={action:'authorize-legacy-retry',path,actor:'me',attemptId};
 assert.throws(()=>transition(journal,{...args,evidence:{...evidence,parentKey:'TC-99'}}),/authorization required/);
 assert.throws(()=>transition(journal,{...args,evidence:{...evidence,authorized:false}}),/authorization required/);
 const result=transition(journal,{...args,evidence});
 assert.equal(result.items[0].status,'confirmed');assert.equal(result.items[1].status,'pending');assert.equal(result.items[1].attemptId,undefined);
 journal.items[1].observedKey='TC-11';
 assert.throws(()=>transition(journal,{...args,evidence}),/authorization required/);
});

test('recovery waits for a successful shared journal read before retrying',async()=>{
 let executions=0,reads=0;
 const value=await retryPublication({run:async()=>{
  if(++executions===1)throw Error('HTTP 503');return 'done';
 },read:async()=>{
  if(++reads===1)throw Error('HTTP 503');return {state:{}};
 },delay:async()=>{}});
 assert.equal(value,'done');assert.equal(executions,2);assert.equal(reads,2);
 executions=0;reads=0;
 await assert.rejects(retryPublication({run:async()=>{executions++;throw Error('HTTP 503');},read:async()=>{
  if(++reads===1)throw Error('HTTP 503');return {state:{publicationJournal:{items:[{status:'uncertain'}]}}};
 },delay:async()=>{}}),/503/);
 assert.equal(executions,1);assert.equal(reads,2);
});
