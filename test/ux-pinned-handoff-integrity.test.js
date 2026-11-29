'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const contract=require('../src/ux-screen-contract');
const {designContentSha,verifyDesignFiles}=require('../src/git-handoff-coordinator');
const project=require('../src/project-ux-prototype');
const exporter=require('../src/ux-prototype-export');
const screen={name:'Person names',components:[
 'Add form: associated Person name label, text input, guidance 1–80 characters after trimming, and Add button.',
 'Names region: empty message ‘No names yet’.',
 'Edit and Delete buttons with accessible names.',
 'Inline editing: Save and Cancel buttons.'
],interactions:[]};
const source={hasDesign:true,style:{colors:{accent:'#d31145'}}};
test('pinned visual contract survives changed repository palette, project contribution and renderer',()=>{
 const pinned=contract.pin(screen,source);
 assert.ok(pinned.visualContract);
 const changed={hasDesign:true,style:{colors:{accent:'#123456'}}};
 assert.equal(contract.resolve(pinned,changed).palette.accent,'#d31145');
 const record={exists:true,status:'approved',key:'TC-712',sourceStoryKey:'TC-712',revisionNumber:2,repositorySource:changed,prototype:{screens:[pinned]}};
 const contribution=project.contribution(record);
 assert.deepEqual(contribution.screens[0].visualContract,pinned.visualContract);
 assert.match(exporter.render(record),/--accent:#d31145/);
 assert.throws(()=>contract.resolve({...pinned,visualContract:{...pinned.visualContract,max:81}},source),/checksum mismatch/);
 assert.throws(()=>contract.resolve({...pinned,name:'Different screen'},source),/Invalid pinned/);
 assert.equal(contract.resolve({...screen,visualContract:null},source),null);
});
test('Git handoff integrity checks exact approved source including trailing whitespace',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-design-integrity-'));
 const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
 try{
  git('init','-b','main');git('config','user.name','Test');git('config','user.email','test@example.invalid');git('config','core.autocrlf','false');
  const relative='src/atgv-design/tc-712/Screens.tsx',file=path.join(root,relative);
  await fs.mkdir(path.dirname(file),{recursive:true});
  const text='export const label = "Person names";\n\n';
  await fs.writeFile(file,text);git('add','--',relative);git('commit','-m','Approved design');
  const original=git('rev-parse','HEAD');
  const meta={storyKey:'TC-712',sourceFiles:[relative],contentSha:designContentSha([[relative,text]])};
  assert.equal(await verifyDesignFiles(root,original,meta),true);
  await fs.writeFile(file,text.trimEnd()+'\n');git('add','--',relative);git('commit','-m','Changed whitespace');
  await assert.rejects(verifyDesignFiles(root,git('rev-parse','HEAD'),meta),/checksum mismatch/);
  await assert.rejects(verifyDesignFiles(root,original,{...meta,sourceFiles:[relative,relative]}),/Invalid approved frontend/);
  await assert.rejects(verifyDesignFiles(root,original,{...meta,sourceFiles:['../secret.ts']}),/Unsafe approved frontend/);
  git('rm','--',relative);git('commit','-m','Removed file');
  await assert.rejects(verifyDesignFiles(root,git('rev-parse','HEAD'),meta),/missing or not regular/);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
