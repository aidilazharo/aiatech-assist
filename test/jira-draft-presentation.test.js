'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),Module=require('node:module');
const preview=require('../src/ba-independent-jira-preview');
const file=require.resolve('../src/ba-independent-jira-preview');
const internal=new Module(file,module);internal.filename=file;internal.paths=module.paths;
internal._compile(fs.readFileSync(file,'utf8')+'\nmodule.exports.testVersion=prepareVersion;\n',file);
const id='BR-DRAFT-9d0eb781-5e3e-46fe-bd29-a1b761d486a0',root=id+'/R-001';
function state(){return {id,projectId:'demo',ownerId:'owner',source:{checksum:'a'.repeat(64)},answers:{},review:{confirmed:true},
 requirements:[{id:root,title:'Project initiation',objective:'Create projects',scope:'Manage projects',acceptanceCriteria:'Projects are saved',features:[{id:'F-1',title:'Projects',description:'Manage projects',stories:[{id:'S-1',title:'Create project',description:'Create a project',tasks:[{id:'T-1',title:'Review',description:'Review the source',role:'business-analyst'}]}]}]}]};}
test('new Jira previews omit generated draft identities while retaining publication markers',()=>{
 const s=state(),plan=preview.prepare(s),old=internal.exports.testVersion(s,{cleanPresentation:false});
 assert.equal(plan.items[0].title,'Project initiation');
 for(const item of plan.items){
  assert.doesNotMatch(item.title,/BR-DRAFT-|ATGV/i);
  assert.doesNotMatch(item.description,/BR-DRAFT-|ATGV/i);
  assert.doesNotMatch(item.jiraDetails.definitionOfDone||'',/BR-DRAFT-|ATGV/i);
  assert.match(item.marker,/^atgv-[a-f0-9]{24}$/);
 }
 assert.deepEqual(plan.items.map(i=>[i.path,i.marker,i.parent]),old.items.map(i=>[i.path,i.marker,i.parent]));
 assert.equal(preview.prepare({...s,jiraPlan:{binding:plan.binding}}).binding,plan.binding);
});
test('a previously saved plan retains its exact original binding and payload',()=>{
 const s=state(),legacy=internal.exports.testVersion(s,{cleanPresentation:false});
 const saved=preview.prepare({...s,jiraPlan:{binding:legacy.binding}});
 assert.equal(saved.binding,legacy.binding);
 assert.deepEqual(saved.items,legacy.items);
 assert.match(saved.items[0].title,/^BR-DRAFT-/);
});
