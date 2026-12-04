'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {scan,assertInspected,BATCH_BYTES}=require('../src/developer-initial-source-scan');
const sha='a'.repeat(40);
function fixture(files){
 const calls=[];
 const git=async(_root,...args)=>{
  if(args[0]==='rev-parse')return sha;
  if(args[0]==='ls-tree')return Object.entries(files).map(([name,content])=>'100644 blob '+sha+' '+Buffer.byteLength(content)+'\t'+name).join('\n');
  if(args[0]==='show'){const name=args[1].slice(41);calls.push(name);return files[name];}
  throw Error('Unexpected git command');
 };
 return {git,calls};
}
const analyze=async batch=>JSON.stringify({summary:'Relevant source',paths:[batch[0].path]});
test('initial scan uses pinned source and excludes secrets; existing replacements require full context',async()=>{
 const f=fixture({'src/App.tsx':'export const App=()=>null;','server/index.js':'export const server=1;','.env':'secret=1'});
 const result=await scan('/project-worktree',{sha,git:f.git,analyze:async()=>JSON.stringify({summary:'Existing app and API',paths:['src/App.tsx']})});
 assert.equal(result.scanned,2);assert.equal(result.paths.length,3);assert.ok(!f.calls.includes('.env'));
 assertInspected([{path:'src/App.tsx'},{path:'src/new.ts'}],result);
 assert.throws(()=>assertInspected([{path:'server/index.js'}],result),/without full source/);
});
test('larger than 1.8 MB runs every bounded batch, prioritizes entry files and limits final context',async()=>{
 const files=Object.fromEntries(Array.from({length:14},(_,i)=>['src/module'+i+'.ts','x'.repeat(160000)]));files['src/App.tsx']='export const App=()=>null;';
 const f=fixture(files),seen=[];let total=0;
 const result=await scan('/project-worktree',{sha,git:f.git,requiredPaths:['src/App.tsx'],analyze:async batch=>{seen.push(batch[0].path);const size=Buffer.byteLength(JSON.stringify(batch));assert.ok(size<=BATCH_BYTES);total+=size;return analyze(batch);}});
 assert.ok(total>1800000);assert.equal(result.scanned,15);assert.equal(seen[0],'src/App.tsx');assert.equal(result.requests,result.batches);assert.ok(result.context['src/App.tsx']);assert.ok(JSON.stringify(result.context).length<112000);
});
test('checkpoint resumes completed batches and rescans only changed files',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-scan-test-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const files={'src/App.tsx':'export const App=()=>null;','src/second.ts':'export const second=1;','src/third.ts':'export const third=3;'},f=fixture(files);
 const options={sha,git:f.git,checkpointRoot:root,checkpointIdentity:'project/account/BR/revision',requiredPaths:['src/App.tsx']};
 const seen=[];await assert.rejects(scan('/project-worktree',{...options,analyze:async batch=>{seen.push(batch[0].path);if(batch[0].path==='src/second.ts')throw Error('interrupted');return analyze(batch);},terminal:e=>e.message==='interrupted'}),/interrupted/);
 assert.deepEqual(seen,['src/App.tsx','src/second.ts']);
 seen.length=0;let result=await scan('/project-worktree',{...options,analyze:async b=>{seen.push(b[0].path);return analyze(b);}});
 assert.deepEqual(seen,['src/second.ts','src/third.ts']);assert.equal(result.reused,1);
 files['src/second.ts']='export const second=2;';seen.length=0;
 result=await scan('/project-worktree',{...options,analyze:async b=>{seen.push(b[0].path);return analyze(b);}});
 assert.deepEqual(seen,['src/second.ts']);assert.equal(result.reused,2);
});
test('timeouts split a batch and rotate attempt indices, terminal failures stop immediately',async()=>{
 const f=fixture({'src/App.tsx':'x'.repeat(30000)}),attempts=[];
 const result=await scan('/project-worktree',{sha,git:f.git,analyze:async(batch,_i,_n,meta)=>{attempts.push(meta);if(meta.bytes>18000)throw Error('timeout');return analyze(batch);}});
 assert.ok(attempts.some(x=>x.depth>0));assert.ok(attempts.every((x,i)=>x.attempt===i));assert.equal(result.scanned,1);
 let calls=0;await assert.rejects(scan('/project-worktree',{sha,git:f.git,terminal:e=>e.message==='forbidden',analyze:async()=>{calls++;throw Error('forbidden');}}),/forbidden/);assert.equal(calls,1);
});
test('escaped multibyte input stays within serialized byte budget',async()=>{
 const f=fixture({'src/App.tsx':'\u0001你"'.repeat(15000)});
 await scan('/project-worktree',{sha,git:f.git,analyze:async batch=>{assert.ok(Buffer.byteLength(JSON.stringify(batch))<=BATCH_BYTES);return analyze(batch);}});
});

test('targeted source scan ranks BR content and dependencies, caps AI requests and reuses project metadata across BRs',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-index-test-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const files=Object.fromEntries(Array.from({length:100},(_,i)=>['src/other'+i+'.ts','export const unrelated=1;']));
 files['src/feature.ts']="import { check } from './shared'; export const reimbursementApproval=check();";
 files['src/shared.ts']='export const check=()=>true;';
 const f=fixture(files),seen=[];
 const options={sha,git:f.git,targeted:true,maxRequests:2,maxFiles:4,indexRoot:root,indexIdentity:'project/account/repo',priorityText:'reimbursement approval'};
 const first=await scan('/project-worktree',{...options,analyze:async batch=>{seen.push(...batch.map(x=>x.path));return JSON.stringify({summary:'review',paths:batch.map(x=>x.path)});}});
 assert.equal(first.scanned,102);assert.equal(first.targetedFiles,4);assert.ok(first.requests<=2);
 assert.ok(seen.includes('src/feature.ts'));assert.ok(seen.includes('src/shared.ts'));assert.ok(first.localOnlyBatches>0);
 assert.equal(first.indexStats.updated,102);
 const second=await scan('/project-worktree',{...options,priorityText:'another BR',analyze});
 assert.equal(second.indexStats.reused,102);assert.equal(second.indexStats.updated,0);
 files['src/shared.ts']='export const check=()=>false;';delete files['src/other99.ts'];
 const changed=await scan('/project-worktree',{...options,analyze});
 assert.equal(changed.indexStats.updated,1);assert.equal(changed.scanned,101);assert.ok(!changed.eligiblePaths.includes('src/other99.ts'));
});
test('model switch is sticky after recovery and exhausted batches fall back to local verified context',async()=>{
 const f=fixture({'src/a.ts':'x'.repeat(25000),'src/b.ts':'y'.repeat(25000),'src/c.ts':'z'.repeat(25000)}),models=[],failures=[];
 const result=await scan('/project-worktree',{sha,git:f.git,targeted:true,modelCount:3,maxRequests:10,onFailure:async event=>failures.push(event),analyze:async(batch,_i,_n,meta)=>{models.push(meta.modelIndex);if(meta.modelIndex===0)throw Error('timeout');return analyze(batch);}});
 assert.deepEqual(models.slice(0,2),[0,1]);assert.ok(models.slice(1).every(x=>x===1));assert.equal(failures[0].reason,'provider timeout');
 const bad=await scan('/project-worktree',{sha,git:f.git,targeted:true,maxRequests:2,analyze:async()=>{throw Error('timeout');}});
 assert.equal(bad.requests,2);assert.equal(bad.aiBatches,0);assert.ok(bad.context['src/a.ts']);assert.ok(bad.findings.some(x=>x.includes('locally indexed only')));
 assert.throws(()=>assertInspected([{path:'src/b.ts'}],{...bad,context:{}}),/without full source/);
});

test('preview context inventories all names but reads only essential full source; post-preview index makes no AI requests',async()=>{
 const files=Object.fromEntries(Array.from({length:100},(_,i)=>['src/module'+i+'.ts','export const v=1;']));
 const f=fixture(files),reads=[];
 const git=async(root,...args)=>args[0]==='ls-files'?Object.keys(files).join('\0')+'\0':f.git(root,...args);
 const {previewContext}=require('../src/developer-initial-source-scan');
 const result=await previewContext('/project-worktree',{sha,git,requiredPaths:['src/module99.ts'],candidatePaths:['src/module0.ts'],read:async name=>{reads.push(name);return files[name];}});
 assert.deepEqual(reads,['src/module99.ts','src/module0.ts']);
 assert.equal(result.paths.length,100);assert.equal(result.scanned,2);
 assertInspected([{path:'src/module99.ts'},{path:'src/new.ts'}],result);
 assert.throws(()=>assertInspected([{path:'src/module1.ts'}],result),/without full source/);
 const index=await scan('/project-worktree',{sha,git,indexOnly:true,analyze:async()=>{throw Error('No AI allowed in local index');}});
 assert.equal(index.scanned,100);assert.equal(index.requests,0);
});
