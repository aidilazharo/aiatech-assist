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
test('embedded BR expands sections only after verified publication and dispatches publication automatically',()=>{
 const ui=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
 assert.match(ui,/function atgvIndependentBRSectionsReady\(workflow\)\{return workflow\?\.publicationComplete===true;\}/);
 assert.match(ui,/w\.autoPublish&&get\('jira-publish'\)/);
 assert.match(ui,/Jira field mapping/);
});

test('automatic publication footer is never a manual Jira create trigger',()=>{
 const ui=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
 assert.doesNotMatch(ui,/action\('jira-publish',actions,true\)/);
 assert.match(ui,/const publish=el\('button',w\.publicationComplete\?'Approved and Published':'Approved and Publish',actions\);publish\.type='button';publish\.disabled=true/);
 assert.match(ui,/w\.autoPublish&&get\('jira-publish'\)/);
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
