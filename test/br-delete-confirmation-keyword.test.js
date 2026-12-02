'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
test('all typed BR deletion confirmations require only exact uppercase DELETE',()=>{
 const host=fs.readFileSync(path.join(__dirname,'../src/lib/runtime/extension-runtime.js'),'utf8');
 assert.match(host,/placeHolder:'DELETE'\}\);\s*if\(typed!=='DELETE'\)return;/);
 assert.ok((host.match(/const phrase='DELETE';/g)||[]).length>=4);
 assert.doesNotMatch(host,/const phrase='DELETE (?:DRAFT|EVERYWHERE|BR) /);
 assert.doesNotMatch(host,/const phrase=\x60DELETE HISTORICAL JIRA /);
 assert.doesNotMatch(host,/const phrase=grouped\?'DELETE /);
 assert.match(host,/if\(typed!==phrase\)/);
});
