'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {mirrorRemovalPlan,parseTreeEntries}=require('../src/repo-sync-pr');
const {verifyProjection}=require('../src/repo-sync-release-publisher');
test('A is authoritative within scope; protected paths survive',()=>{
 const paths=['src/old.js','src/app.js','RELEASE_0.3.42.md','.github/workflows/ci.yml','.env','node_modules/x','release/old.vsix','release-artifacts/v0.1.0/release.json'];
 assert.deepEqual(mirrorRemovalPlan(paths,['src/app.js'],'.',true),['RELEASE_0.3.42.md','release-artifacts/v0.1.0/release.json','release/old.vsix','src/old.js']);
 assert.deepEqual(mirrorRemovalPlan(paths,['src/app.js'],'src'),['src/old.js']);
});
test('mirror keeps only current generated release payload',()=>{
 assert.deepEqual(mirrorRemovalPlan(['release/old.zip','release/new.zip','release/release.json','release-artifacts/legacy/a'],['release/new.zip','release/release.json'],'.',true),['release-artifacts/legacy/a','release/old.zip']);
});
test('Git tree and index parsers preserve names and executable modes',()=>{
 const sha='a'.repeat(40);
 assert.deepEqual(parseTreeEntries('100755 blob '+sha+'\tpath with spaces.js\0').get('path with spaces.js'),{mode:'100755',sha});
 assert.deepEqual(parseTreeEntries('100755 '+sha+' 0\tpath with spaces.js\0',true).get('path with spaces.js'),{mode:'100755',sha});
 assert.throws(()=>parseTreeEntries('100644 '+sha+' 1\tconflict\0',true));
});
test('strict merged projection rejects obsolete B code',()=>{
 const a={path:'src/app.js',type:'blob',mode:'100644',sha:'a'.repeat(40)};
 const extra={...a,path:'src/old.js'};
 assert.throws(()=>verifyProjection([a],[a,extra],{mirror:true}),/obsolete source path/);
 assert.doesNotThrow(()=>verifyProjection([a],[a,{...extra,path:'.github/workflows/ci.yml'},{...extra,path:'release/release.json'}],{mirror:true}));
});
