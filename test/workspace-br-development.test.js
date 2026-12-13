'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {allowed,manifest}=require('../src/repo-sync-br-development');
test('BR development only modifies eligible source and fully supplied existing files',()=>{
 for(const name of ['.env','.github/workflows/a.yml','package.json','src/auth.test.js','design/BR-001/handoff.json','../a.js'])assert.equal(allowed(name),false);
 assert.equal(allowed('src/App.tsx'),true);
 const dest=new Map([['src/App.tsx',{mode:'100644'}]]);
 const raw=JSON.stringify({summary:'Update app',files:[{path:'src/App.tsx',content:'export const app = 1;'}]});
 assert.throws(()=>manifest(raw,dest,new Set()),/not supplied/);
 assert.equal(manifest(raw,dest,new Set(['src/App.tsx'])).files.length,1);
 assert.throws(()=>manifest(JSON.stringify({summary:'bad',files:[{path:'src/app.tsx',content:'x'}]}),dest,new Set()),/conflicts/);
});
