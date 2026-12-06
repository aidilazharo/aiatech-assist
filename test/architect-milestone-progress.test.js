'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
const begin=source.indexOf('function architectMilestones('),end=source.indexOf('function renderArchitectMilestoneProgress(',begin);
const sandbox={architectRepositoryVerified:p=>!!p.server,architectPrototypeVerified:p=>!!p.prototype};
vm.runInNewContext(source.slice(begin,end),sandbox);
const prep={stackId:'custom',sha:'a'.repeat(40),root:'/repo',branch:'main'};
const project={techStackId:'custom',techStackPrepared:prep,techStackApproval:{...prep,status:'approved'}};
test('old approval cannot skip missing local prerequisites',()=>{
 const value=p=>sandbox.architectMilestones(p,'custom').percent;
 assert.equal(value({}),0);
 assert.equal(value(project),25);
 assert.equal(value({...project,server:true}),50);
 assert.equal(value({...project,prototype:true}),25);
 assert.equal(value({...project,server:true,prototype:true,techStackApproval:null}),75);
 assert.equal(value({...project,server:true,prototype:true,techStackApproval:{...project.techStackApproval,sha:'b'.repeat(40)}}),75);
 assert.equal(value({...project,server:true,prototype:true}),100);
});
test('four stages remain on one grid row in final stylesheet',()=>{
 const css=fs.readFileSync(path.join(__dirname,'../media/atgv-consistency.css'),'utf8');
 assert.match(css,/grid-template-columns:repeat\(4,minmax\(0,1fr\)\)!important/);
 assert.match(css,/grid-row:1!important/);
});
