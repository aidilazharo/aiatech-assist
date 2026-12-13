'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {parseHeads,branchList,selectedTree,redact}=require('../src/repo-sync-branch-batch');
const sha='a'.repeat(40),entry={mode:'100644',sha};
test('batch excludes main, retains all other branches including release',()=>{
 const heads=parseHeads(['main','MAIN','development','BR-001','release/v1'].map(b=>sha+'\trefs/heads/'+b).join('\n'));
 assert.deepEqual(branchList(heads),['development','BR-001','release/v1']);
});
test('snapshot removes stale eligible files but preserves protected destination files',()=>{
 const source=new Map([['src/new.js',entry],['.env',entry],['.github/workflows/a.yml',entry]]);
 const dest=new Map([['src/old.js',entry],['.env',entry],['.github/workflows/b.yml',entry]]);
 assert.deepEqual([...selectedTree(source,dest).keys()].sort(),['.env','.github/workflows/b.yml','src/new.js']);
});
test('unsafe eligible entries and case collisions are rejected',()=>{
 assert.throws(()=>selectedTree(new Map([['src/link',{...entry,mode:'120000'}]]),new Map()),/Unsupported/);
 assert.throws(()=>selectedTree(new Map([['A',entry],['a',entry]]),new Map()),/Conflicting/);
});

test('transfer diagnostic keeps actionable server errors and removes PATs',()=>{
 const token='ghp_'+'x'.repeat(36),encoded=Buffer.from('x-access-token:'+token).toString('base64');
 const reason=redact({stderr:'remote: rejected branch because of policy\n'+token+'\nAuthorization: basic '+encoded+'\nhttps://user:password@github.com/org/repo\n'+('detail '.repeat(120))+'GH001 Large files detected'},[token]);
 assert.match(reason,/rejected branch because of policy/);
 assert.match(reason,/GH001 Large files detected/);
 assert.ok(!reason.includes(token));
 assert.ok(!reason.includes(encoded));
 assert.ok(!reason.includes('user:password'));
});
