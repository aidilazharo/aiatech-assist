'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const acorn=require('../src/vendor/acorn');
const root=path.join(__dirname,'..');
test('Operation Workspace and VSIX optimizer parse as ES2022 before packaging',()=>{
 for(const name of ['src/repo-sync-workspace.js','scripts/optimize-vsix-assets.js']){
  const source=fs.readFileSync(path.join(root,name),'utf8');
  assert.doesNotThrow(()=>acorn.parse(source,{ecmaVersion:2022,sourceType:'script'}),name);
 }
});
