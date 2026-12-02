'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
test('all media stylesheets keep DataTable column widths content-driven',()=>{
 const folder=path.join(__dirname,'../media');
 for(const filename of fs.readdirSync(folder).filter(x=>x.endsWith('.css'))){
  const css=fs.readFileSync(path.join(folder,filename),'utf8').replace(/\/\*[\s\S]*?\*\//g,'');
  for(const [,selector,body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)){
   if(!selector.includes('.atgv-datatable-table'))continue;
   assert.doesNotMatch(body,/table-layout\s*:\s*fixed\b/,filename+': '+selector);
   for(const [,value] of body.matchAll(/(?:^|;)\s*(?:min-|max-)?width\s*:\s*([^;]+)/g))
    assert.match(value.trim(),/^(?:100%|0|auto|none)$/,filename+': '+selector);
  }
 }
});
test('shared DataTable identifies columns by key rather than position',()=>{
 const source=fs.readFileSync(path.join(__dirname,'../media/atgv-datatables.js'),'utf8');
 assert.match(source,/th\.setAttribute\('data-column-key',column\.key\)/);
 assert.match(source,/cell\.setAttribute\('data-column-key',col\.key\)/);
});
