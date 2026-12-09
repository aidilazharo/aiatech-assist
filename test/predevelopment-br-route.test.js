'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const draft=require('../src/developer-preview-mode');
test('selected BR uses its verified native or dedicated loopback route and current port',()=>{
 assert.equal(draft.brPreviewRoute('BR-026'),'/br-026');
 assert.equal(draft.brPreviewUrl('http://127.0.0.1:5174/?old=1#home','BR-026','/br-026'),'http://127.0.0.1:5174/br-026');
 assert.equal(draft.brPreviewUrl('http://127.0.0.1:5174/','BR-026','/trm/product-standards'),'http://127.0.0.1:5174/trm/product-standards');
 assert.throws(()=>draft.brPreviewUrl('http://localhost:5173/','BR-026','//example.com'),/stale/);
 assert.throws(()=>draft.brPreviewUrl('https://example.com/','BR-026','/br-026'),/Unsafe/);
 assert.throws(()=>draft.brPreviewUrl('http://localhost:5173/','BR-026','/br-027'),/stale/);
});
test('route and navigation evidence reject generic and wrong-BR links',()=>{
 const routes={path:'src/routes.tsx',content:"export const routes=[{path:'br-026',lazy:()=>import('./BrPage')}]"},
 nav={path:'src/app-shell/nav-items.ts',content:"export const nav=[{to:'/br-026',label:'BR-026 Products',permission:'products:read'}]"};
 const both=draft.brRouteEvidence([routes,nav],'/br-026');
 assert.equal(both.registered,true);assert.equal(both.linked,true);
 assert.equal(draft.brRouteEvidence([routes],'/br-026').linked,false);
 assert.equal(draft.brRouteEvidence([{...routes,content:"// path:'br-026', lazy:()=>import('./BrPage')"} ,nav],'/br-026').registered,false);
 assert.equal(draft.brRouteEvidence([{...routes,content:"{path:'br-026'}, {path:'home',element:<Home/>}"} ,nav],'/br-026').registered,false);
 assert.equal(draft.brRouteEvidence([routes,nav],'/br-027').linked,false);
});
