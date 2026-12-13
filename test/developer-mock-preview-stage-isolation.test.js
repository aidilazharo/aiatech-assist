'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
test('globe never advances TDD stage and mock messages are separate',()=>{
 const ui=read('media/start.js');
 const click=ui.slice(ui.indexOf("$('developerBrOpenPreview').addEventListener"),ui.indexOf("$('developerBrRetryLocal').addEventListener"));
 assert.match(click,/developerBranchStageOpen/);
 assert.doesNotMatch(click,/developerBrStage\s*=|developerBrDone\s*=|developerBrBusy\s*=/);
 const msg=ui.slice(ui.indexOf("if(msg.type==='developerBrMockPreviewStatus')"),ui.indexOf("if(msg.type==='developerBrIssueStats')",ui.indexOf("if(msg.type==='developerBrMockPreviewStatus')")));
 assert.doesNotMatch(msg,/developerBrStage\s*=|developerBrDone\s*=|developerBrPreviewOnly\s*=/);
 assert.match(ui,/developerBrDone=developerBrServerRunning&&!developerBrPreviewOnly&&msg\.developmentVerified===true/);
});
test('mock preview uses scoped checkpoint and never overwrites TDD progress',()=>{
 const source=read('src/lib/runtime/extension-runtime.js');
 const start=source.indexOf("if(msg.command==='developerBrStartServer'&&msg.mockOnly===true)");
 const end=source.indexOf('const prior=developerBrLast?',start);
 assert.ok(start>=0&&end>start);
 const body=source.slice(start,end);
 for(const guard of ['verifyOwner','assertOutput','verifyCheckpoint','approvedCustomMock','launchOutputCustomMock','allowedPreviewUrl','openExternal'])assert.ok(body.includes(guard),guard);
 assert.doesNotMatch(body,/developerBrLast\s*=|developerBrProgress|saveRecord\(/);
 assert.match(body,/record\.baseSha!==candidate\.baseSha/);
});
test('Windows ReactTS exact Vitest run keeps all tests and bounds workers',()=>{
 const git=read('src/developer-git.js');
 assert.match(git,/process\.platform==='win32'&&path\.basename\(cwd\)\.toLowerCase\(\)==='reactts_frontend'/);
 assert.match(git,/cmd\.args=\[\.\.\.cmd\.args,'--','--maxWorkers=2'\]/);
 assert.match(git,/retryArgs=\[\.\.\.cmd\.args\.slice\(0,-1\),'--maxWorkers=1'\]/);
});
