'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const host=fs.readFileSync(path.join(__dirname,'../src/ba-independent-cycle-workspace.js'),'utf8');
const ui=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
const visibility=host.slice(host.indexOf('function canViewCycle('),host.indexOf('// A history mismatch'));
const view=host.slice(host.indexOf('function ownedHistoryView('),host.indexOf('// Only the verified recipient'));
const ownedHistoryView=new Function('publisher','discovery',visibility+'\n'+view+'\nreturn ownedHistoryView;')(
 {complete:s=>s.published===true},{asMarkdown:()=> 'Saved discovery\n'});
const record={identityRecovery:true,state:{id:'BR-1',title:'Saved BR',ownerId:'alice',createdBy:'alice',
 source:{name:'source.pdf'},requirements:[{id:'R-001',title:'Requirement',objective:'Objective',scope:'Scope',acceptanceCriteria:'Criteria'}]}};
test('owner can inspect a retained mismatched snapshot with a read-only warning',()=>{
 const result=ownedHistoryView(record,'alice');
 assert.match(result,/Read-only saved snapshot/);
 assert.match(result,/Editing and Jira publication remain blocked/);
 assert.match(result,/R-001 · Requirement/);
 assert.match(result,/Criteria/);
 assert.equal(record.state.requirements.length,1);
});
test('other accounts cannot inspect a mismatched snapshot even when published',()=>{
 assert.equal(ownedHistoryView(record,'bob'),null);
 assert.equal(ownedHistoryView({...record,state:{...record.state,published:true}},'bob'),null);
 assert.equal(ownedHistoryView(record,''),null);
 assert.equal(ownedHistoryView({...record,identityRecovery:false},'alice'),null);
});
test('overview opens the read-only path without enabling recovery or publication',()=>{
 assert.match(ui,/button\.dataset\.recoveryOnly=String\(!!item\.unverified\)/);
 assert.match(host,/if\(row\.identityRecovery&&!drafts\.canRecover\(row\)\)\{/);
 const block=host.slice(host.indexOf('if(row.identityRecovery&&!drafts.canRecover(row))'),host.indexOf('if(!canViewCycle(row.state,actor))',host.indexOf('if(row.identityRecovery&&!drafts.canRecover(row))')));
 assert.match(block,/await view\(content\);return;/);
 assert.doesNotMatch(block,/store\.save|publisher\.publish/);
});
