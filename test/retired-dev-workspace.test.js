'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const pkg=require('../package.json');
const root=path.join(__dirname,'..');
test('retired standalone Dev Workspace is absent while core ATGV commands remain',()=>{
 const ids=pkg.contributes.commands.map(x=>x.command);
 assert.ok(!ids.includes('atgvAssist.devWorkspace'));
 assert.ok(!pkg.activationEvents.includes('onCommand:atgvAssist.devWorkspace'));
 for(const id of ['atgvAssist.start','atgvAssist.workspace','atgvAssist.ai','atgvAssist.reset','atgvAssist.restart'])assert.ok(ids.includes(id),id);
 for(const file of ['dev-workspace.js','dev-workspace-settings.js','dev-workspace-engine.js'])assert.equal(fs.existsSync(path.join(root,'src',file)),false,file);
 const entry=fs.readFileSync(path.join(root,'src','extension.js'),'utf8');
 assert.doesNotMatch(entry,/devWorkspace|dev-workspace/);
 const runtime=fs.readFileSync(path.join(root,'src','lib','runtime','extension-runtime.js'),'utf8');
 assert.doesNotMatch(runtime,/\bdevWorkspaceProject\b/);
 assert.ok(fs.existsSync(path.join(root,'src','developer-branch-stages.js')),'Regular Developer Workspace retained');
});
