'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),gate=require('../src/architect-stack-approval');
const prep={stackId:'react',root:'/repo',sha:'a'.repeat(40),branch:'bootstrap/react'};
const proof={...prep,status:'verified',at:'2026-12-06T00:00:00Z'};
test('approval requires both startup proofs for same saved revision',()=>{
 const project={techStackId:'react',techStackPrepared:prep};
 const repo={root:prep.root,sha:prep.sha,clean:true};
 assert.throws(()=>gate.approval(project,repo,'SA'),/Run Server/);
 project.techStackServerVerification=proof;
 assert.throws(()=>gate.approval(project,repo,'SA'),/Run Prototype/);
 project.techStackPrototypeVerification={...proof,sha:'b'.repeat(40)};
 assert.throws(()=>gate.approval(project,repo,'SA'),/Run Prototype/);
 project.techStackPrototypeVerification=proof;
 assert.equal(gate.approval(project,repo,'SA').prototypeStatus,'verified');
});
