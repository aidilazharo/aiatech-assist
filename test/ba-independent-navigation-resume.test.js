'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const s=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
const fn=s.slice(s.indexOf('function atgvIndependentBRNavigation('),s.indexOf('let atgvIndependentBRHeaderOriginal'));
const nav=new Function(fn+'return atgvIndependentBRNavigation;')();
test('leaving the BR screen preserves active work and pending manual input',()=>{
 const x={sessionProject:'p',project:'p',view:'baOverview',role:'business-analyst',opened:true,working:true,detached:false};
 assert.equal(nav(x),'detach');
 assert.equal(nav({...x,view:'planning',role:'solution-architect'}),'detach');
 assert.equal(nav({...x,working:false,detached:true}),'detach');
 assert.equal(nav({...x,view:'discovery'}),'attach');
 assert.equal(nav({...x,project:'other'}),'close');
 assert.equal(nav({...x,opened:false}),'close');
 assert.equal(nav({...x,working:false}),'detach');
 assert.doesNotMatch(s,/sameSession&&atgvIndependentBRDetached&&message\.workflow/);
 assert.match(s,/!atgvIndependentBRDetached&&view!=='discovery'/);
});
test('Resume is rendered separately from the asynchronous saved records list',()=>{
 const html=fs.readFileSync(path.join(__dirname,'../src/lib/webview/dashboard-html.js'),'utf8');
 assert.match(html,/id="baIndependentResumePanel"[\s\S]*?id="baIndependentResumeButton"[\s\S]*?id="baIndependentOverviewList"/);
 assert.match(s,/\$\('baIndependentResumeButton'\)\.addEventListener\('click'/);
 assert.match(html,/id="baDownloadUnifiedLog"/);assert.match(html,/id="baOverviewDownloadUnifiedLog"/);
 assert.match(s,/unifiedLogIds=\[[^\n]*'baDownloadUnifiedLog','baOverviewDownloadUnifiedLog'/);assert.match(s,/send\('startupExportUnifiedLog'\)/);
});
