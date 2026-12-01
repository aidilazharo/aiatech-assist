'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
const code=source.slice(source.indexOf('function atgvIndependentBRSourceAction'),source.indexOf('function atgvIndependentBRHeader(workflow'));
const {atgvIndependentBRSourceAction,atgvIndependentBRSectionsReady}=new Function(code+'return {atgvIndependentBRSourceAction,atgvIndependentBRSectionsReady};')();
test('source button toggles without starting a new cycle',()=>{
 assert.equal(atgvIndependentBRSourceAction({source:''}),'upload');
 assert.equal(atgvIndependentBRSourceAction({source:'BRD.pdf'}),'replace-source');
});
test('all section bodies remain locked until preparation is complete',()=>{
 const ready={source:'BRD.pdf',reviewConfirmed:true,requirements:[{}],planApproved:true,preflightSaved:true};
 assert.equal(atgvIndependentBRSectionsReady(ready),true);
 for(const key of Object.keys(ready))assert.equal(atgvIndependentBRSectionsReady({...ready,[key]:null}),false,key);
 assert.equal(atgvIndependentBRSectionsReady({...ready,requirements:[]}),false);
 assert.match(source,/d\.dataset\.locked=String\(!sectionsReady\);d\.open=false/);
 assert.match(source,/atgv-independent-section-progress/);
 assert.match(source,/atgv-independent-spinner/);
});
