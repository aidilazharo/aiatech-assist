'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
test('UX generation and regeneration controls stay compact and horizontal',()=>{
 const css=fs.readFileSync(path.join(__dirname,'../media/start.css'),'utf8').split('/* Keep the UI/UX primary and regenerate actions on one compact row. */').at(-1);
 assert.match(css,/\.ux-design-actions\{display:flex;flex-direction:row;flex-wrap:nowrap/);
 assert.match(css,/min-width:0;height:36px;min-height:36px/);
 assert.match(css,/button\.hidden\{display:none!important\}/);
 assert.match(css,/@media\(max-width:760px\).*flex:1 1 0/);
});
