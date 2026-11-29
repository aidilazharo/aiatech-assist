'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
test('preview displays regeneration immediately after disapproval in a compact action group',()=>{
 const html=read('src/lib/webview/dashboard-html.js');
 const group=html.match(/<div class="ux-preview-decision-actions">([^]*?)<\/div>/)[1];
 assert.match(group,/id="uxApproveDesign"[^]*?id="uxRejectDesign"[^]*?id="uxPreviewRegenerate"/);
 const css=read('media/start.css').split('/* Preview review actions remain together, in approval/disapproval/regeneration order. */').at(-1);
 assert.match(css,/\.ux-preview-decision-actions\{display:flex;[^}]*flex-direction:row/);
 assert.match(css,/\.ux-preview-decision-actions>button\{[^}]*height:36px/);
 const ui=read('media/start.js');
 assert.match(ui,/previewRegenerate\.classList\.toggle\('hidden',!uxReadyForPreview\(\)\)/);
 assert.match(ui,/uxPreviewRegenerate'\)\.addEventListener\('click'/);
 assert.match(ui,/beginUxGeneration\(true\)/);
});
