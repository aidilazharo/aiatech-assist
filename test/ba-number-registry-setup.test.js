'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const setup=require('../src/ba-number-registry-setup'),ledger=require('../src/ba-shared-number-ledger');
const projectScope=ledger.scope('https://demo.atlassian.net','101');
test('visible floor includes every page and rejects incomplete inventory',async()=>{
 const issue=(key,summary)=>({key,fields:{project:{id:'101',key:'DEMO'},summary}});
 const args={site:'https://demo.atlassian.net',auth:{},projectId:'101',projectKey:'DEMO',
 request:async(url,{data})=>data.nextPageToken?{issues:[issue('DEMO-2','BR-031 Next')],isLast:true}:{issues:[issue('DEMO-1','BR-009 First')],isLast:false,nextPageToken:'next'}};
 assert.equal(await setup.visibleFloor(args),31);
 await assert.rejects(setup.visibleFloor({...args,request:async()=>({issues:[],isLast:false})}),/Incomplete/);
});
test('registry provisioning requires admin and historical floor and is idempotent',async()=>{
 let page,creates=0;
 const args={projectScope,spaceId:'2',actor:'a',identity:async()=>({me:'a',scope:'jira-confluence'}),
 verifyAdmin:async()=>true,listPages:async()=>page?[page]:[],readPage:async()=>structuredClone(page),
 createPage:async({title,bodyHtml})=>{creates++;page={id:'1',spaceId:'2',title,status:'current',version:{number:1},body:{storage:{value:bodyHtml}}};return page;},
 readFloor:async()=>31,historicalFloor:35,confirmed:true};
 await assert.rejects(setup.provision({...args,verifyAdmin:async()=>false}),/administrator/);
 await assert.rejects(setup.provision({...args,historicalFloor:30}),/below/);
 await assert.rejects(setup.provision({...args,confirmed:false}),/Explicit/);
 assert.equal((await setup.provision(args)).state.highWater,35);
 assert.equal((await setup.provision({...args,historicalFloor:99})).state.highWater,35);
 assert.equal(creates,1);
});
