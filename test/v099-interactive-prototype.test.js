'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const designs=require('../src/design-proposals');
const artifacts=require('../src/design-artifacts');
const root=path.join(__dirname,'..');
const source=fs.readFileSync(path.join(root,'test','generated','extension-source.txt'),'utf8');
const js=fs.readFileSync(path.join(root,'media','start.js'),'utf8');
const css=fs.readFileSync(path.join(root,'media','start.css'),'utf8');
const example={title:'Onboarding <pilot>',summary:'Interactive review',screens:[{name:'Dashboard',purpose:'Welcome',components:['New request button','Search field','Requests table'],interactions:['Open a request']},{name:'Request Details',purpose:'Inspect request',components:['Approval button','Comment field'],interactions:['Approve or reject']}],flows:['Dashboard to Request Details'],assumptions:[],questions:[]};
test('Screen Mockups replaces prototype as sixth design choice while retaining legacy prototype read access',()=>{
 assert.equal(designs.KINDS.prototype,'Interactive UI Prototype');
 assert.doesNotMatch(js,/\['prototype','Interactive UI Prototype'\]/);
 assert.match(js,/prototype:\['interactive-prototype\.html'/); // Historical exports remain readable.
 assert.match(js,/design-kind-panel/);
 assert.match(js,/design-revisions/);
 assert.match(css,/\.design-kind-panel\[open\]/);
 assert.doesNotMatch(source,/Generated Designs &amp; Diagrams/);
 assert.doesNotMatch(source,/Solution Design Workspace/);
 assert.match(source,/Design process progress/);
 assert.match(js,/\['mockup','Screen Mockups'\]/);
});
test('prototype HTML is offline, navigable, safe and exported with structured screens',()=>{
 const validated=designs.validate(example,'prototype');
 assert.equal(validated.screens.length,2);
 const out=artifacts.outputFiles('prototype',example);
 assert.deepEqual(Object.keys(out).sort(),['design-specification.md','design-specification.json','interactive-prototype.html','prototype-navigation.json','prototype-screens.json'].sort());
 const html=out['interactive-prototype.html'];
 assert.match(html,/Content-Security-Policy/);
 assert.match(html,/connect-src 'none'/);
 assert.match(html,/data-screen="1"/);
 assert.match(html,/data-page="1" hidden/);
 assert.match(html,/querySelectorAll\('\[data-screen\]'\)/);
 assert.match(html,/addEventListener\('click'/);
 assert.match(html,/simulated; no data is saved/);
 assert.match(html,/&lt;pilot&gt;/);
 assert.doesNotMatch(html,/<pilot>/);
 assert.equal(JSON.parse(out['prototype-screens.json']).length,2);
});
test('prototype encodes untrusted labels and excludes generated active code',()=>{
 const malicious={...example,title:'</title><script>alert(1)</script>',screens:[{name:'" onclick="alert(1)',purpose:'<iframe src="https://x">',components:['<script>alert(1)</script> button'],interactions:['Continue']} ]};
 const html=artifacts.outputFiles('prototype',malicious)['interactive-prototype.html'];
 assert.match(html,/&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
 assert.match(html,/&quot; onclick=&quot;alert\(1\)/);
 assert.doesNotMatch(html,/<iframe/);
 assert.equal((html.match(/<script>/g)||[]).length,1);
});
test('ATGV Start preserves editor tabs and reloads only its own webview',()=>{
 const a=source.indexOf('async function start(options={})'),b=source.indexOf('\nasync function notice(',a);
 assert.ok(a>0&&b>a);
 const start=source.slice(a,b);
 assert.doesNotMatch(start,/workbench\.action\.(?:closeAllEditors|reloadWindow)/);
 assert.match(start,/dashboard\.webview\.html=html\(dashboard\.webview\)/);
 assert.match(source,/const pendingFromStart=!!context\.workspaceState\.get\(pendingStart,false\)/);
 assert.match(source,/executeCommand\('atgvAssist\.start',\{skipReload:true\}\)/);
 assert.match(source,/dashboard\?start\(\{skipReload:true\}\)/);
});
