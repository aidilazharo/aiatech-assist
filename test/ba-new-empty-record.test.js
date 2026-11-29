'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
test('new record path cannot resume, replace or upload existing BR data',()=>{
 const source=read('src/ba-independent-cycle-workspace.js'),host=read('src/lib/runtime/extension-runtime.js'),ui=read('media/start.js');
 const branch=host.slice(host.indexOf("case 'createBusinessRequirements':"),host.indexOf('let identity;',host.indexOf("case 'createBusinessRequirements':")));
 assert.match(branch,/openIndependentBACycles\(projectId,\{createImmediately:true,openUpload:false\}\)/);
 assert.doesNotMatch(branch,/refreshBARegister|startOrRestart\(/);
 assert.match(source,/const row=await createBlankRecord\(\);await notify/);
 assert.match(source,/await workspace\(row,false,true\)/);
 assert.match(source,/workspace\(await createBlankRecord\(\),false,true\)/);
 assert.match(source,/case 'new':\{\s*row=await createBlankRecord\(\);personal=true;await remember\(row.pageId\);lastPage=row.pageId;break;/);
 assert.match(ui,/No business documents uploaded\./);
});
test('fresh record rejects a mismatched or nonempty remote response',async()=>{
 const source=read('src/ba-independent-cycle-workspace.js');
 const block=source.slice(source.indexOf('async function createBlankRecord('),source.indexOf('async function workspace('));
 const blank={ownerId:'a',createdBy:'a',source:null,sourceHistory:[],answers:{problem:''},review:null,requirements:[]};
 const get=state=>new Function('guard','store','actor',block+';return createBlankRecord;')(async()=>{}, {create:async()=>({state})}, 'a')();
 assert.deepEqual((await get(blank)).state,blank);
 for(const change of [{ownerId:'b'},{source:{name:'old.pdf'}},{answers:{problem:'old'}},{requirements:[{}]},{review:{}},{publicationIntent:{}}])await assert.rejects(get({...blank,...change}),/empty record/);
});
