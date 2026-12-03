'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const gate=require('../src/architect-stack-approval');
const sha='a'.repeat(40),branch='fix/atgv-custom-stack-1234567890',root=path.resolve('approved-checkout');
const project={techStackId:'custom',techStackCompanionId:'',techStackPrepared:{stackId:'custom',root,sha,branch}};
const checkout={root,sha,branch,clean:true};
test('Save Stack preserves only the exact saved selection, repository, branch and commit',()=>{
 assert.equal(gate.sameSavedRevision(project,checkout),true);
 assert.equal(gate.sameSavedRevision(project,{...checkout,clean:false}),true);
 for(const change of [{sha:'b'.repeat(40)},{branch:'main'},{root:path.resolve('other-checkout')},{sha:''}])assert.equal(gate.sameSavedRevision(project,{...checkout,...change}),false);
 assert.equal(gate.sameSavedRevision(project,checkout,'react'),false);
 assert.equal(gate.sameSavedRevision({...project,techStackPrepared:null},checkout),false);
});
test('Missing approval is not confused with Install & Run consent',()=>{
 assert.throws(()=>gate.requireDeveloperApproval(project),/No saved Developer handoff approval/);
 assert.throws(()=>gate.requireDeveloperApproval({...project,techStackApproval:{status:'approved',stackId:'custom',sha:'b'.repeat(40),approvedBy:'architect'}}),/prepared revision differs/);
});
test('Runtime keeps approval on repeated Save and same-revision Install & Run',()=>{
 const host=fs.readFileSync(path.join(__dirname,'../src/lib/runtime/extension-runtime.js'),'utf8');
 assert.match(host,/stackGate\.sameSavedRevision\(latest,detected,'custom',''\)/);
 assert.match(host,/updated=unchanged\?latest:await registry\.update/);
 assert.match(host,/gate\.sameSavedRevision\(current,preview,'custom',''\)&&gate\.developerAllowed\(current\)/);
 assert.match(host,/saved=keep&&!compatible\?current:await registry\.update/);
});
