'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const r=require('../src/ba-independent-reconciliation');
const priorId='BR-DRAFT-11111111-1111-4111-8111-111111111111',nextId='BR-DRAFT-22222222-2222-4222-8222-222222222222',checksum='a'.repeat(64);
const link={priorId,priorPageId:'123',priorRevision:5,priorChecksum:checksum};
const original={pageId:'123',state:{projectId:'project',id:priorId,source:{name:'original.pdf',checksum},requirements:[{id:priorId+'/R-001',title:'Access',scope:'Old'},{id:priorId+'/R-002',title:'Audit',scope:'Same'}],publicationJournal:{assignments:[{root:priorId+'/R-001',brId:'BR-001'},{root:priorId+'/R-002',brId:'BR-002'}],items:[{path:priorId+'/R-001',status:'confirmed',key:'TC-1'},{path:priorId+'/R-002',status:'confirmed',key:'TC-2'}]}}};
const revised={pageId:'456',state:{projectId:'project',id:nextId,source:{name:'revised.pdf',checksum:'b'.repeat(64)},revisionOf:link,requirements:[{id:nextId+'/R-001',title:'Access',scope:'New'},{id:nextId+'/R-002',title:'Audit',scope:'Same'},{id:nextId+'/R-003',title:'Notifications',scope:'New'}]}};
test('new and legacy linked revisions cannot use create-only publication',()=>{
 assert.doesNotThrow(()=>r.assertCreateAllowed(original.state));
 assert.throws(()=>r.assertCreateAllowed(revised.state),/reconciliation/);
 assert.throws(()=>r.assertCreateAllowed({history:[{action:'create-source-revision',...link}]}),/reconciliation/);
});
test('comparison preserves original Jira keys and never assumes unmatched requirements are new',()=>{
 const report=r.compare(original,revised);
 assert.equal(report.pairs.find(p=>p.kind==='unchanged').original.key,'TC-2');
 assert.equal(report.pairs.find(p=>p.kind==='possible-update').original.key,'TC-1');
 assert.equal(report.pairs.find(p=>p.kind==='unmatched').revised.title,'Notifications');
 assert.equal(report.unmatchedOriginal.length,0);
 assert.match(r.markdown(report),/No Jira records have been modified/);
 assert.throws(()=>r.compare({...original,pageId:'999'},revised),/identity/);
});
