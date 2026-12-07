'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const logo=require('../src/branding-logo');
test('embedded AIA mark matches original PNG byte for byte',()=>{
 const original=fs.readFileSync(path.join(__dirname,'../media/atgv-mark.png'));
 assert.deepEqual(Buffer.from(logo.base64,'base64'),original);
 assert.equal(logo.dataUri,'data:image/png;base64,'+logo.base64);
});
test('dashboard and startup headers use the embedded logo and image-only data CSP',()=>{
 const html=fs.readFileSync(path.join(__dirname,'../src/lib/webview/dashboard-html.js'),'utf8');
 assert.ok(html.includes("const brand=require('../../branding-logo').dataUri;"));
 assert.ok(html.includes('img-src ${webview.cspSource} data:;'));
 assert.ok(!html.includes("'media','atgv-mark.png'"));
 assert.equal((html.match(/src="\$\{brand\}"/g)||[]).length,5);
});
