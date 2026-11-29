'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../src/ba-independent-cycle-workspace.js'),'utf8');
const personalLanding=new Function(source.slice(source.indexOf('function personalLanding('),source.indexOf('async function openWorkspace('))+';return personalLanding;')();
const row=(pageId,ownerId,extra={})=>({pageId,state:{ownerId,...extra}});
test('automatically resume only a single verified active personal BR',()=>{
 const own=row('1','a'),foreign=row('2','b'),archived=row('3','a',{archivedAt:'now'});
 assert.equal(personalLanding([foreign], 'a').auto,null);
 assert.equal(personalLanding([own,foreign,archived],'a').auto,own);
 assert.equal(personalLanding([own,row('4','a')],'a').auto,null);
 assert.equal(personalLanding([own],'a',[{}]).auto,null);
 assert.equal(personalLanding([own,foreign],'b').auto,foreign);
});
test('pending incoming and outgoing transfers prevent automatic resume',()=>{
 const own=row('1','a'),incoming=row('2','b',{transfer:{from:'b',to:'a'}});
 assert.equal(personalLanding([own,incoming],'a').auto,null);
 assert.deepEqual(personalLanding([own,incoming],'a').incoming,[incoming]);
 assert.equal(personalLanding([row('3','a',{transfer:{from:'a',to:'b'}})],'a').auto,null);
});
test('personal workspace rechecks ownership after selection and clears archived resume state',()=>{
 assert.match(source,/personalOnly&&\(!personal\|\|row\.state\.archivedAt\)/);
 assert.match(source,/\(!own\|\|s\.archivedAt\)&&lastPage===row\.pageId/);
 assert.doesNotMatch(source,/await workspace\(landing\.auto,false,true\)/);
});
