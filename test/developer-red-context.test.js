'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const red=require('../src/developer-red-context');
const isTestPath=p=>/\.test\./.test(p);
test('RED recovery explicitly requires executable tests for already implemented behavior',()=>{
 const prompt=red.compactPrompt({brId:'BR-026',revision:1,criterion:{id:'AC-01',description:'Enter product details',acceptance:'Product name can be entered'},brText:'Product name is required',source:{previews:[]},discovery:[],feedback:'files count: 0',attempt:1});
 assert.match(prompt,/nonempty JSON files array/);assert.match(prompt,/genuine passing test/);assert.match(prompt,/Never fabricate failures/);assert.match(prompt,/files count: 0/);assert.match(prompt,/Product name can be entered/);
});
test('focused RED context includes relevant implementation and existing tests while protecting all paths',async()=>{
 const files=['frontend/src/features/products/product-form.tsx','frontend/src/features/products/product-form.test.tsx','frontend/src/App.tsx','frontend/src/other.ts','frontend/src/credentials.ts'];
 const result=await red.context({worktree:'/fixture',criterion:{description:'Enter product details'},brId:'BR-026',source:{previews:[]},git:async()=>files.join('\0'),readSource:async(_,name)=>'complete contents of '+name,isTestPath});
 assert.deepEqual(result.files,files);
 assert.ok(result.focusedPaths.includes(files[0]));assert.ok(result.focusedPaths.includes(files[1]));assert.ok(!result.focusedPaths.includes(files[4]));
 assert.equal(result.previews.find(row=>row.path===files[0]).content,'complete contents of '+files[0]);
});
test('RED compact recovery excludes oversized or unsafe source instead of truncating it',async()=>{
 const result=await red.context({worktree:'/fixture',criterion:{description:'Product validation'},brId:'BR-026',source:{previews:[]},git:async()=>'product.ts\0product.test.ts\0',readSource:async(_,name)=>{if(isTestPath(name))throw Error('unsafe');return 'x'.repeat(19000);},isTestPath});
 assert.deepEqual(result.previews,[]);
});
