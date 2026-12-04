'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const m=require('../src/br-mock-contract'),overlay=require('../src/stack-mock-preview');
const spec={resources:[{path:'/api/v1/products',methods:['GET','POST','PATCH','DELETE'],idField:'id',idKind:'uuid',listKey:'items',recordKey:'',fields:{name:{type:'string',required:true,default:''}},seed:[{name:'Example product'}],createStatus:201,deleteStatus:204}]};
test('BR mock list and create use the same persistent data store; unsupported routes fail closed',()=>{
 const contract=m.parse(spec),data=new Map();let id=0;
 const store={read:k=>data.get(k),write:(k,v)=>data.set(k,JSON.parse(JSON.stringify(v)))};
 const api=m.createApi(contract,store,()=>String(++id));
 const ask=(method,pathname='/api/v1/products',body)=>api({method,pathname,body});
 assert.equal(ask('GET').body.total,1);
 assert.equal(ask('POST',undefined,{name:''}).status,400);
 const created=ask('POST',undefined,{name:'New synthetic product'});
 assert.equal(created.status,201);
 assert.equal(ask('GET').body.total,2);
 assert.equal(m.createApi(contract,store,()=>String(++id))({method:'GET',pathname:'/api/v1/products'}).body.total,2);
 assert.equal(ask('GET','/api/v1/auth/session'),null);
 assert.equal(ask('POST',undefined,{name:'Other',role:'admin'}).status,400);
 assert.equal(ask('DELETE','/api/v1/products/'+created.body.id).status,204);
 assert.equal(ask('GET').body.total,1);
});
test('reserved paths, unreferenced routes and missing contracts are rejected',()=>{
 assert.throws(()=>m.parse({resources:[{...spec.resources[0],path:'/api/v1/auth/session'}]}),/reserved/);
 assert.throws(()=>m.assertSource(m.parse(spec),[{content:"fetch('/api/v1/other')"}]),/not referenced/);
 assert.throws(()=>m.assertSource(m.parse({resources:[]}),[{content:"fetch('/api/v1/products')"}]),/no mock contract/);
 assert.equal(m.assertSource(m.parse(spec),[{content:"fetch('/api/v1/products')"}]).resources.length,1);
});
test('Vite overlay keeps existing profile, disabled real proxy and generated SQLite mock',()=>{
 const s=overlay.render({source:'vite.config.ts',port:5173,profile:'tech-cockpit',brMockContract:spec,brMockStore:require('node:path').resolve('synthetic.sqlite')});
 assert.match(s,/DatabaseSync/);assert.match(s,/response\.status === 501/);assert.match(s,/proxy: \{\}/);
 assert.match(s,/\/api\/v1\/products/);
});
test('mock collection readiness rejects missing endpoint and wrong response envelope',async()=>{
 const contract=m.parse(spec);
 const headers={get:()=> 'true'};
 await assert.rejects(m.verify('http://127.0.0.1:5173/',contract,async()=>({ok:false,status:501,headers})),/HTTP 501/);
 await assert.rejects(m.verify('http://127.0.0.1:5173/',contract,async()=>({ok:true,headers,json:async()=>({data:[]})})),/does not match/);
 await m.verify('http://127.0.0.1:5173/',contract,async()=>({ok:true,headers,json:async()=>({items:[{id:'mock'}]})}));
});

test('mock contract identifies query URLs without requiring unrelated existing endpoints',()=>{
 assert.throws(()=>m.assertSource(m.parse({resources:[]}),[{content:"fetch('/api/v1/products?q=1')"}]),/no mock contract/);
 const original={content:"fetch('/api/v1/existing')"};
 assert.equal(m.assertSource(m.parse(spec),[original,{content:"fetch('/api/v1/products')"}],[original]).resources.length,1);
});
