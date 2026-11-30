'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const {prepareSourceCheckout,fastForwardCleanCheckout}=require('../src/repo-sync-pr');
const git=(args,cwd)=>execFileSync('git',args,{cwd,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
function setup(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'atgv-ab-refresh-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const upstream=path.join(root,'upstream'),a=path.join(root,'A'),b=path.join(root,'B');
 fs.mkdirSync(upstream);git(['init','-b','main'],upstream);
 for(const [key,value] of [['user.name','ATGV Test'],['user.email','atgv@example.invalid']])git(['config',key,value],upstream);
 fs.writeFileSync(path.join(upstream,'keep.txt'),'original');git(['add','.'],upstream);git(['commit','-m','initial'],upstream);
 for(const dir of [a,b])git(['clone',upstream,dir],root);
 const original=git(['rev-parse','HEAD'],a);
 fs.writeFileSync(path.join(upstream,'new.txt'),'upstream');git(['add','.'],upstream);git(['commit','-m','upstream change'],upstream);
 const latest=git(['rev-parse','HEAD'],upstream);
 const runner=async(bin,args,{cwd}={})=>{assert.equal(bin,'git');if(args[0]==='remote'&&args[1]==='get-url')return 'https://github.com/Acme/source.git';return git(args,cwd||root);};
 const source={name:'Acme/source',url:'https://github.com/Acme/source.git'};
 return {a,b,original,latest,runner,source};
}
test('clean persistent A and B fast-forward when one commit behind',async t=>{
 const {a,b,latest,runner,source}=setup(t);
 assert.equal(await prepareSourceCheckout({root:a,source,branch:'main',runner,previewOnly:true}),1);
 git(['fetch','origin','main'],b);
 assert.equal(await fastForwardCleanCheckout({root:b,remote:latest,label:'Folder B',runner}),1);
 for(const dir of [a,b]){assert.equal(git(['rev-parse','HEAD'],dir),latest);assert.equal(git(['status','--porcelain'],dir),'');assert.equal(fs.readFileSync(path.join(dir,'new.txt'),'utf8'),'upstream');}
});
test('reviewed A remains pinned when upstream advances; fresh study updates clean A',async t=>{
 const {a,original,latest,runner,source}=setup(t);
 let observed='';
 assert.equal(await prepareSourceCheckout({root:a,source,branch:'main',runner,approvedReview:{sourceSha:original},onUpstreamAdvance:sha=>{observed=sha;}}),0);
 assert.equal(observed,latest);
 await assert.rejects(()=>prepareSourceCheckout({root:a,source,branch:'main',runner,approvedReview:{sourceSha:latest}}),/HEAD changed since review/);
 assert.equal(git(['rev-parse','HEAD'],a),original);
 await prepareSourceCheckout({root:a,source,branch:'main',runner,previewOnly:true});
 assert.equal(git(['rev-parse','HEAD'],a),latest);
});
test('local deletions are preserved when remote advanced',async t=>{
 const {a,original,runner,source}=setup(t);
 fs.unlinkSync(path.join(a,'keep.txt'));
 await assert.rejects(()=>prepareSourceCheckout({root:a,source,branch:'main',runner,previewOnly:true}),/local modifications, deletions or untracked files/);
 assert.equal(git(['rev-parse','HEAD'],a),original);
 assert.equal(fs.existsSync(path.join(a,'keep.txt')),false);
});
test('diverged B and local untracked files are never overwritten',async t=>{
 const {b,latest,runner}=setup(t);
 git(['fetch','origin','main'],b);
 fs.writeFileSync(path.join(b,'local.txt'),'local');
 await assert.rejects(()=>fastForwardCleanCheckout({root:b,remote:latest,label:'Folder B',runner}),/untracked files/);
 git(['add','.'],b);git(['-c','user.name=ATGV Test','-c','user.email=atgv@example.invalid','commit','-m','local commit'],b);
 const local=git(['rev-parse','HEAD'],b);
 await assert.rejects(()=>fastForwardCleanCheckout({root:b,remote:latest,label:'Folder B',runner}),/1 commit\(s\) ahead and 1 behind/);
 assert.equal(git(['rev-parse','HEAD'],b),local);
 assert.equal(fs.readFileSync(path.join(b,'local.txt'),'utf8'),'local');
});

test('reviewed A permits tracked deletions but rejects edits even when upstream advances',async t=>{
 const {a,original,runner,source}=setup(t);
 fs.unlinkSync(path.join(a,'keep.txt'));
 await prepareSourceCheckout({root:a,source,branch:'main',runner,approvedReview:{sourceSha:original}});
 assert.equal(fs.existsSync(path.join(a,'keep.txt')),false);
 fs.writeFileSync(path.join(a,'keep.txt'),'edited');
 await assert.rejects(()=>prepareSourceCheckout({root:a,source,branch:'main',runner,approvedReview:{sourceSha:original}}),/modified or untracked/);
});
