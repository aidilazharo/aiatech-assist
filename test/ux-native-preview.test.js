'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const native=require('../src/ux-native-preview');
test('native preview discovers output routes and maps screens without fabricating missing pages',()=>{
 const routes=native.discover([{path:'ReactTS_Frontend/src/routes.tsx',content:'const routes=[{path:"br-026",element:<ProductsPage/>},{path:"people",lazy:async()=>({Component:PersonNamesPage})}]'}]);
 assert.deepEqual(native.plan([{name:'Products'},{name:'Person names'},{name:'Reports'}],routes,'BR-026').matches.map(x=>x.route),['/br-026','/people']);
 assert.deepEqual(native.plan([{name:'Reports'}],routes,'BR-026').missing,['Reports']);
 assert.equal(native.url('http://127.0.0.1:5174/','/br-026'),'http://127.0.0.1:5174/br-026');
 assert.throws(()=>native.url('https://example.org','/br-026'),/Unsafe/);
});
