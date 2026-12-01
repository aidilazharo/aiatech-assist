'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {complete,completedRequirements,publish}=require('../src/ba-independent-publisher');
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
