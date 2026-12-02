'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {projectGithubIdentity,projectGithubRebind,projectConfig}=require('../src/projects');
const {chooseCustomFolder}=require('../src/architect-repository');
const defaults={github:{owner:'aiamalaysia',repo:'my-fow-technology-app-techassists'}};
const previous={id:'tech-cockpit',settings:{github:{owner:'aidilazharo',repo:'tech-cockpit-new'},jira:{projectKey:'TC'}},techStackId:'custom',techStackApproval:{status:'approved'}};
test('verified project repo replaces stale owner/name together and clears obsolete local evidence',()=>{
 const {patch,changed}=projectGithubRebind(previous,defaults,defaults.github.owner,defaults.github.repo);
 assert.equal(changed,true);
 assert.equal(projectConfig(patch,defaults).get('github.owner'),defaults.github.owner);
 assert.equal(projectConfig(patch,defaults).get('github.repo'),defaults.github.repo);
 assert.equal(patch.techStackId,'');assert.equal(patch.techStackApproval,null);
 assert.equal(patch.settings.jira.projectKey,'TC');
 assert.equal(previous.settings.github.repo,'tech-cockpit-new');
});
test('unchanged binding preserves approval; inherited repository uses its own default owner',()=>{
 const {patch,changed}=projectGithubRebind(previous,defaults,'aidilazharo','tech-cockpit-new');
 assert.equal(changed,false);assert.equal(patch.techStackApproval.status,'approved');
 assert.deepEqual(projectGithubIdentity({settings:{github:{owner:'old'}}},defaults),defaults.github);
});
test('automatic repository selection never reuses unrelated saved Git checkout',async()=>{
 const projectRoot=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-repo-identity-'));
 try{
  const parent=path.join(projectRoot,'repository'),old=path.join(parent,'tech-cockpit-new'),correct=path.join(parent,defaults.github.repo);
  await fs.mkdir(path.join(old,'.git'),{recursive:true});
  await fs.writeFile(path.join(old,'preserve.txt'),'old project data');
  const map=new Map([['atgvAssist.localRepo.demo',old],['atgvAssist.selectedRepositoryFolder.demo',old]]);
  const state={get:k=>map.get(k),update:async(k,v)=>map.set(k,v)};
  const expected='https://github.com/'+defaults.github.owner+'/'+defaults.github.repo;
  let correctOrigin=expected;
  const developerGit={repository:async root=>({root,remote:root===correct?correctOrigin:'https://github.com/other/unrelated'}),matchesGithubRepo:(remote,owner,repo)=>remote==='https://github.com/'+owner+'/'+repo};
  const options={projectRoot,githubOwner:defaults.github.owner,githubRepo:defaults.github.repo,developerGit};
  assert.equal(await chooseCustomFolder(state,'demo',options),'');
  await fs.mkdir(path.join(correct,'.git'),{recursive:true});
  assert.equal(await chooseCustomFolder(state,'demo',options),correct);
  correctOrigin='https://github.com/other/unrelated';
  await assert.rejects(chooseCustomFolder(state,'demo',options),/different GitHub origin/);
  assert.equal(await fs.readFile(path.join(old,'preserve.txt'),'utf8'),'old project data');
 }finally{await fs.rm(projectRoot,{recursive:true,force:true});}
});
