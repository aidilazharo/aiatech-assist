'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const css=fs.readFileSync(path.join(__dirname,'../media/start.css'),'utf8');
test('technology stack uses all three columns and full width progress',()=>{
 assert.match(css,/#workView #architectBootstrap \.architect-stepper\{[^}]*grid-template-columns:repeat\(3,minmax\(0,1fr\)\);width:100%/);
 assert.match(css,/#workView #architectBootstrap #architectStackProgress\{width:100%;max-width:none/);
 assert.match(css,/animation:atgvStackRingRotate/);
});
