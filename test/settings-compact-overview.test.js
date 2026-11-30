'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
test('Settings retains two columns when panels expand and adapts internal forms',()=>{
 const css=read('media/start.css').split('/* Compact Settings overview:')[1];
 assert.ok(css);
 assert.match(css,/grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
 assert.match(css,/\[open\]\{grid-column:auto\}/);
 assert.doesNotMatch(css,/\[open\]\{grid-column:1\/-1\}/);
 assert.match(css,/container-type:inline-size/);
 assert.match(css,/@container \(min-width: 440px\)[\s\S]*grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
 assert.match(css,/#settingsView #extensionForm > \.form-grid,[\s\S]*grid-template-columns:minmax\(0,1fr\)/);
 assert.match(css,/\.settings-group-label,/);
 assert.match(css,/@media\(max-width:620px\)[\s\S]*grid-template-columns:minmax\(0,1fr\)/);
 assert.match(css,/:not\(\.hidden\)/);
});
test('Every settings accordion remains a single native control',()=>{
 const html=read('src/lib/webview/dashboard-html.js');
 for(const id of ['settingsJiraGroup','settingsGithubGroup','settingsCatalogGroup','settingsCoordinationGroup','settingsAiGroup','settingsRagGroup','settingsLocalBackupGroup','settingsSoftwareUpdateGroup','projectSettingsPanel','settingsConfluenceGroup','settingsRolesGroup','settingsScheduleGroup','settingsServiceGroup']){
  assert.equal(html.split('id="'+id+'"').length-1,1,id);
 }
});
