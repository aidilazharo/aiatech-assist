'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const css=fs.readFileSync(path.join(__dirname,'../media/atgv-consistency.css'),'utf8');
const compact=css.slice(css.indexOf('/* Shared single-line controls: one border-box height'));
test('single-line native fields and custom BR dropdowns use the same shared control token',()=>{
 const rule=compact.match(/body :is\(input:not\(\[type\]\)[^{]*\{([^}]+)\}/);
 assert.ok(rule);
 assert.match(rule[0],/select:not\(\[multiple\]\)/);
 assert.match(rule[0],/button\[aria-haspopup="listbox"\]/);
 assert.match(rule[1],/box-sizing:border-box!important/);
 for(const property of ['height','min-height','max-height'])assert.ok(rule[1].includes(property+':var(--atgv-ui-control-height)!important'));
 assert.doesNotMatch(rule[0],/textarea|type="checkbox"|type="radio"|type="range"|type="file"/);
 assert.match(compact,/#uxTicketStatusPicker>button,\.developer-br-rich-trigger/);
});
test('dense workflow rows use compact ring-relative tracks without shrinking circles',()=>{
 assert.match(compact,/--atgv-step-dense-track:calc\(var\(--atgv-step-ring\) \+ 8px\)/);
 assert.match(compact,/--atgv-step-dense-min:calc\(var\(--atgv-step-ring\) \+ 2px\)/);
 assert.match(compact,/grid-template-columns:repeat\(var\(--atgv-dense-count\),minmax\(var\(--atgv-step-dense-min\),var\(--atgv-step-dense-track\)\)\)/);
 assert.match(compact,/developer-br-steps\{--atgv-dense-count:9\}/);
 assert.match(compact,/discovery-workflow\{--atgv-dense-count:10\}/);
 assert.match(compact,/role-circle-steps:has\(>:nth-child\(6\)\)/);
 assert.match(compact,/overflow-x:auto!important/);
 assert.doesNotMatch(compact,/--atgv-step-diameter\s*:/);
 assert.match(compact,/width:max\(0px,calc\(100% - var\(--atgv-step-diameter\)\)\)/);
 assert.match(compact,/data-status="success"/);
 assert.match(compact,/last-child::after\{display:none!important\}/);
});
