'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const {copilotCreditLimitReached,monitorCopilotCredits}=require('../src/copilot-credit-status');
const quota=Error("You've reached your credit limit. To continue working, please contact your organization's Copilot admin or wait until your credits reset.");
test('recognizes a Copilot credit error without treating other 429s or timeouts as Copilot quota',()=>{
 assert.equal(copilotCreditLimitReached(quota),true);
 assert.equal(copilotCreditLimitReached(Error('Copilot credit limit reached')),true);
 for(const text of ['HTTP 429 Too many requests','Copilot timed out','Local AI quota limit exceeded','Copilot sign-in required']){
  assert.equal(copilotCreditLimitReached(Error(text)),false);
 }
 assert.equal(copilotCreditLimitReached(Object.assign(Error('Copilot quota limit reached'),{name:'AbortError'})),false);
});
test('credit banner receives only the state; a successful retry clears it',async()=>{
 const messages=[],panel={webview:{postMessage:async m=>messages.push(m)}};
 const ai=monitorCopilotCredits(async value=>{if(value instanceof Error)throw value;return value;},panel);
 await assert.rejects(ai(quota),error=>error===quota);
 await assert.rejects(ai(quota),error=>error===quota);
 await assert.rejects(ai(Error('HTTP 429')),/429/);
 assert.equal(await ai('result'),'result');
 assert.deepEqual(messages,[{type:'atgvCopilotCreditLimit',visible:true},{type:'atgvCopilotCreditLimit',visible:false}]);
});
test('an older successful request cannot hide a newer credit failure',async()=>{
 const events=[],panel={webview:{postMessage:async m=>events.push(m)}};
 let finish;
 const ai=monitorCopilotCredits(value=>value?Promise.reject(quota):new Promise(resolve=>{finish=resolve;}),panel);
 const older=ai(false);
 await assert.rejects(ai(true),error=>error===quota);
 finish('done');await older;
 assert.deepEqual(events,[{type:'atgvCopilotCreditLimit',visible:true}]);
});
test('webview installs the banner immediately above the logo header and hides it by default',()=>{
 let banner,listener;const header={before(element){banner=element;}};
 const document={getElementById:id=>id==='appHeader'?header:null,createElement:()=>({setAttribute(name,value){this[name]=value;}})};
 const window={addEventListener:(type,callback)=>{assert.equal(type,'message');listener=callback;}};
 const source=fs.readFileSync(path.join(__dirname,'../media/ba-automatic-ui.js'),'utf8');
 vm.runInNewContext(source,{document,window});
 assert.equal(banner.id,'atgvCopilotCreditBanner');
 assert.equal(banner.role,'alert');
 assert.equal(banner.hidden,true);
 listener({data:{type:'atgvCopilotCreditLimit',visible:'true'}});
 assert.equal(banner.hidden,true);
 listener({data:{type:'atgvCopilotCreditLimit',visible:true}});
 assert.equal(banner.hidden,false);
 assert.equal(banner.textContent,'Copilot credit limit reached');
 listener({data:{type:'atgvCopilotCreditLimit',visible:false}});
 assert.equal(banner.hidden,true);
 assert.equal(banner.textContent,'');
});
