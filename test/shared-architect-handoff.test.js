'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const shared=require('../src/shared-architect-handoff'),gate=require('../src/architect-stack-approval'),activity=require('../src/project-activity-sync');
const sha='a'.repeat(40),root=path.resolve('developer-checkout'),repository='owner/project';
const h={schema:1,stackId:'custom',scope:'development-mock',repository,sha,remoteBranch:'tech-stack/custom-v1',approvedBy:'sa-id',approvedAt:'2026-12-04T00:00:00.000Z',testStatus:'unverified',previewStatus:'verified'};
const event={subject:'STACK',type:'technology_stack',title:'custom',role:'solution-architect',status:'saved,approved,published',revision:sha,handoff:h};
const record={...event,id:'record-1',actorId:'sa-id'};
test('Legacy informational approval cannot recover Developer handoff',()=>{
 assert.equal(shared.fromRecord({...record,handoff:undefined},repository),null);
 for(const change of [{actorId:'developer'},{revision:'b'.repeat(40)},{status:'saved,approved'},{role:'developer'}])assert.throws(()=>shared.fromRecord({...record,...change},repository),/identity or repository/);
 assert.throws(()=>shared.fromRecord(record,'different/repo'),/identity or repository/);
});
test('Portable handoff binds local path without fabricating runtime evidence',()=>{
 const p=shared.recoveryPatch({techStackId:'custom'},shared.fromRecord(record,repository),record.id,root);
 assert.equal(gate.developerAllowed(p),true);
 assert.equal(p.techStackApproval.root,root);
 assert.equal(p.techStackCustomPreview,null);
 assert.equal(p.techStackValidation,null);
 assert.equal(p.techStackServerVerification,null);
 assert.equal(gate.developerAllowed({...p,techStackApproval:{...p.techStackApproval,remoteSha:'b'.repeat(40)}}),false);
 assert.throws(()=>shared.recoveryPatch({...p,techStackPrepared:{...p.techStackPrepared,sha:'b'.repeat(40)}},h,record.id,root),/differs/);
 assert.throws(()=>shared.recoveryPatch({techStackId:'react'},h,record.id,root),/differs/);
});
test('Activity normalizes bounded evidence and allows backfill only by the approver',()=>{
 const normalized=activity.normalize(event);
 const state=activity.empty('TC');
 assert.throws(()=>activity.merge(state,[normalized],{id:'other',name:'Other'},h.approvedAt),/Only the recorded/);
 const first=activity.merge(state,[activity.normalize({...event,handoff:undefined})],{id:'sa-id',name:'SA'},h.approvedAt);
 const upgraded=activity.merge(first.state,[normalized],{id:'sa-id',name:'SA'},h.approvedAt);
 assert.equal(upgraded.changed,1);
 assert.deepEqual(upgraded.state.records.STACK.handoff,h);
 assert.equal(activity.merge(upgraded.state,[normalized],{id:'sa-id',name:'SA'},h.approvedAt).changed,0);
});
