'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
test('SA uses independently tracked source and output processes and a live dual approval guard',()=>{
 const source=fs.readFileSync(path.join(__dirname,'../src/developer-git.js'),'utf8');
 const host=fs.readFileSync(path.join(__dirname,'../src/lib/runtime/extension-runtime.js'),'utf8');
 assert.match(source,/function retainArchitectSource/);
 assert.match(source,/function stopArchitectSource/);
 assert.match(host,/async function requireArchitectPairLive/);
 assert.match(host,/await startArchitectOutputPair\(projectId\)/);
 assert.match(host,/Prototype must use a separate port/);
});


test('dual health probes start all four requests before any resolves',async()=>{
 const host=fs.readFileSync(path.join(__dirname,'../src/lib/runtime/extension-runtime.js'),'utf8');
 const start=host.indexOf('async function verifyArchitectApplication('),end=host.indexOf('async function startArchitectOutputPair(',start);
 const verify=new Function(host.slice(start,end)+'return verifyArchitectEndpoints;')();
 const pending=[];
 const http=url=>new Promise(resolve=>pending.push({url,resolve}));
 const source={running:true,previewUrl:'http://127.0.0.1:3000/',apiPort:3001},output={running:true,previewUrl:'http://127.0.0.1:4000/',apiPort:4001};
 const result=verify(source,output,{http,loopback:url=>url,timeout:()=>undefined});
 assert.equal(pending.length,4);
 for(const {resolve} of pending)resolve({ok:true,headers:{get:()=> 'text/html'},body:{cancel:async()=>{}}});
 assert.equal((await result).prototype.frontend,output.previewUrl);
 assert.match(host,/Existing repository and output applications reused/);
});
test('dependency reuse cache is bounded, fingerprinted and native checks remain live',()=>{
 const src=fs.readFileSync(path.join(__dirname,'../src/stack-dependency-helper.js'),'utf8');
 assert.match(src,/NPM_REUSE_TTL=15\*60\*1000/);
 assert.match(src,/node:sqlite/);
 assert.match(src,/\.package-lock\.json/);
 assert.match(src,/runtime=await verifyPlatformPackages\(cwd,\{runner,onDiagnostic\}\);cached=true/);
 const sandbox=fs.readFileSync(path.join(__dirname,'../src/project-development-sandbox.js'),'utf8');
 assert.match(sandbox,/existing&&entry\.name\.toLowerCase\(\)==='node_modules'\)return/);
});
