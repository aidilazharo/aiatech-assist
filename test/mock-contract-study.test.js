'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {fixtures,study}=require('../src/mock-contract-study');
const {render}=require('../src/stack-mock-preview');
const response=schema=>({get:{responses:{'200':{content:{'application/json':{schema}}}}}});
const doc={openapi:'3.0.0',paths:{
 '/api/items':response({type:'object',properties:{items:{type:'array',items:{type:'string'}},count:{type:'integer',example:98765},name:{type:'string',example:'live secret'}}}),
 '/api/auth/token':response({type:'string'}),
 '/api/unknown':{post:{responses:{}}},
 '/api/complex':response({type:'string',enum:['real-value']})
}};
test('schema-based mock data never copies source examples or invents mutation responses',()=>{
 const result=fixtures(doc);
 assert.deepEqual(JSON.parse(JSON.stringify(result)),{'/api/items':{items:[],count:0,name:'MOCK'}});
 const config=render({source:'vite.config.ts',port:5173,contractResponses:result});
 assert.match(config,/Object.hasOwn\(contractResponses, pathname\)/);
 assert.ok(config.includes('/api/items'));
 assert.ok(!config.includes('live secret'));
 assert.match(config,/status = 501/);
});
test('static source study reports unresolved routes and skips secret environment files',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-contract-'));
 try{
  await fs.writeFile(path.join(root,'openapi.json'),JSON.stringify(doc));
  await fs.writeFile(path.join(root,'api.ts'),"fetch('/api/items');fetch('/api/missing');");
  await fs.writeFile(path.join(root,'.env'),"SECRET='/api/private'");
  const info=await study(root);
  assert.equal(info.filesStudied,2);
  assert.deepEqual(info.unresolved,['/api/missing']);
  assert.equal(info.responses['/api/items'].count,0);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
