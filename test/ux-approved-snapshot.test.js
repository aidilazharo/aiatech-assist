'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const snapshot=require('../src/ux-approved-snapshot'),contracts=require('../src/ux-screen-contract');
const frontend=require('../src/ux-frontend-code'),exporter=require('../src/ux-prototype-export');
const approved=require('../src/developer-approved-ui'),visual=require('../src/developer-visual-regression');
const source={hasDesign:true,style:{colors:{accent:'#d31145'}}};
const screen=contracts.pin({name:'Person names',components:['Add form: associated Person name label, text input, 1–80 characters after trimming, and Add button.','Empty message “No names yet”.','Edit and Delete buttons.','Save and Cancel buttons.'],interactions:[]},source);
function record(){const row={exists:true,status:'approved',key:'TC-712',sourceStoryKey:'TC-712',revisionNumber:2,repositorySource:source,prototype:{screens:[{...screen}]}};
 row.prototype.screens[0].frontendSnapshot=snapshot.create(row);return row;}
test('pinned approved preview and published frontend have identical immutable versioned source hashes',()=>{
 const row=record(),s=row.prototype.screens[0],proof=snapshot.verify(s.frontendSnapshot,s.visualContract,{key:row.key,storyKey:row.sourceStoryKey,revision:2});
 assert.equal(s.frontendSnapshot.rendererVersion,1);assert.equal(s.frontendSnapshot.files.length,6);
 assert.match(s.frontendSnapshot.previewSha256,/^[a-f0-9]{64}$/);
 assert.equal(exporter.render(row),proof.html);
 assert.deepEqual(frontend.generate(row,row.sourceStoryKey),proof.generated);
 const handoff={kind:'ux-ticket',number:2,sourceTicketKey:row.key,sourceStoryKey:row.sourceStoryKey,screens:[s],derivedVisualContract:s.visualContract,frontendSnapshot:s.frontendSnapshot};
 assert.equal(visual.baseline(handoff),proof.html);
 assert.equal(approved.bundle([handoff]).find(f=>f.path.endsWith('SharedCrud.js')).content,proof.generated.files['src/atgv-design/tc-712/SharedCrud.js']);
});
test('reject changed hashes, wrong revision, unavailable renderer and arbitrary replacement metadata',()=>{
 const row=record(),s=row.prototype.screens[0],p=s.frontendSnapshot;
 assert.throws(()=>snapshot.verify({...p,previewSha256:'0'.repeat(64)},s.visualContract),/integrity mismatch/);
 assert.throws(()=>snapshot.verify(p,s.visualContract,{key:row.key,revision:3}),/another design revision/);
 assert.throws(()=>snapshot.verify({...p,rendererVersion:999},s.visualContract),/renderer version is unavailable/);
 assert.throws(()=>snapshot.verify({...p,source:'arbitrary JavaScript'},s.visualContract),/integrity mismatch/);
 assert.throws(()=>snapshot.verify({...p,files:[]},s.visualContract),/integrity mismatch/);
});
test('legacy approvals are not silently marked as immutable; unsupported designs do not get an executable snapshot',()=>{
 const row=record();delete row.prototype.screens[0].frontendSnapshot;
 assert.equal(snapshot.validateRecord(row),row);
 assert.equal(snapshot.create({...row,repositorySource:null}),null);
 assert.equal(snapshot.create({...row,prototype:{screens:[{name:'Dashboard'}]}}),null);
});
