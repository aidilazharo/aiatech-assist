'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const native=require('../src/ux-native-mockup');
test('new screen layout requires concrete controls',()=>{
 assert.throws(()=>native.layout({}),/no concrete/);
 assert.deepEqual(native.layout({fields:[{label:'Product name',type:'text'}],actions:['Create product'],columns:['ID','Product name']}).fields,[{label:'Product name',type:'text',options:[]}]);
});
test('native mockup rejects arbitrary SVG and non-PNG data',()=>{
 assert.equal(native.validSvg('<svg><script>alert(1)</script></svg>'),false);
});
test('existing design cannot silently substitute generic mockups',async()=>{
 await assert.rejects(native.capture({root:'/project',source:{mode:'committed',root:'/repo'},design:{screens:[]}}),/artifacts\/output\/application/);
});

test('mockup JSON response schema explicitly includes concrete layout controls',()=>{
 const {prompt}=require('../src/ux-ticket-designs');
 const issue={key:'TC-1',summary:'Product screen'},approved={entries:[]};
 const mockup=prompt('mockup',issue,approved),wireframe=prompt('wireframe',issue,approved);
 assert.match(mockup,/Return ONLY[^\n]+screens:\[\{name,purpose,components:\[string\],interactions:\[string\],mockupLayout:\{fields:/);
 assert.doesNotMatch(wireframe,/Return ONLY[^\n]+mockupLayout/);
});

test('approved repository fallback requires exact managed synthetic server and identity',async()=>{
 const sha='a'.repeat(40),root=require('node:path').resolve('project'),app=require('node:path').join(root,'repository','demo');
 const source={mode:'committed',repository:'approved-stack-preview',root:app,sha,branch:'main'};
 const state={running:true,mockPreview:true,head:sha,cwd:app,pid:5,previewUrl:'http://127.0.0.1:5176/'};
 const options={root,source,approvedRepository:{root:app,sha,branch:'main'},readServer:()=>state,inside:(a,b)=>a===b,http:async()=>({ok:true,headers:{get:()=> 'true'},json:async()=>({status:'mock',database:'simulated'})})};
 assert.equal((await native.verifySyntheticServer(options)).app,app);
 await assert.rejects(native.verifySyntheticServer({...options,approvedRepository:null}),/verified approved repository identity/);
 await assert.rejects(native.verifySyntheticServer({...options,readServer:()=>({...state,head:'b'.repeat(40)})}),/verified synthetic mock prototype/);
 await assert.rejects(native.verifySyntheticServer({...options,readServer:()=>({...state,mockPreview:false})}),/verified synthetic mock prototype/);
});
