'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {execFileSync}=require('node:child_process');
const pipeline=require('../src/developer-br-pipeline');
const tdd=require('../src/developer-tdd');

test('repository metadata and protected source cannot poison the Full Development preflight checkpoint',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-protected-source-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 execFileSync('git',['init','--quiet',root],{windowsHide:true});
 const allowed=['NestJS_Backend/src/main.ts','ReactTS_Frontend/src/App.tsx','ReactTS_Frontend/src/App.test.tsx','ReactTS_Frontend/package.json'];
 const protectedPaths=[
  '.github/skills/refresh-deps/scripts/outdated-report.mjs',
  '.github/skills/security-review-full/scripts/licence-check.mjs',
  '.github/skills/security-review-full/scripts/osv-check.mjs',
  '.vscode/tasks.json','.atgv/state.json','NestJS_Backend/.env.example',
  'NestJS_Backend/secrets/config.json','NestJS_Backend/credentials/token.json',
  'NestJS_Backend/node_modules/example/index.js','ReactTS_Frontend/package-lock.json',
  'POC/src/App.tsx','NestJS_Backend/server.crt','NestJS_Backend/secret/data.json'
 ];
 for(const relative of [...allowed,...protectedPaths]){
  const target=path.join(root,relative);
  await fs.mkdir(path.dirname(target),{recursive:true});
  await fs.writeFile(target,relative.endsWith('.json')?'{}':'// fixture\n');
 }
 execFileSync('git',['-C',root,'add','-f','--','.'],{windowsHide:true});
 const source=await pipeline.snapshotSource(root,100);
 assert.deepEqual([...source.files].sort(),[...allowed].sort());
 assert.deepEqual(source.previews.map(x=>x.path).sort(),[...allowed].sort());
 // Same source-extension and lockfile filtering used by the host's preflight.
 const candidates=source.files.filter(name=>/\.(?:js|jsx|ts|tsx|mjs|cjs|json|html|css|sql|py|go|java|cs|php|rb|vue|svelte)$/i.test(name)&&!/lock(?:file)?\.(?:json|yaml|yml)$/i.test(name));
 const checkpoint=await tdd.captureCheckpoint(root,candidates);
 assert.deepEqual(Object.keys(checkpoint.files).sort(),[...allowed].sort());
 assert.equal(await tdd.verifyCheckpoint(root,checkpoint),true);
 for(const relative of protectedPaths){
  assert.equal(await fs.readFile(path.join(root,relative),'utf8'),relative.endsWith('.json')?'{}':'// fixture\n');
 }
 // Existing metadata remains present but is not valid generated source.
 const protectedScript=protectedPaths[0];
 assert.throws(()=>pipeline.parseFileResponse(JSON.stringify({files:[{path:protectedScript,content:'// rejected'}]}),{requireUnitTest:false}),/protected.*\.github.*manifest entry 1/i);
 await assert.rejects(tdd.captureCheckpoint(root,[allowed[0],protectedScript]),/protected.*\.github.*checkpoint entry 2/i);
 await assert.rejects(pipeline.writeGenerated(root,[{path:protectedScript,content:'// rejected'}]),/protected/i);
 assert.equal(await fs.readFile(path.join(root,protectedScript),'utf8'),'// fixture\n');
 await fs.writeFile(path.join(root,allowed[0]),'// changed\n');
 await assert.rejects(tdd.verifyCheckpoint(root,checkpoint),/changed/i);
});

test('protected path diagnostics redact untrusted credential filenames and retain strict path validation',()=>{
 for(const bad of ['.github/workflows/ci.yml','Nested/.VSCODE/tasks.json','Nested/.ATGV/state.json','Nested/.env.local','secrets/private-filename.json','Nested/credentials/private-filename.json','key.pem','key.lock']){
  assert.throws(()=>pipeline.safeRelative(bad),error=>error.code==='ATGV_PROTECTED_SOURCE_PATH'&&/Generated file path is protected/.test(error.message)&&!error.message.includes('private-filename'));
 }
 assert.throws(()=>pipeline.safeRelative('../escape.ts'),/Unsafe/);
 assert.throws(()=>pipeline.safeRelative('POC/src/main.ts'),/POC paths/);
 assert.equal(pipeline.safeRelative('NestJS_Backend/src/main.ts'),'NestJS_Backend/src/main.ts');
});
