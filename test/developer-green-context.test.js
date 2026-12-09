'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const green=require('../src/developer-green-context');
const file='ReactTS_Frontend/src/features/products/ProductsPage.br-026-ac-02.test.tsx';
const component='ReactTS_Frontend/src/features/products/ProductsPage.tsx';
const locked=[{relative:file,content:"import { ProductsPage } from './ProductsPage'; expect(records).toHaveLength(1);"}];
test('focus resolves exact locked test import and excludes POC and unrelated test sources',async()=>{
 const files=[file,component,'POC/products.ts','NestJS_Backend/src/products/products.service.ts','ReactTS_Frontend/src/routes.tsx','ReactTS_Frontend/src/features/products/example.test.tsx'];
 const source=await green.sourceContext({worktree:'/repo',criterion:{description:'Create product record',acceptance:'Store product'},brId:'BR-026',lockedTestSources:locked,git:async()=>files.join('\0')+'\0',readSource:async(_,name)=>'source '+name,isTestPath:name=>name.endsWith('.test.tsx')});
 assert.equal(source.previews[0].path,component);assert.deepEqual(source.imports,[component]);
 assert.ok(source.previews.some(x=>x.path.endsWith('products.service.ts')));
 assert.ok(source.previews.every(x=>!x.path.startsWith('POC/')&&!x.path.endsWith('.test.tsx')));
});
test('focused prompt retains locked test bytes, actual failure and production files',()=>{
 const prompt=green.compactPrompt({brId:'BR-026',revision:1,stackId:'custom',criterion:{id:'AC-02'},brText:'Create records',source:{previews:[{path:component,content:'export function ProductsPage() {}'}],imports:[component]},lockedTestSources:locked,redEvidence:[{passed:false,failureDetails:'expected [] to have a length of 1',logs:'button disabled'}],rejectedManifestFeedback:'manifest rejected (files count: 0)'});
 assert.match(prompt,/NONEMPTY files array/);assert.match(prompt,/expected \[\] to have a length of 1/);assert.match(prompt,/expect\(records\).toHaveLength\(1\)/);assert.match(prompt,/export function ProductsPage/);assert.match(prompt,/Never change, skip or weaken tests/);assert.match(prompt,/existing authorization/);
});
test('empty manifest distinct from test or provider failure',()=>{
 assert.ok(green.isEmptyManifest('AI generation recovery exhausted: manifest rejected (files count: 0); required nonempty bounded files array'));
 assert.equal(green.isEmptyManifest('AssertionError: expected 1'),false);
 assert.equal(green.isEmptyManifest('provider timeout'),false);
});
