'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const f=require('../src/ba-document-formats');
test('general document file names and plain UTF-8/UTF-16 evidence are supported',()=>{
 assert.equal(f.sourceExtension('notes.md'),'.md');assert.equal(f.sourceExtension('no-extension'),'.bin');
 assert.equal(f.extractOther(Buffer.from('Business rules in plain text.'),'.md'),'Business rules in plain text.');
 assert.equal(f.extractOther(Buffer.concat([Buffer.from([255,254]),Buffer.from('Requirements in Unicode.','utf16le')]),'.txt'),'Requirements in Unicode.');
});
test('unknown binary documents are not sent to AI as invented text',()=>{
 assert.throws(()=>f.extractOther(Buffer.from([0,255,0,1,2,3,4,5,6,7]),'.doc'),/binary document|binary or encrypted/);
});
