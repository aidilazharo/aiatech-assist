'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const status=require('../src/shared-stack-status');
const activity=require('../src/project-activity-sync');
const sha='a'.repeat(40);
const project={techStackId:'react',techStackPrepared:{stackId:'react',root:'/private/workstation',sha,branch:'stack',remotePushed:true},techStackValidation:{stackId:'react',root:'/private/workstation',sha,status:'tested'},techStackApproval:{stackId:'react',root:'/private/workstation',sha,status:'approved',approvedBy:'architect'}};
test('shared status binds milestones to exact Git revision, excludes private local paths',()=>{
 const s=status.snapshot(project);
 assert.equal(s.saved,true);assert.equal(s.tested,true);assert.equal(s.approved,true);assert.equal(s.server,false);
 const event=status.event(s);
 assert.doesNotMatch(JSON.stringify(event),/private|workstation/);
 const normalized=activity.normalize(event);
 assert.deepEqual(status.decode({...normalized,id:'r1'}),{...s,id:'r1',at:'',actor:''});
 assert.equal(status.snapshot({...project,techStackValidation:{...project.techStackValidation,sha:'b'.repeat(40)}}).tested,false);
});
test('stale local machines cannot clear a shared stack',()=>{
 const remote={...status.snapshot(project),id:'r1'},empty=status.snapshot({});
 assert.equal(status.mayPublish(empty,remote,empty,{explicit:true}),false);
 assert.equal(status.mayPublish(empty,remote,status.snapshot(project),{explicit:true}),false);
 assert.equal(status.mayPublish(remote,remote,empty,{explicit:true}),true);
 assert.equal(status.mayPublish(null,null,remote),true);
});
