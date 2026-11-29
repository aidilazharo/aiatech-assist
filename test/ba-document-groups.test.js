'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const h=require('../media/completed-br-history');
const ref=(id,key)=>({kind:'local',id,scopeId:id,rootKey:key,title:id});
const record=(id,sourceName,sources,cycleId='cycle')=>({id,title:id,snapshots:[{br:{id,sourceName,approvedRevision:1},cycle:{id:cycleId,sources}}]});
test('groups by exact original source identity, preserves per-BR owners and never uses Jira creator as uploader',()=>{
 const a={name:'GATE.pdf',digest:'a',uploadedBy:'Uploader A'},b={name:'GATE.pdf',digest:'b',uploadedBy:'Uploader B'};
 const groups=[record('BR-001','GATE.pdf',[a]),record('BR-002','GATE.pdf',[a],'other'),record('BR-003','GATE.pdf',[b]),record('BR-004','Unknown.pdf',[])];
 const refs=[ref('BR-001','TC-1'),ref('BR-002','TC-2'),ref('BR-003','TC-3'),ref('BR-004','TC-4'),{kind:'jira',scopeId:'jira:TC-5',rootKey:'TC-5',title:'Jira only'}];
 const issues=[{key:'TC-1',reporter:'Owner A',creator:'Wrong uploader'},{key:'TC-2',reporter:'Owner B'},{key:'TC-5',reporter:'Owner C',creator:'Wrong uploader'}];
 const docs=h.byDocument(groups,refs,issues,[{documentId:'ba-br-BR-003',ownerName:'Verified owner'}]);
 assert.equal(docs.length,4);
 const first=docs.find(d=>d.uploaders.includes('Uploader A'));assert.equal(first.entries.length,2);assert.deepEqual(first.owners,['Owner A','Owner B']);
 const second=docs.find(d=>d.uploaders.includes('Uploader B'));assert.deepEqual(second.owners,['Verified owner']);
 assert.equal(docs.find(d=>d.key==='unknown').uploaderUnknown,true);
 assert.ok(!JSON.stringify(docs).includes('Wrong uploader'));
});
test('ambiguous identical filenames do not invent uploader identity',()=>{
 const group=record('BR-001','GATE.pdf',[{name:'GATE.pdf',digest:'a',uploadedBy:'A'},{name:'GATE.pdf',digest:'b',uploadedBy:'B'}]);
 const [row]=h.byDocument([group],[ref('BR-001','TC-1')],[]);
 assert.equal(row.uploaderUnknown,true);assert.deepEqual(row.uploaders,[]);
});
test('document groups appear above All Jira Project Items and reuse existing modals',()=>{
 const root=path.join(__dirname,'..'),html=fs.readFileSync(path.join(root,'src/lib/webview/dashboard-html.js'),'utf8'),ui=fs.readFileSync(path.join(root,'media/start.js'),'utf8');
 assert.ok(html.indexOf('id="baDocumentGroupsSection"')<html.indexOf('id="baJiraInventorySection"'));
 assert.match(ui,/renderBADocumentGroups\(groups,combined.refs,inScope\?jiraInventoryItems:\[\]\)/);
 assert.match(ui,/openBARequirementModal\(entry.ref,true\)/);
});
