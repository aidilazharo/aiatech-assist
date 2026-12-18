'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const ui=fs.readFileSync(path.join(__dirname,'../media/ba-automatic-ui.js'),'utf8');
const workspace=fs.readFileSync(path.join(__dirname,'../src/ba-independent-cycle-workspace.js'),'utf8');
const visibility=new Function(ui.slice(ui.indexOf('function personalLegacyVisible('),ui.indexOf('function personalVisibility('))+';return personalLegacyVisible;')();
const state={verified:true,sourcePresent:true,ownerId:'a',accountId:'b',transferParty:false,foreign:true,explicit:false};
test('foreign and unverified legacy BRs never open automatically',()=>{
 assert.equal(visibility(state),false);
 assert.equal(visibility({...state,ownerId:'',foreign:false}),false);
 assert.equal(visibility({...state,accountId:'a',foreign:false}),true);
 assert.equal(visibility({...state,accountId:'a',foreign:false,verified:false}),false);
 assert.equal(visibility({...state,sourcePresent:false,foreign:false}),true);
});
test('retired shared-review override cannot expose a foreign draft',()=>{
 assert.equal(visibility({...state,explicit:true}),false);
 assert.equal(visibility({...state,explicit:true,verified:false}),false);
 assert.equal(visibility({...state,transferParty:true}),true);
 assert.equal(visibility({...state,transferParty:true,verified:false}),false);
});
test('independent resume rechecks ownership and does not remember foreign drafts',()=>{
 assert.match(workspace,/row\.state\.ownerId!==actor\|\|row\.state\.archivedAt/);
 assert.match(workspace,/if\(personal&&!row\.state\.archivedAt\)\{await remember\(row\.pageId\)/);
 assert.match(workspace,/await remember\(''\);lastPage=''/);
});
