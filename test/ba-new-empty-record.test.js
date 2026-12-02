'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
test('new record path cannot resume, replace or upload existing BR data',async()=>{
 const source=read('src/ba-independent-cycle-workspace.js'),host=read('src/lib/runtime/extension-runtime.js'),ui=read('media/start.js');
 const branch=host.slice(host.indexOf("case 'createBusinessRequirements':"),host.indexOf('let identity;',host.indexOf("case 'createBusinessRequirements':")));
 assert.match(branch,/openIndependentBACycles\(projectId,\{createImmediately:true,openUpload:false\}\)/);
 assert.doesNotMatch(branch,/refreshBARegister|startOrRestart\(/);
 assert.match(source,/const row=await createBlankRecord\(\);await notify/);
 assert.match(source,/await workspace\(row,false,true\)/);
 assert.match(source,/workspace\(await createBlankRecord\(\),false,true\)/);
 const start=source.indexOf("case 'new':{"),end=source.indexOf("case 'archive':",start);
 assert.ok(start>=0&&end>start);
 const selectNew=new Function('row','own','cycleProgress','store','actor','createBlankRecord','remember','ui',
  `return (async()=>{const s=row.state;let personal=false,lastPage=row.pageId;switch('new'){${source.slice(start,end)}}return {row,personal,lastPage};})();`);
 const blank={pageId:'12'};
 for(const [own,progress,shouldArchive] of [[true,0,true],[true,15,false],[false,0,false]]){
  const actions=[],previous={pageId:'11',state:{progress}};
  const store={archiveEmpty:async(row,actor)=>{assert.equal(row,previous);assert.equal(actor,'me');actions.push('archive');}};
  const result=await selectNew(previous,own,state=>state.progress,store,'me',async()=>{actions.push('create');return blank;},async pageId=>actions.push('remember:'+pageId),{setActivePage:pageId=>actions.push('active:'+pageId)});
  assert.equal(result.row,blank);
  assert.deepEqual(result,{row:blank,personal:true,lastPage:'12'});
  assert.deepEqual(actions,shouldArchive?['archive','create','active:12','remember:12']:['create','active:12','remember:12']);
 }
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
