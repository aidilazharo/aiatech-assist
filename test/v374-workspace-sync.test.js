'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const sync=require('../src/repo-sync-pr');
const workspace=require('../src/repo-sync-workspace');
const pkg=require('../package.json');
const git=(args,cwd)=>execFileSync('git',args,{cwd,encoding:'utf8',windowsHide:true,maxBuffer:8*1024*1024}).trim();
test('ATGV: Workspace command launches its own webview and has a controlled CSP',()=>{
 assert.match(pkg.version,/^\d+\.\d+\.\d+$/);
 assert.equal(pkg.atgvDisplayVersion,pkg.version);
 assert.ok(pkg.activationEvents.includes('onCommand:atgvAssist.workspace'));
 assert.ok(pkg.contributes.commands.some(x=>x.command==='atgvAssist.workspace'&&x.title==='ATGV: Workspace'));
 const content=workspace.workspaceHtml({nonce:'safe-abc',version:'0.3.74',cspSource:'vscode-resource:'});
 assert.match(content,/<h1>ATGV: Workspace<\/h1>/);
 assert.match(content,/nonce-safe-abc/);
 assert.match(content,/Pull & Study Source Code/);
 assert.match(content,/id="selectRepoB"/);
 assert.match(content,/id="baseBranch"/);
 assert.match(content,/id="sourceBranch"/);
 assert.match(content,/id="sourcePrNumber"/);
 assert.match(content,/id="destinationRepo"/);
 assert.match(content,/form-action 'none'; connect-src 'none'/);
 assert.doesNotMatch(content,/https:\/\/github\.com\/[^\s"'<>]+\/pull\/\d+/);
 const code=content.match(/<script nonce="safe-abc">([\s\S]*?)<\/script>/)?.[1];
 assert.ok(code);
 assert.doesNotThrow(()=>new Function(code));
});
test('GitHub repo URLs, base branches, copy scopes and exclusions are validated',()=>{
 assert.equal(sync.githubUrl('https://github.com/Acme/repo-a.git').name,'Acme/repo-a');
 assert.equal(sync.githubUrl('git@github.com:Acme/repo-b.git',{origin:true}).name,'Acme/repo-b');
 assert.throws(()=>sync.githubUrl('https://evil.example/Acme/repo'),/GitHub repository URL/);
 assert.throws(()=>sync.githubUrl('https://github.com/Acme/repo/other'),/GitHub repository URL/);
 assert.equal(sync.scopeName('src\\components'),'src/components');
 assert.equal(sync.scopeName('.'),'.');
 for(const invalid of ['../escape','C:\\Windows','/etc','.git','node_modules','.env','src/../../etc','.github','.github/workflows','tools/action.yaml'])
  assert.throws(()=>sync.scopeName(invalid));
 for(const file of ['.git/config','.env','.env.production','src/private.pem','node_modules/package.json','.github/workflows/release.yml','.github/CODEOWNERS','.github/dependabot.yml','.github/ISSUE_TEMPLATE/bug.yml','.github/actions/ci/action.yml','nested/.GITHUB/workflows/check.yaml','tools/ACTION.YML'])
  assert.equal(sync.isAllowedPath(file),false,file);
 for(const file of ['src/index.js','README.md','docs/guide.md','.github-notes.md'])assert.equal(sync.isAllowedPath(file),true,file);
});
test('PR title, commit and branch describe the source change rather than the branch name',()=>{
 const sha='a'.repeat(40),sourceMessage='fix: validate repository setup scripts';
 const branch=sync.branchName('repo-a',sha,sourceMessage,['src/main.js']);
 assert.equal(branch,'fix/validate-repository-setup-scripts');
 const details=sync.prDetails({source:{name:'Org/repo-a'},destination:{name:'Org/repo-b'},sha,scope:'src',base:'main',branch,count:1,changedFiles:['src/main.js'],sourceBranch:'main',sourceMessage,sourceCommitFiles:['src/main.js']});
 for(const text of [sha,'Org/repo-a','Org/repo-b','PR base: main','Files changed: 1','src/main.js'])
  assert.ok(details.body.includes(text),text);
 assert.equal(details.title,'Validate repository setup scripts');
 assert.equal(details.commit,sourceMessage);
});
test('ATGV Workspace handles separate panel, local folder selection, review and open PR',async()=>{
 const messages=[];let handler,disposed,revealed=0,opened='',created=0;
 const chosen=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'atgv-selected-destination-')));
 const memory=new Map();const secrets={get:async key=>memory.get(key),store:async(key,val)=>memory.set(key,val)};
 const panel={reveal:()=>revealed++,onDidDispose:fn=>{disposed=fn;},webview:{cspSource:'vscode-resource:',html:'',onDidReceiveMessage:fn=>{handler=fn;},postMessage:async data=>messages.push(data)}};
 const fake={
  ViewColumn:{One:1},Uri:{parse:value=>value},
  env:{openExternal:async url=>{opened=url;}},
  window:{createWebviewPanel:(kind,title)=>{assert.equal(kind,'atgvAssist.workspace');assert.equal(title,'ATGV: Workspace');created++;return panel;},
   showOpenDialog:async()=>[{fsPath:chosen}],showWarningMessage:async()=> 'Publish Reviewed PR',showInputBox:async()=> 'ghp_'+'x'.repeat(40)}
 };
 const original=sync.sync;
 try{
  sync.sync=async args=>{assert.equal(path.dirname(args.destinationFolder),chosen);assert.equal(path.basename(args.destinationFolder),'B');assert.equal(args.sourceFolder,path.join(chosen,'A'));
   assert.equal(args.fixedDevelopment,true);
   if(args.previewOnly)return {preview:true,review:{branch:'development',sourceSha:'b'.repeat(40),commitMessage:'Sync source code',prTitle:'Sync source code',prDescription:'- Sync source code'}};
   assert.equal(args.approvedReview.branch,'development');
   assert.equal(args.approvedReview.copilotContributed,true);
   git(['init','-b','development'],args.destinationFolder);
   git(['config','user.name','ATGV Test'],args.destinationFolder);
   git(['config','user.email','atgv@example.invalid'],args.destinationFolder);
   fs.writeFileSync(path.join(args.destinationFolder,'README.md'),'temporary checkout\n');
   git(['add','.'],args.destinationFolder);git(['commit','-m','test checkout'],args.destinationFolder);assert.equal(args.copyScope,'src');assert.equal(args.sourceBranch,'development');assert.ok(args.sourcePat.startsWith('ghp_'));assert.ok(args.destPat.startsWith('ghp_'));return {prUrl:'https://github.com/Acme/repo-b/pull/12',sourceRepo:'Acme/repo-a',sourceSha:'b'.repeat(40),destinationRepo:'Acme/repo-b',base:'main',branch:'development',fileCount:1};};
  const first=workspace.open(fake,{version:pkg.version,secrets,workspaceRoot:'/another/atgv',testConnection:async(repo,pat,kind)=>({repo:repo.name,permission:kind==='Source'?'pull':'push'})});
  assert.equal(first,panel);
  assert.equal(workspace.open(fake),panel);
  assert.equal(revealed,1);assert.equal(created,1);
  await handler({command:'selectRepoB'});
  assert.ok(messages.some(m=>m.type==='repoBSelected'&&m.folder===chosen));
  await handler({command:'createSyncPr',sourceUrl:'https://github.com/Acme/repo-a',destinationUrl:'https://github.com/Acme/repo-b',copyScope:'src'});
  assert.ok(messages.some(m=>m.type==='repoSyncResult'&&!m.success&&/Pull & Study/.test(m.message)));
  await handler({command:'prepareSyncReview',sourceUrl:'https://github.com/Acme/repo-a',destinationUrl:'https://github.com/Acme/repo-b',copyScope:'src'});
  assert.ok(messages.some(m=>m.type==='sourceReviewReady'&&m.review.branch==='development'));
  await handler({command:'publishReviewedSync',branch:'main',commitMessage:'Sync source code',prTitle:'Sync source code',prDescription:'- Sync source code'});
  assert.ok(messages.some(m=>m.type==='repoSyncResult'&&!m.success&&/always pushes to development/.test(m.message)));
  await handler({command:'publishReviewedSync',branch:'development',commitMessage:'Sync source code',copilotContributed:true,prTitle:'Sync source code',prDescription:'- Sync source code'});
  const success=messages.find(m=>m.type==='repoSyncResult'&&m.success&&m.prUrl.endsWith('/12'));
  assert.ok(success,JSON.stringify(messages.filter(m=>m.type==='repoSyncResult')));
  assert.match(success.message,/Source A retained/);
  assert.deepEqual(fs.readdirSync(chosen).sort(),['A','B']);
  assert.ok(fs.existsSync(path.join(chosen,'B','README.md')));
  await handler({command:'openCreatedPr'});
  assert.equal(opened,'https://github.com/Acme/repo-b/pull/12');
 }finally{sync.sync=original;disposed?.();fs.rmSync(chosen,{recursive:true,force:true});}
});
test('sync excludes source GitHub configuration and preserves destination workflows',async t=>{
 try{git(['--version'],process.cwd());}catch{t.skip('Git is unavailable');return;}
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'atgv-workspace-test-'));
 t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
 const source=path.join(temp,'source'),sourceBare=path.join(temp,'source-bare.git');
 const target=path.join(temp,'target'),targetBare=path.join(temp,'target-bare.git');
 fs.mkdirSync(source,{recursive:true});fs.mkdirSync(target,{recursive:true});
 git(['init','-b','main'],source);
 git(['config','user.name','ATGV Test'],source);git(['config','user.email','atgv@example.invalid'],source);
 fs.mkdirSync(path.join(source,'src'),{recursive:true});
 fs.mkdirSync(path.join(source,'.github','workflows'),{recursive:true});
 fs.writeFileSync(path.join(source,'src','main.js'),'module.exports=42;\n');
 fs.writeFileSync(path.join(source,'src','action.yaml'),'name: Source action\n');
 fs.writeFileSync(path.join(source,'README.md'),'Repo A readme\n');
 fs.writeFileSync(path.join(source,'.env'),'DO_NOT_COPY=secret\n');
 fs.writeFileSync(path.join(source,'.github','workflows','release.yml'),'source workflow\n');
 fs.writeFileSync(path.join(source,'.github','CODEOWNERS'),'@source-team\n');
 fs.writeFileSync(path.join(source,'.github','dependabot.yml'),'version: 2\n');
 fs.writeFileSync(path.join(source,'.github','PULL_REQUEST_TEMPLATE.md'),'Source PR template\n');
 fs.mkdirSync(path.join(source,'.github','ISSUE_TEMPLATE'),{recursive:true});
 fs.writeFileSync(path.join(source,'.github','ISSUE_TEMPLATE','bug.yml'),'name: Bug\n');
 fs.writeFileSync(path.join(source,'.github','credentials.json'),'{"token":"do-not-copy"}\n');
 git(['add','--all'],source);git(['commit','-m','Initial Repo A'],source);
 const sourceSha=git(['rev-parse','HEAD'],source);
 git(['init','--bare','-b','main',sourceBare],temp);
 git(['remote','add','origin',sourceBare],source);git(['push','-u','origin','main'],source);
 git(['init','--bare','-b','main',targetBare],temp);
 git(['init','-b','main'],target);
 git(['config','user.name','ATGV Test'],target);git(['config','user.email','atgv@example.invalid'],target);
 fs.writeFileSync(path.join(target,'existing.txt'),'destination-only\n');
 fs.mkdirSync(path.join(target,'.github','workflows'),{recursive:true});
 fs.writeFileSync(path.join(target,'.github','workflows','release.yml'),'Repo B release workflow\n');
 fs.writeFileSync(path.join(target,'.github','workflows','destination-only.yml'),'Retained workflow\n');
 fs.writeFileSync(path.join(target,'.github','FUNDING.yml'),'Retained destination funding\n');
 git(['add','--all'],target);git(['commit','-m','Initial Repo B'],target);
 const originalTargetSha=git(['rev-parse','HEAD'],target);
 git(['remote','add','origin',targetBare],target);git(['push','-u','origin','main'],target);
 let prBody='',prOptions={};
 const githubApi={
  getRepository:async()=>({nameWithOwner:'Acme/repo-b',defaultBranch:'main'}),
  findOpenPr:async()=>'', 
  createPr:async(repo,token,options)=>{
   assert.equal(repo.name,'Acme/repo-b');
   assert.equal(token,'ghp_'+'d'.repeat(40));
   prOptions=options;prBody=options.body;
   return 'https://github.com/Acme/repo-b/pull/17';
  }
 };
 const runner=async(bin,args,{cwd}={})=>{
  if(bin==='gh')throw Error('GitHub CLI must not be invoked by Repo Sync.');
  if(bin==='git'&&args[0]==='clone'){
   git(['clone','--quiet','--branch','main',source,args[args.length-1]],temp);return '';
  }
  if(bin==='git'&&args[0]==='remote'&&args[1]==='get-url')return 'https://github.com/Acme/repo-b.git';
  if(args[0]==='ls-remote')args=args.map(arg=>/^https:\/\/github\.com\/Acme\/repo-b(?:\.git)?$/i.test(arg)?targetBare:arg);
  return git(args,cwd||temp);
 };
 const result=await sync.sync({sourceUrl:'https://github.com/Acme/repo-a',sourceBranch:'main',destinationUrl:'https://github.com/Acme/repo-b',destinationFolder:target,sourcePat:'ghp_'+'s'.repeat(40),destPat:'ghp_'+'d'.repeat(40),runner,githubApi});
 assert.equal(result.prUrl,'https://github.com/Acme/repo-b/pull/17');
 await assert.rejects(()=>sync.sync({sourceUrl:'https://github.com/Acme/repo-a',destinationUrl:'https://github.com/Acme/wrong',destinationFolder:target,sourcePat:'ghp_'+'s'.repeat(40),destPat:'ghp_'+'d'.repeat(40),runner,githubApi}),/Repo B URL differs/);
 assert.equal(result.sourceSha,sourceSha);
 assert.equal(result.base,'main');
 assert.equal(result.fileCount,2);
 assert.match(result.branch,/^chore\/.+/);
 assert.doesNotMatch(result.branch,/-[a-f0-9]{8}$/);
 assert.equal(git(['rev-parse','refs/remotes/origin/main'],target),originalTargetSha);
 assert.equal(fs.readFileSync(path.join(target,'src','main.js'),'utf8'),'module.exports=42;\n');
 assert.equal(fs.readFileSync(path.join(target,'existing.txt'),'utf8'),'destination-only\n');
 assert.equal(fs.readFileSync(path.join(target,'.github','workflows','release.yml'),'utf8'),'Repo B release workflow\n');
 assert.equal(fs.readFileSync(path.join(target,'.github','workflows','destination-only.yml'),'utf8'),'Retained workflow\n');
 assert.equal(git(['show','refs/remotes/origin/main:.github/workflows/release.yml'],target),'Repo B release workflow');
 assert.equal(fs.existsSync(path.join(target,'.github','CODEOWNERS')),false);
 assert.equal(fs.existsSync(path.join(target,'.github','dependabot.yml')),false);
 assert.equal(fs.existsSync(path.join(target,'.github','PULL_REQUEST_TEMPLATE.md')),false);
 assert.equal(fs.existsSync(path.join(target,'.github','ISSUE_TEMPLATE','bug.yml')),false);
 assert.equal(fs.readFileSync(path.join(target,'.github','FUNDING.yml'),'utf8'),'Retained destination funding\n');
 assert.equal(fs.existsSync(path.join(target,'.github','credentials.json')),false);
 assert.equal(fs.existsSync(path.join(target,'.env')),false);
 assert.equal(fs.existsSync(path.join(target,'src','action.yaml')),false);
 assert.deepEqual(git(['diff','--name-only',originalTargetSha,'HEAD'],target).split('\n'),['README.md','src/main.js']);
 assert.equal(prOptions.base,'main');assert.equal(prOptions.branch,result.branch);
 for(const field of [sourceSha,'Acme/repo-a','Acme/repo-b','src/main.js','README.md','Files changed: 2'])
  assert.ok(prBody.includes(field),field);
 // Workspace-specific fixed branch mode: create once, then append commits to
 // the same branch. Source and destination main refs must remain unchanged.
 const opts={sourceUrl:'https://github.com/Acme/repo-a',sourceBranch:'main',destinationUrl:'https://github.com/Acme/repo-b',destinationFolder:target,sourcePat:'ghp_'+'s'.repeat(40),destPat:'ghp_'+'d'.repeat(40),runner,githubApi,fixedDevelopment:true};
 const first=await sync.sync({...opts,previewOnly:true});assert.equal(first.review.branch,'development');assert.equal(first.review.developmentSha,'');
 const pushed=await sync.sync({...opts,approvedReview:first.review,branchOnly:true});assert.equal(pushed.branch,'development');
 assert.doesNotMatch(git(['log','-1','--format=%B','development'],targetBare),/Co-authored-by/);
 const firstSha=git(['rev-parse','HEAD'],target);
 assert.equal(git(['rev-parse','refs/heads/development'],targetBare),firstSha);
 fs.writeFileSync(path.join(source,'src','main.js'),'module.exports=43;\n');git(['add','src/main.js'],source);const trailer='Co-authored-by: Copilot <copilot@github.com>';
 git(['commit','-m','Update inventory calculation','-m',trailer],source);
 const second=await sync.sync({...opts,previewOnly:true});assert.equal(second.review.developmentSha,firstSha);
 await assert.rejects(sync.sync({...opts,approvedReview:{...second.review,branch:'main'},branchOnly:true}),/must push to development/);
 assert.equal(second.review.copilotContributed,true);
 const updated=await sync.sync({...opts,approvedReview:{...second.review,commitMessage:'Update reviewed inventory without a trailer'},branchOnly:true});assert.equal(updated.branch,'development');
 assert.equal(git(['rev-parse','HEAD^'],target),firstSha);
 assert.equal(git(['rev-parse','refs/heads/main'],targetBare),originalTargetSha);
 assert.equal(fs.readFileSync(path.join(target,'src','main.js'),'utf8'),'module.exports=43;\n');
 const secondSha=git(['rev-parse','HEAD'],target);
 assert.match(git(['log','-1','--format=%B','development'],targetBare),/Co-authored-by: Copilot <copilot@github\.com>/);
 fs.writeFileSync(path.join(source,'src','main.js'),'module.exports=44;\n');
 git(['add','src/main.js'],source);git(['commit','-m','Refine inventory calculation'],source);
 const third=await sync.sync({...opts,previewOnly:true});
 const reviewedMessage='Refine reviewed inventory\n\n'+trailer;
 await sync.sync({...opts,approvedReview:{...third.review,commitMessage:reviewedMessage},branchOnly:true});
 assert.equal(git(['log','-1','--format=%B','development'],targetBare),reviewedMessage);
 assert.equal(git(['rev-parse','development^'],targetBare),secondSha);
 assert.equal(git(['rev-parse','main'],targetBare),originalTargetSha);

 fs.writeFileSync(path.join(source,'src','main.js'),'module.exports=45;\n');git(['add','src/main.js'],source);git(['commit','-m','Add account validation'],source);
 const fourth=await sync.sync({...opts,previewOnly:true});assert.equal(fourth.review.copilotContributed,false);
 await sync.sync({...opts,approvedReview:{...fourth.review,copilotContributed:true},branchOnly:true});
 assert.equal(git(['log','-1','--format=%B','development'],targetBare).split(trailer).length-1,1);

});

test('Repo Sync protects PATs in subprocess environment variables',async()=>{
 assert.throws(()=>sync.patEnvironment('short'),/Personal Access Token/);
 assert.throws(()=>sync.patEnvironment('x'.repeat(30)+String.fromCharCode(10)),/Personal Access Token/);
 const env=sync.patEnvironment('ghp_'+'s'.repeat(40));
 assert.ok(env.GIT_CONFIG_VALUE_0.startsWith('AUTHORIZATION: basic '));
 assert.equal('GH_TOKEN' in env,false);
 assert.equal('GITHUB_TOKEN' in env,false);
 assert.equal('ghp_'+'s'.repeat(40) in env,false);
});

test('persistent A/B folders are reused and never deleted',async t=>{
 const parent=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'atgv-ab-')));
 t.after(()=>fs.rmSync(parent,{recursive:true,force:true}));
 const first=await workspace.persistentCheckouts(parent);
 fs.writeFileSync(path.join(first.A,'inspect.txt'),'keep');
 assert.deepEqual(await workspace.persistentCheckouts(parent),first);
 assert.equal(fs.readFileSync(path.join(first.A,'inspect.txt'),'utf8'),'keep');
});
test('source inspection records deletions and refuses modified files',async t=>{
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'atgv-a-deletions-')));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 git(['init','-b','main'],root);git(['config','user.name','ATGV Test'],root);git(['config','user.email','atgv@example.invalid'],root);
 fs.writeFileSync(path.join(root,'remove.txt'),'old');fs.writeFileSync(path.join(root,'keep.txt'),'keep');
 git(['add','.'],root);git(['commit','-m','initial'],root);
 fs.unlinkSync(path.join(root,'remove.txt'));
 assert.deepEqual(await sync.sourceDeletions(root,'.'),['remove.txt']);
 fs.writeFileSync(path.join(root,'keep.txt'),'changed');
 await assert.rejects(()=>sync.sourceDeletions(root,'.'),/modified or untracked/);
});
