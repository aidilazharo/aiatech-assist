'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const html=fs.readFileSync(path.join(root,'src/lib/webview/dashboard-html.js'),'utf8');
const css=fs.readFileSync(path.join(root,'media/atgv-consistency.css'),'utf8');
test('all eight startup verification ticks are siblings inside the input wrapper',()=>{
 for(const id of ["startupJiraUrl","startupEmail","startupAtlassianToken","startupGithubUrl","startupProjectRepository","startupGithubToken","overviewJiraProjectKey","overviewConfluenceSpaceKey"]){
  assert.match(html,new RegExp('<div class="(?:startup-token-input )?startup-verified-input"><input\\b[^>]*\\bid="'+id+'"[^>]*><span id="'+id+'Verified"'));
 }
 assert.match(css,/\.startup-verified-input>\.startup-field-verified\{[^}]*position:absolute[^}]*top:50%/);
 assert.match(css,/\.startup-field-verified\.hidden\{display:none!important\}/);
 assert.match(css,/\.startup-token-input:has\([^}]*padding-right:64px!important/);
});
test('startup navigation and log actions share the compact button height',()=>{
 assert.match(css,/\.atgv-startup-actions button,[\s\S]*?\.atgv-connection-log-toolbar button,[\s\S]*?#startupCircleNextSlot #startupProceed\{[^}]*height:34px!important;min-height:34px!important;max-height:34px!important/);
 assert.match(css,/\.atgv-startup-actions button\.hidden,[\s\S]*?display:none!important/);
});
