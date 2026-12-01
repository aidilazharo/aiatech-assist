'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
test('Settings logs is the last header action and is an accessible icon',()=>{
 const html=read('src/lib/webview/dashboard-html.js');
 const header=html.slice(html.indexOf('<main id="settingsView"'),html.indexOf('<h1>Settings</h1>',html.indexOf('<main id="settingsView"')));
 assert.match(header,/id="settingsLogs"[^>]*aria-label="Logs"[^>]*><svg/);
 assert.ok(header.indexOf('id="settingsLogs"')>header.indexOf('id="settingsGuideHelp"'));
 assert.doesNotMatch(header,/>Logs<\/button>/);
});
test('compact settings preserve responsive forms and exclude checkboxes and hidden fields',()=>{
 const css=read('media/atgv-consistency.css');
 assert.match(css,/#settingsView\.unified-settings-view \.ext-settings-content :is\(input:not\(\[type=checkbox\]\):not\(\[type=radio\]\):not\(\[type=hidden\]\):not\(\[type=range\]\),select\)\{[^}]*min-height:28px;height:28px/);
 assert.match(css,/@container \(min-width:350px\)/);
 assert.match(css,/#settingsView>\.view-heading>#settingsBack\{margin-inline-end:auto/);
});
