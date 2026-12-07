'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
test('reset binds the request to the currently opened project and protects navigation',()=>{
 const host=read('src/lib/runtime/extension-runtime.js'),ui=read('media/start.js');
 const reset=host.slice(host.indexOf("case 'architectResetStack':{"),host.indexOf('if(!current.techStackId){',host.indexOf("case 'architectResetStack':{")));
 assert.match(reset,/msg\.projectId!==resetProjectId/);
 assert.match(reset,/activationEpoch!==resetEpoch/);
 assert.match(reset,/appPath\(resetRoot\)/);
 assert.match(reset,/checkResetSession\(\)/);
 assert.match(host.slice(host.indexOf('function isLongRunningHostProcess'),host.indexOf('function hasActiveProjectProcess')),/architectResetStack/);
 const select=host.slice(host.indexOf("case 'openingSelect':{"),host.indexOf("case 'openingBack':{"));
 assert.match(select,/if\(activeProject\|\|openingFlow\.phase==='open'\)break/);
 assert.match(select,/generation!==openingGeneration/);
 assert.match(ui,/send\(action,\{stackId:.*projectId:activeId\}\)/);
 assert.match(ui,/architectPendingAction==='architectResetStack'&&info\.approvalReset===true&&msg\.projectId===activeId/);
});
test('architect status rows are left aligned and can wrap paths',()=>{
 const css=read('media/start.css');
 assert.match(css,/#workView :is\(#architectStackProgressText,#architectStackSummary,#architectApprovalStatus,#architectBootstrapStatus\)\{[^}]*text-align:left[^}]*overflow-wrap:anywhere/);
});
