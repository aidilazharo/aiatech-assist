'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),review=require('../src/shared-ux-review');
test('cross-device review refuses wrong BR, issue or malformed files',()=>{
 const scope={key:'TC-1',brId:'BR-026',issueId:'123'};
 assert.throws(()=>review.validate({schema:1,...scope,issueId:'124',files:[]},scope),/identity/);
 assert.throws(()=>review.validate({schema:1,...scope,files:[{name:'../secret.json',sha:'a'.repeat(64),data:'YQ=='}]},scope),/Invalid shared design file/);
 assert.throws(()=>review.validate({schema:1,...scope,files:[{name:'wireframe.json',sha:'a'.repeat(64),data:'YQ=='}]},scope),/checksum/);
});
