'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const artifacts=require('../src/project-artifacts');
const sources=require('../src/project-source-artifacts');
const content=require('../src/project-artifact-content');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
async function fixture(t){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-project-artifacts-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));return root;
}
test('artifact layout and original document with visual preview preserve verified provenance',async t=>{
 const root=await fixture(t),base=await artifacts.ensure(root);
 for(const name of ['references','generated','evidence','private','logs','content','roles','context'])assert.ok((await fs.stat(path.join(base,name))).isDirectory());
 const bytes=Buffer.from('%PDF-1.7\nsample test source'),digest=sha(bytes);
 let calls=0;
 const execute=async(bin,args)=>{assert.equal(bin,'pdftoppm');calls++;await fs.writeFile(args.at(-1)+'-1.png',Buffer.from('fixture preview'));};
 const result=await sources.saveSource(root,{bytes,name:'BRD.pdf',checksum:digest,execute});
 assert.equal(result.sha256,digest);assert.equal(result.visuals[0].source,'PDF page 1');
 const folder=path.join(base,'references','business-analyst',digest);
 assert.deepEqual(await fs.readFile(path.join(folder,'source.pdf')),bytes);
 assert.equal(result.visuals[0].sha256,sha(await fs.readFile(path.join(folder,'page-1.png'))));
 await sources.saveSource(root,{bytes,name:'BRD.pdf',checksum:digest,execute});assert.equal(calls,1);
 await assert.rejects(sources.saveSource(root,{bytes,name:'BRD.pdf',checksum:'0'.repeat(64),execute}),/checksum/);
 assert.equal(await sources.removeSource(root,digest),true);
 await assert.rejects(fs.stat(folder),{code:'ENOENT'});
});
test('private cycle mirror is account scoped and refuses unauthorized requests',async t=>{
 const root=await fixture(t);
 const state={id:'BR-DRAFT-12345678-1234-1234-1234-123456789abc',title:'Draft',answers:{problem:'draft evidence'},requirements:[]};
 const row={state,revision:1},canView=(_,actor)=>actor==='owner';
 assert.equal(await sources.mirrorCycle(root,row,'other',{canView}),false);
 assert.equal(await sources.mirrorCycle(root,row,'owner',{canView}),true);
 const file=path.join(root,'artifacts','private',sha('owner'),'business-requirements',state.id,'cycle.json');
 const saved=JSON.parse(await fs.readFile(file,'utf8'));assert.equal(saved.answers.problem,'draft evidence');
 assert.equal(await sources.mirrorCycle(root,{...row,revision:2,state:{...state,answers:{problem:'updated'}}},'owner',{canView}),true);
 assert.equal(JSON.parse(await fs.readFile(file,'utf8')).revision,2);
});
test('snapshot includes unified visual evidence without traversing repository or raw logs',async t=>{
 const root=await fixture(t);
 const evidence=path.join(root,'unified-artifacts','development','BR-001','revision-1','visual-regression');
 await fs.mkdir(evidence,{recursive:true});
 await fs.writeFile(path.join(evidence,'reference.png'),'preview');
 await fs.writeFile(path.join(evidence,'raw.log'),'private');
 await fs.mkdir(path.join(root,'repository'));
 await fs.writeFile(path.join(root,'repository','secret.json'),'private');
 const manifest=await content.refresh(root);
 assert.ok(manifest.files.some(x=>x.source.endsWith('reference.png')&&x.role==='software-developer'));
 assert.ok(!manifest.files.some(x=>x.source.endsWith('raw.log')||x.source.startsWith('repository/')));
});
