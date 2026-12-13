'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {assertSourceFileSize}=require('../src/repo-sync-pr');
test('Workspace source files are supported above 20 MiB up to GitHub 100 MiB limit',()=>{
 for(const size of [0,20*1024*1024+1,50*1024*1024,100*1024*1024])assert.doesNotThrow(()=>assertSourceFileSize(size,'assets/data.bin'));
 assert.throws(()=>assertSourceFileSize(100*1024*1024+1,'assets/data.bin'),/100 MiB.*Git LFS/);
 assert.throws(()=>assertSourceFileSize(NaN,'assets/data.bin'),/Invalid source file size/);
});
