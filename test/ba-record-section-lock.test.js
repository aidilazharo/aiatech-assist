'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
const code=source.slice(source.indexOf('function atgvIndependentBRSourceAction'),source.indexOf('function atgvIndependentBRHeader(workflow'));
const {atgvIndependentBRSourceAction,atgvIndependentBRSectionsReady}=new Function(code+'return {atgvIndependentBRSourceAction,atgvIndependentBRSectionsReady};')();
test('source button toggles without starting a new cycle',()=>{
 assert.equal(atgvIndependentBRSourceAction({source:''}),'upload');
 assert.equal(atgvIndependentBRSourceAction({source:'BRD.pdf'}),'replace-source');
});
test('all section bodies remain locked until publication is verified',()=>{
 const prepared={source:'BRD.pdf',reviewConfirmed:true,requirements:[{}],planApproved:true,preflightSaved:true};
 const partial={...prepared,journalExists:true,completedCount:1,requirementCount:2,publicationComplete:false};
 assert.equal(atgvIndependentBRSectionsReady(undefined),false);
 assert.equal(atgvIndependentBRSectionsReady(prepared),false);
 assert.equal(atgvIndependentBRSectionsReady(partial),false);
 assert.equal(atgvIndependentBRSectionsReady({...partial,completedCount:2,publicationComplete:'true'}),false);
 assert.equal(atgvIndependentBRSectionsReady({...partial,completedCount:2,publicationComplete:true}),true);
 assert.match(source,/d\.dataset\.locked=String\(!sectionsReady\);d\.open=false/);
 assert.match(source,/summary\.addEventListener\('click',event=>\{if\(d\.dataset\.locked==='true'\)event\.preventDefault\(\);\}/);
 assert.match(source,/summary\.addEventListener\('keydown',event=>\{if\(d\.dataset\.locked==='true'&&\['Enter',' '\]\.includes\(event\.key\)\)event\.preventDefault\(\);\}/);
 assert.match(source,/atgv-independent-section-progress/);
 assert.match(source,/atgv-independent-spinner/);
});
