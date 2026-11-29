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
test('owner groups appear above All Jira Project Items and reuse the BR modal',()=>{
 const root=path.join(__dirname,'..'),html=fs.readFileSync(path.join(root,'src/lib/webview/dashboard-html.js'),'utf8'),ui=fs.readFileSync(path.join(root,'media/start.js'),'utf8');
 assert.ok(html.indexOf('id="baDocumentGroupsSection"')<html.indexOf('id="baJiraInventorySection"'));
 assert.match(ui,/renderBADocumentGroups\(groups,combined.refs,inScope\?jiraInventoryItems:\[\]\)/);
 const renderer=ui.slice(ui.indexOf('function renderBADocumentGroups('),ui.indexOf('function renderBAJiraInventory()'));
 assert.match(renderer,/openBARequirementModal\(entry.ref\)/);
 assert.match(renderer,/card.open=false/);
 assert.match(renderer,/Business Requirements: /);
 assert.doesNotMatch(renderer,/Uploader:|Jira only|Original document unavailable|ba-view-br-answers|ba-view-jira|group.entries.length|expanded.has/);
 const makeNode=(tag)=>({tag,children:[],dataset:{},append(...nodes){this.children.push(...nodes)},replaceChildren(){this.children=[]},addEventListener(type,fn){this[type]=fn}});
 const rootNode=makeNode('div'),opened=[];
 const refs=[{scopeId:'jira:TC-1'},{scopeId:'jira:TC-2'},{scopeId:'jira:TC-3'}];
 const docs=[{entries:[{owner:'Owner A',title:'One',ref:refs[0]},{owner:'Owner B',title:'Two',ref:refs[1]}]},{entries:[{owner:'Owner A',title:'Three',ref:refs[2]}]}];
 const render=new Function('
});
,'activeId','baOwnerState','ATGVCompletedBRHistory','document','brElement','openBARequirementModal',renderer+'\\nreturn renderBADocumentGroups;')(
  ()=>rootNode,'project',null,{byDocument:()=>docs},{createElement:makeNode},(tag,cls,text)=>Object.assign(makeNode(tag),{className:cls,text}),ref=>opened.push(ref));
 render([],[],[]);
 assert.equal(rootNode.children.length,2);
 const [first,second]=rootNode.children;
 assert.equal(first.children[0].children[0].text,'Business Requirements: Owner A');
 assert.equal(second.children[0].children[0].text,'Business Requirements: Owner B');
 assert.equal(first.open,false);
 assert.equal(first.children[1].children.length,2);
 const row=first.children[1].children[0];
 assert.equal(row.children.length,1);row.children[0].click();
 assert.deepEqual(opened,[refs[0]]);
 first.open=true;render([],[],[]);assert.equal(rootNode.children[0].open,false);
});
