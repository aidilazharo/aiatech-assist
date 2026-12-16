'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
test('New Requirement has no native Quick Pick, input, warning or information prompts',()=>{
 const s=fs.readFileSync(path.join(__dirname,'../src/ba-new-requirement-ui.js'),'utf8');
 assert.doesNotMatch(s,/showQuickPick|showInputBox|showWarningMessage|showInformationMessage/);
 for(const kind of ['questions','draft','destination','evidence','confirm','result'])assert.ok(s.includes("kind:'"+kind+"'"),kind);
 assert.match(s,/if\(confirmed!=='Confirm and Publish'\)return/);
 assert.match(s,/core\.createEvidencePlan/);
});
