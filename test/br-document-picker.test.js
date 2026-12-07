'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const history=require('../media/completed-br-history');
const document={createElement(tag){return {tagName:tag.toUpperCase(),style:{},children:[],append(...nodes){for(const node of nodes){node.parentElement=this;this.children.push(node);}}};}};
test('BR options are grouped by original name, unknown last, preserving values and status',()=>{
 const select=document.createElement('select'),a={value:'BR-026',dataset:{state:'Completed'}},b={value:'BR-030',disabled:true},c={value:'BR-031'},d={value:'BR-032'};
 history.appendDocumentOptions(document,select,[{option:a,name:'GATE.pdf'},{option:b,name:'Tech.pdf'},{option:c,name:'GATE.pdf'},{option:d,name:''}]);
 assert.deepEqual(select.children.map(g=>[g.label,g.children.map(o=>o.value)]),[['GATE.pdf',['BR-026','BR-031']],['Tech.pdf',['BR-030']],['Original document unavailable',['BR-032']]]);
 assert.equal(a.dataset.state,'Completed');assert.equal(b.disabled,true);
 const list=document.createElement('div');let previous=null;for(const group of select.children)for(const option of group.children)previous=history.appendDocumentHeading(document,list,option,previous);
 assert.deepEqual(list.children.map(n=>n.textContent),select.children.map(n=>n.label));
 assert.equal(history.statusElement(document,'Completed').style.textAlign,'right');
});
test('source metadata and role status do not change eligibility',()=>{
 assert.equal(history.documentName({source:{name:'Local.pdf'}},{sourceDocument:{name:'Shared.pdf'}}),'Shared.pdf');
 assert.equal(history.documentName({source:{name:'Wrong.pdf'}},{duplicate:true}),'Original document unavailable');
 assert.equal(history.roleStatus(['Ready'],true),'Ready');assert.equal(history.roleStatus(['Completed','Ready'],true),'In Progress');assert.equal(history.roleStatus(['Completed'],false),'Completed');assert.equal(history.roleStatus(['Ready'],false),'Blocked');assert.equal(history.roleStatus(['Completed'],true,true),'Blocked');
});
test('all BR selectors use the shared grouping and visible role statuses',()=>{
 const ui=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
 for(const name of ['brPicker','pmBrPicker','select','picker','target','root'])assert.ok(ui.includes('appendDocumentOptions(document,'+name+','));
 assert.ok(ui.includes("renderUxTicketMenu('roleBrSelect')"));assert.ok(ui.includes('statusElement(document,option?.dataset?.state)'));
 const workspace=fs.readFileSync(path.join(__dirname,'../src/ba-independent-cycle-workspace.js'),'utf8');assert.ok(workspace.includes('sourceDocument:state.source?.name'));
});
