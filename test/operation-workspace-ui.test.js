'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const dev=require('../src/operation-workspace');
const pkg=require('../package.json');
test('Operation command is contributed and activated',()=>{
  assert.ok(pkg.contributes.commands.some(x=>x.command==='atgvAssist.operation'&&x.title==='ATGV: Operation'));
  assert.ok(pkg.activationEvents.includes('onCommand:atgvAssist.operation'));
  assert.ok(!pkg.activationEvents.includes('onCommand:atgvAssist.devWorkspace'));
});
test('Operation only allows fixed runner arguments',()=>{
  assert.deepEqual(dev.argumentsFor('jira'),['--check-jira']);
  assert.deepEqual(dev.argumentsFor('access'),['--check-access']);
  assert.deepEqual(dev.argumentsFor('develop'),[]);
  assert.deepEqual(dev.argumentsFor('status'),['--status']);
  assert.throws(()=>dev.argumentsFor('--arbitrary'));
  assert.throws(()=>dev.argumentsFor('constructor'));
  assert.throws(()=>dev.argumentsFor('develop; rm -rf /'));
});
test('Operation renders PR-open separately from merged and parses access checks',()=>{
  const br={epic:'TC-100',ticket:'TC-101',account:'DEV1',status:'pr-open',pr_number:42,commit_sha:'abc'};
  const row=dev.parseStatus(JSON.stringify(br));
  assert.equal(row.branch,'BR/TC-101');assert.equal(row.pr,42);assert.equal(row.status,'pr-open');
  assert.equal(dev.parseStatus(JSON.stringify({...br,status:'merged'})).status,'merged');
  assert.equal(dev.parseStatus(JSON.stringify({check_name:'jira.authentication',result:'PASS'})).kind,'check');
  assert.equal(dev.parseStatus('not JSON'),null);
  assert.equal(dev.parseStatus(JSON.stringify({ticket:'../escape'})),null);
});
test('Operation output redaction and restrictive CSP',()=>{
  assert.equal(dev.clean('github_pat_sample123'),'[REDACTED]');
  assert.equal(dev.clean('ghp_sample123'),'[REDACTED]');
  const page=dev.html();
  assert.match(page,/default-src 'none'/);
  assert.match(page,/script-src 'nonce-/);
  assert.match(page,/textContent/);
  assert.doesNotMatch(page,/innerHTML\s*=/);
  assert.match(page,/Operation/);
});

const settings=require('../src/operation-workspace-settings');
test('Operation stores credentials but never sends saved tokens to webview',async()=>{
 const values=new Map(),ctx={secrets:{async get(k){return values.get(k);},async store(k,v){values.set(k,v);}}};
 const input={JIRA_BASE_URL:'https://example.atlassian.net',JIRA_API_TOKEN:'jira-secret',GITHUB_REPO:'https://github.com/owner/project.git',REPO_GITHUB_PAT:'repo-secret',DEV1_COPILOT_GITHUB_LOGIN:'publisher',DEV1_COPILOT_GITHUB_TOKEN:'ai-secret'};
 const result=await settings.save(ctx,input,[]);
 assert.equal(result.configured.JIRA_API_TOKEN,true);
 assert.equal(result.values.GITHUB_REPO,'owner/project');
 assert.equal(JSON.stringify(result).includes('jira-secret'),false);
 assert.equal(JSON.stringify(result).includes('repo-secret'),false);
 assert.equal(JSON.stringify(result).includes('ai-secret'),false);
 await settings.save(ctx,{JIRA_API_TOKEN:''},[]);
 assert.equal((await settings.load(ctx)).JIRA_API_TOKEN,'jira-secret');
 assert.equal(settings.runnerConfig(await settings.load(ctx)).ACCOUNTS,'NATIVE');
 await settings.save(ctx,{},['JIRA_API_TOKEN']);
 assert.equal((await settings.load(ctx)).JIRA_API_TOKEN,'');
 assert.equal(settings.merge({}, {REPO_GITHUB_PAT:'same',DEV1_COPILOT_GITHUB_TOKEN:'same'}).DEV1_COPILOT_GITHUB_TOKEN,undefined);
 assert.equal(settings.runnerConfig({DEV1_COPILOT_GITHUB_LOGIN:'dev'}).ACCOUNTS,'NATIVE');
 assert.throws(()=>settings.merge({}, {JIRA_BASE_URL:'http://example.com'}));
});
test('Jira-only check works without Copilot or GitHub CLI',async()=>{
 const seen=[],rows=[];
 const request=async(url,auth,method,body)=>{
  seen.push({url,method,body});
  if(url.endsWith('/myself'))return {accountId:'a',active:true,emailAddress:'a@example.com'};
  if(url.includes('/issue/'))return {key:'TC-100'};
  if(url.includes('/search/jql'))return {issues:[]};
  return {permissions:{BROWSE_PROJECTS:{havePermission:true}}};
 };
 const ok=await settings.checks({JIRA_BASE_URL:'https://example.atlassian.net',JIRA_EMAIL:'a@example.com',JIRA_API_TOKEN:'token',JIRA_EPICS:'TC-100'},'jira',row=>rows.push(row),request);
 assert.equal(ok,true);assert.equal(seen.length,4);
 assert.ok(rows.some(r=>r.name==='jira.TC-100.search'&&r.result==='PASS'));
 assert.ok(rows.some(r=>r.name==='jira.TC-100.EDIT_ISSUES'&&r.result==='DENIED'));
 assert.ok(seen.every(r=>r.url.startsWith('https://example.atlassian.net/')));
});
test('Operation renders connection settings and separate check actions',()=>{
 const page=dev.html();
 for(const name of ['JIRA_API_TOKEN','REPO_GITHUB_PAT','Save Configuration','Check GitHub','Check AI'])assert.ok(page.includes(name));
 assert.match(page,/type="password"/);
});

const engine=require('../src/operation-workspace-engine');
test('Native Operation no longer requires a Linux runner',()=>{
 const page=dev.html();
 assert.doesNotMatch(page,/Select Linux runner|Development requires Linux/);
 assert.doesNotMatch(page,/Native Windows, macOS and Linux development/);
 assert.match(page,/Start \/ Resume continuous development/);
 assert.doesNotMatch(page,/<h2>BR register|<h2>Access checks|<h2>Live runner output/);
});
test('Native manifest requires acceptance test and rejects protected or duplicate files',()=>{
 const k='TC-101',valid={files:[{path:'src/app.js',content:'module.exports=1;'}, {path:'tests/br/'+k+'.js',content:'require("node:assert").equal(1,1);'}]};
 assert.equal(engine.manifest(JSON.stringify(valid),k).length,2);
 for(const path of ['../outside.js','.git/config','.github/workflows/x.yml','.env','src/CON.js','src/secret.pem','src\\outside.js'])assert.equal(engine.safePath(path),false,path);
 assert.throws(()=>engine.manifest(JSON.stringify({files:[valid.files[0]]}),k));
 assert.throws(()=>engine.manifest(JSON.stringify({files:[...valid.files,{path:'SRC/APP.js',content:'duplicate'}]}),k));
 assert.throws(()=>engine.manifest(JSON.stringify(valid),k,['module.exports']));
});
test('Native BR completion requires exact tested PR head',()=>{
 const sha='a'.repeat(40);
 assert.equal(engine.verifiedPr({head:{sha}},{commit:sha,test:'PASS'}),true);
 assert.equal(engine.verifiedPr({head:{sha:'b'.repeat(40)}},{commit:sha,test:'PASS'}),false);
 assert.equal(engine.verifiedPr({head:{sha}},{commit:sha,test:'FAIL'}),false);
 assert.match(engine.csv([{ticket:'TC-101',status:'Completed',account:'=unsafe'}]),/"'=unsafe"/);
});
test('Native inventory preserves configured epic order and Jira Rank page order',async()=>{
 const calls=[];
 const client={async jira(p,m,d){
  calls.push({p,d});
  if(p.startsWith('/issue/'))return {key:p.split('/')[2].split('?')[0],fields:{issuetype:{name:'Epic'}}};
  const epic=d.jql.includes('TC-200')?'TC-200':'TC-100';
  const key=epic==='TC-200'?'TC-201':'TC-101';
  return {issues:[{key,fields:{parent:{key:epic},issuetype:{name:'Story'},status:{name:'Ready'},summary:key}}],isLast:true};
 }};
 const rows=await engine.inventory(client,{epics:['TC-200','TC-100'],types:['Story']});
 assert.deepEqual(rows.map(x=>x.ticket),['TC-201','TC-101']);
 assert.match(calls[1].d.jql,/ORDER BY Rank ASC/);
});

test('Operation inherits active project credentials without copying them to saved settings',async()=>{
 const values=new Map(),ctx={secrets:{async get(k){return values.get(k);},async store(k,v){values.set(k,v);}}};
 const p={scope:'workspace.project',name:'Project',root:'/repo',authorName:'Commit Author',authorEmail:'author@example.com',check(){},inherited:{JIRA_BASE_URL:'https://example.atlassian.net',JIRA_EMAIL:'me@example.com',JIRA_API_TOKEN:'existing-jira',GITHUB_REPO:'owner/project',REPO_GITHUB_LOGIN:'publisher',REPO_GITHUB_PAT:'existing-repo'}};
 let c=await settings.loadProject(ctx,p);
 assert.equal(c.JIRA_API_TOKEN,'existing-jira');
 assert.equal(c.REPO_GIT_AUTHOR_NAME,'Commit Author');
 assert.equal(c.DEV2_COPILOT_GITHUB_LOGIN,undefined);
 assert.equal(c.DEV3_COPILOT_GITHUB_TOKEN,undefined);
 const publicConfig=await settings.saveProject(ctx,p,{JIRA_API_TOKEN:'unauthorized-override',GITHUB_REPO:'other/repo',DEV1_COPILOT_GITHUB_LOGIN:'developer',DEV1_COPILOT_GITHUB_TOKEN:'dev-token',DEV1_COPILOT_MODEL:'manual'},['REPO_GITHUB_PAT']);
 c=await settings.loadProject(ctx,p);
 assert.equal(c.JIRA_API_TOKEN,'existing-jira');
 assert.equal(c.GITHUB_REPO,'owner/project');
 assert.equal(c.REPO_GITHUB_PAT,'existing-repo');
 assert.equal(settings.runnerConfig(c).ACCOUNTS,'NATIVE');
 assert.equal(c.DEV1_COPILOT_MODEL,undefined);
 assert.equal(JSON.stringify(publicConfig).includes('existing-jira'),false);
 assert.equal(JSON.stringify(publicConfig).includes('existing-repo'),false);
 assert.equal(JSON.stringify([...values]).includes('existing-jira'),false);
 assert.equal(JSON.stringify([...values]).includes('existing-repo'),false);
 assert.ok(publicConfig.inherited.includes('JIRA_API_TOKEN'));
});
test('Operation shows automatic model and project pull without model input',()=>{
 const page=dev.html();
 assert.match(page,/AI model: Auto \(always\)/);
 assert.match(page,/Pull project repository/);
 assert.doesNotMatch(page,/DEV[123]_COPILOT_MODEL/);
 const fs=require('node:fs'),path=require('node:path');
 for(const file of ['operation-workspace-settings.js','operation-workspace-engine.js']){
  const source=fs.readFileSync(path.join(__dirname,'../src',file),'utf8');
  assert.match(source,/args\.push\('--model','auto'\)/);
 }
});

test('Operation exposes separate native folder selectors and verified merge',()=>{
 const page=dev.html();
 for(const label of ['Select source folder','Select context folder','Clear','remote-tracking branches','Push to Destination'])assert.ok(page.includes(label),label);
});
test('Operation context reader bounds references and excludes credentials and symlinks',async t=>{
 const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-context-test-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 await fs.writeFile(path.join(dir,'requirements.md'),'Approved business rules');
 await fs.writeFile(path.join(dir,'credentials.json'),'not for AI');
 await fs.writeFile(path.join(dir,'example.txt'),'actual-secret');
 await fs.writeFile(path.join(dir,'private.pem'),'private material');
 await fs.mkdir(path.join(dir,'.git'));await fs.writeFile(path.join(dir,'.git','config.txt'),'private');
 const result=await engine.contextFiles(dir,['actual-secret']);
 assert.deepEqual(result,[{path:'requirements.md',content:'Approved business rules'}]);
 assert.deepEqual(await engine.contextFiles(dir,[],0),[]);
});
test('Operation merges only exact tested branch and verifies development ancestry',async()=>{
 const sha='a'.repeat(40),base='b'.repeat(40),merge='c'.repeat(40),repo='owner/project';
 const detail={number:9,head:{sha,ref:'BR/TC-101',repo:{full_name:repo}},base:{ref:'development',repo:{full_name:repo}},state:'open'};
 let merged=false,puts=0;
 const client={async gh(p,m,data){
  if(p==='/pulls/9')return {...detail,merged,merge_commit_sha:merged?merge:null};
  if(p==='/branches/development')return {commit:{sha:base}};
  if(p==='/git/ref/heads/BR/TC-101')return {object:{sha}};
  if(p==='/pulls/9/merge'){assert.equal(m,'PUT');assert.equal(data.sha,sha);puts++;merged=true;return {merged:true};}
  if(p==='/compare/'+sha+'...development')return {status:'ahead',merge_base_commit:{sha}};
  throw Error(p);
 }};
 const record={commit:sha,base,test:'PASS'};
 const result=await engine.mergeVerified(client,{repo},{ticket:'TC-101'},record,detail);
 assert.equal(result.merged,true);assert.equal(puts,1);
 await assert.rejects(()=>engine.mergeVerified(client,{repo},{ticket:'TC-101'},{...record,test:'FAIL'},detail));
 assert.equal(puts,1);
});

test('Operation exposes a separate destination folder and secure PAT actions',()=>{
 const page=dev.html();
 for(const label of ['Select destination folder','Set destination PAT','Clear PAT','Copilot co-author when used'])assert.ok(page.includes(label),label);
 assert.doesNotMatch(page,/id="destination-pat-input"/);
});
test('Destination GitHub origin rejects credentials, ambiguous or non-GitHub remotes',()=>{
 for(const url of ['https://github.com/owner/project.git','git@github.com:owner/project.git','ssh://git@github.com/owner/project.git'])assert.equal(engine.githubOrigin(url),'owner/project');
 for(const url of ['https://token@github.com/owner/project.git','https://example.com/owner/project.git','https://github.com/owner/project.git\nhttps://github.com/other/repo.git','https://github.com/owner/..','https://github.com/owner/project?secret=x'])assert.throws(()=>engine.githubOrigin(url));
});
test('Native generated BR commits use the exact AIA Copilot co-author trailer',()=>{
 assert.equal(engine.implementationCommitMessage('TC-101'),'TC-101 implement BR and acceptance test\n\nCo-authored-by: Copilot <copilot@github.com>');
 assert.throws(()=>engine.implementationCommitMessage('TC-101\nCo-authored-by: Fake'));
});

test('Source scan paginates and only accepts authoritative BR ref formats',async()=>{
 const sha='a'.repeat(40),refs=await engine.sourceBranches({gh:async()=>[{name:'development',commit:{sha}},{name:'BR-012',commit:{sha}},{name:'BR/TC-101',commit:{sha}},{name:'unrelated',commit:{sha}}]});
 assert.deepEqual([...refs.keys()],['development','BR-012','BR/TC-101']);
});
test('Project inventory groups nested developer tickets with Jira root and matching BR branch',()=>{
 const sha='a'.repeat(40),created='2026-11-01T00:00:00Z';
 const rows=[{key:'TC-100',type:'Epic',summary:'BR-001: Test',created,labels:['BR-001-A1'],status:'Ready'},
 {key:'TC-101',type:'Story',parentKey:'TC-100',summary:'Feature',created,labels:['BR-001-B1'],status:'Ready'},
 {key:'TC-102',type:'Task',parentKey:'TC-101',summary:'Implementation',created,labels:['BR-001-C1','atgv-role-software-developer'],status:'Ready'},
 {key:'TC-103',type:'Task',parentKey:'TC-101',summary:'Design',created,labels:['BR-001-B2','atgv-role-ux-designer'],status:'Done',statusCategory:'done'}];
 const v={epics:[],projectKey:'TC',ready:['Ready']},refs=new Map([['BR-001',sha]]);
 const [row]=engine.projectInventory(rows,v,refs);
 assert.equal(row.ticket,'TC-100');assert.equal(row.branchName,'BR-001');assert.equal(row.sourceSha,sha);
 assert.equal(row.related.length,4);assert.deepEqual(row.developerKeys,['TC-102']);assert.equal(row.blocked,false);
 assert.equal(engine.projectInventory(rows,v,new Map([...refs,['BR/TC-100','b'.repeat(40)]]))[0].blocked,true);
});

test('Operation follows folder-first layout and exposes a distinct command',()=>{
 const page=dev.html();
 for(const label of ['Source Code Folder','Context Files Folder','Destination Repository Folder','Destination GitHub PAT','AI attribution automatically enabled','Pull project repository','Start / Resume continuous development'])assert.ok(page.includes(label),label);
 assert.ok(page.indexOf('Source Code Folder')<page.indexOf('Context Files Folder'));
 assert.ok(page.indexOf('Destination GitHub PAT')<page.indexOf('Development settings'));
 assert.ok(!page.includes('ATGV: Dev Workspace'));
});

test('Operation displays and persists selected source path even when Git validation fails',async()=>{
 const path=require('node:path'),stored=new Map(),states=[];
 const selected=path.resolve('selected source with spaces');
 let handler,open,dispose,fail=true;
 const panel={webview:{postMessage:async m=>{if(m.type==='state')states.push(m);},onDidReceiveMessage:fn=>{handler=fn;}},onDidDispose:fn=>{dispose=fn;},reveal(){},dispose(){}};
 const vs={workspace:{isTrusted:true},ViewColumn:{One:1},window:{createWebviewPanel:()=>panel,showOpenDialog:async()=>[{fsPath:selected}]},commands:{registerCommand:(id,fn)=>{open=fn;return {dispose(){}};}}};
 const ctx={globalStorageUri:{fsPath:path.resolve('operation-test')},globalState:{get:(k,d)=>stored.get(k)||d,update:async(k,v)=>{stored.set(k,v);}},secrets:{get:async()=>undefined},subscriptions:[]};
 const p={scope:'fixture',root:'',name:'Fixture',inherited:{GITHUB_REPO:'owner/project'},check(){},pull:async()=>{throw Error('Unexpected automatic pull');}};
 const original=engine.repositoryFolder;
 engine.repositoryFolder=async()=>{if(fail)throw Error('Selected repository origin differs');return {root:selected,repo:'owner/project'};};
 try{
  dev.register(vs,ctx,async()=>p);open();await handler({action:'ready'});await handler({action:'sourceFolder'});
  assert.equal(states.at(-1).sourceRoot,selected);
  assert.match(states.at(-1).sourceStatus,/origin differs/);
  assert.equal(stored.get('atgv.operation.folders.fixture').sourceRoot,selected);
  dispose();open();await handler({action:'ready'});
  assert.equal(states.at(-1).sourceRoot,selected);
  fail=false;await handler({action:'sourceFolder'});
  assert.equal(states.at(-1).sourceStatus,'Repository verified');
  assert.equal(states.at(-1).sourceRoot,selected);
 }finally{engine.repositoryFolder=original;}
});

test('Operation exposes separate source PAT and explicit destination publication',()=>{
 const page=dev.html();for(const label of ['Source GitHub PAT','Set Source PAT','Destination GitHub PAT','Push to Destination'])assert.ok(page.includes(label),label);
 assert.deepEqual(dev.argumentsFor('pushDestination'),['--push-destination']);
});
test('Destination branch deletion setting is fail-closed',async()=>{
 await engine.assertRetention({gh:async()=>({delete_branch_on_merge:false})});
 for(const value of [true,undefined])await assert.rejects(()=>engine.assertRetention({gh:async()=>({delete_branch_on_merge:value})}),/delete head branches/);
});

test('Source receipt binds publication to the exact current tested BR head',()=>{
 const row={epic:'TC-100',ticket:'TC-100',branchName:'BR-001',summary:'Test',description:'',related:[],developerKeys:[]};
 const sha='a'.repeat(40),hash=require('node:crypto').createHash('sha256').update(JSON.stringify([row.epic,row.ticket,row.summary,row.description,[],[]])).digest('hex');
 row.sourceBase='c'.repeat(40);
 const receipt={branch:'BR-001',commit:sha,test:'PASS',requirementHash:hash,localOnly:true,verifiedSourceHead:sha,sourceBase:row.sourceBase};
 assert.equal(engine.sourceReceipt(row,receipt,sha),true);
 assert.equal(engine.sourceReceipt(row,receipt,'b'.repeat(40)),false);
 assert.equal(engine.sourceReceipt(row,{...receipt,test:'FAIL'},sha),false);
 assert.equal(engine.sourceReceipt({...row,summary:'Changed'},receipt,sha),false);
});

test('Operation copies BR file deltas across unrelated repository histories',()=>{
 const file=(name,sha,mode='100644')=>({name,sha,mode});
 const a='a'.repeat(40),b='b'.repeat(40),c='c'.repeat(40);
 const baseline=new Map([['src/a.js',file('src/a.js',a)],['src/b.js',file('src/b.js',a)]]);
 const source=new Map([['src/a.js',file('src/a.js',b)],['src/b.js',file('src/b.js',a)],['assets/logo.png',file('assets/logo.png',b)]]);
 const dest=new Map([['src/a.js',file('src/a.js',c)],['src/b.js',file('src/b.js',c)],['dest-only.js',file('dest-only.js',c)]]);
 assert.deepEqual(engine.transferPlan(source,baseline,dest).map(x=>x.name),['src/a.js','assets/logo.png']);
 assert.equal(engine.transferPath('.git/config'),false);
 assert.equal(engine.transferPath('.env.local'),false);
 assert.equal(engine.transferPath('assets/my logo.png'),true);
 assert.throws(()=>engine.transferPlan(source,baseline,new Map([['SRC/A.js',file('SRC/A.js',c)]])),/case/);
 const tree='100644 blob '+a+'\tsrc/a.js\0'+'120000 blob '+b+'\tlink\0'+'100644 blob '+c+'\t.env\0';
 assert.deepEqual([...engine.trackedBlobs(tree).keys()],['src/a.js']);
});

test('Equivalent BR names reuse the existing branch without matching other numbers',()=>{
 const sha='a'.repeat(40),refs=new Map([['BR-0001',sha],['BR-010',sha],['BR-100',sha],['BR-001-fix',sha]]);
 assert.deepEqual(engine.resolveBrBranch(refs,'BR-001','TC-100','BR-001'),{name:'BR-0001',existing:true});
 assert.deepEqual(engine.resolveBrBranch(new Map([['br/1',sha]]),'BR-001','TC-100'),{name:'br/1',existing:true});
 assert.deepEqual(engine.resolveBrBranch(new Map([['BR/TC-100',sha]]),'BR-001','TC-100'),{name:'BR/TC-100',existing:true});
 assert.deepEqual(engine.resolveBrBranch(refs,'BR-002','TC-102'),{name:'BR-002',existing:false});
 assert.throws(()=>engine.resolveBrBranch(new Map([...refs,['BR-001',sha]]),'BR-001','TC-100'),/Multiple equivalent/);
 assert.equal(engine.brIdentity('BR-001-fix'),'');
});
test('Legacy inventory and destination mappings can reuse different spellings independently',()=>{
 const sha='a'.repeat(40),src=engine.resolveSourceRow({ticket:'TC-100',branchName:'BR-001'},new Map([['BR_0001',sha]]));
 assert.equal(src.branchName,'BR_0001');assert.equal(src.sourceSha,sha);
 const dest=engine.resolveBrBranch(new Map([['BR-001',sha]]),src.branchName,src.ticket);
 assert.equal(dest.name,'BR-001');assert.equal(dest.existing,true);
});

test('Operation checkpoints bind generated files to exact BR, source base and evidence',()=>{
 const row={ticket:'TC-100',branchName:'BR-001',summary:'Feature'},base='a'.repeat(40),head='b'.repeat(40),c={TEST_COMMAND:'npm test'};
 const key=engine.checkpointIdentity(row,base,head,'evidence',[],c);
 assert.equal(key,engine.checkpointIdentity(row,base,head,'evidence',[],c));
 assert.notEqual(key,engine.checkpointIdentity(row,base,'c'.repeat(40),'evidence',[],c));
 assert.notEqual(key,engine.checkpointIdentity(row,base,head,'changed evidence',[],c));
 assert.notEqual(key,engine.checkpointIdentity(row,base,head,'evidence',[],{TEST_COMMAND:'npm run test:all'}));
});
test('Operation queue backs off failed BRs without blocking remaining work',()=>{
 const row={ticket:'TC-100',branchName:'BR-001',summary:'Feature'},head='b'.repeat(40);
 const requirement=require('node:crypto').createHash('sha256').update(JSON.stringify([row.epic,row.ticket,row.summary,row.description,[],[]])).digest('hex');
 const old={retryRequirement:requirement,retryHead:head,retryAt:2000,retryCount:1};
 assert.equal(engine.queueDecision(row,old,head,1000),'Retry scheduled');
 assert.equal(engine.queueDecision(row,old,head,3000),'Ready');
 assert.equal(engine.queueDecision({...row,ticket:'TC-101'},{},head,1000),'Ready');
 assert.equal(engine.queueDecision(row,{...old,reviewDeferred:true},head,3000),'Review deferred');
 assert.equal(engine.queueDecision({...row,blocked:true},old,head,3000),'Blocked / review');
 assert.equal(engine.retryDelay(1),15000);assert.equal(engine.retryDelay(100),300000);
});

test('Latest source BR snapshot rejects changed and deleted refs',()=>{
 const sha='a'.repeat(40),row={ticket:'TC-100',branchName:'BR-0001',sourceSha:sha};
 assert.equal(engine.assertSourceHead(row,sha),sha);
 assert.throws(()=>engine.assertSourceHead(row,'b'.repeat(40)),/changed since scan/);
 assert.throws(()=>engine.assertSourceHead(row,''),/changed since scan/);
 assert.equal(engine.assertSourceHead({...row,sourceSha:''},''),'');
});
test('Fetch existing source BR by exact remote name and verify head before and after fetch',async()=>{
 const sha='a'.repeat(40),row={ticket:'TC-100',branchName:'BR-0001',sourceSha:sha},calls=[];
 const client={gh:async p=>{calls.push(p);return {object:{sha}};}};
 const git=async(cwd,args,auth)=>{calls.push(args);return args[0]==='rev-parse'?sha+'\n':'';};
 assert.equal(await engine.fetchLatestBr({git,work:'/work',url:'https://github.com/example/source.git',row,client,expected:sha}),sha);
 assert.ok(calls.some(x=>Array.isArray(x)&&x.includes('+refs/heads/BR-0001:refs/remotes/origin/BR-0001')));
 assert.equal(calls.filter(x=>x==='/git/ref/heads/BR-0001').length,2);
 let checks=0;
 await assert.rejects(()=>engine.fetchLatestBr({git,work:'/work',url:'https://github.com/example/source.git',row,client:{gh:async()=>({object:{sha:++checks===1?sha:'b'.repeat(40)}})},expected:sha}),/advanced during fetch/);
});

test('Read-only public source access does not send a GitHub token or require push rights',async()=>{
 const calls=[],rows=[];
 const ok=await settings.checks({GITHUB_REPO:'owner/public'},'githubRead',r=>rows.push(r),async(url,auth)=>{
  calls.push(url);assert.equal(auth.Authorization,undefined);
  if(url.endsWith('/repos/owner/public'))return {full_name:'owner/public',private:false};
  if(url.includes('/branches?'))return [];
  if(url.endsWith('/branches/development'))return {};
  throw Error('Unexpected request '+url);
 });
 assert.equal(ok,true);assert.equal(calls.some(x=>x.endsWith('/user')),false);
 assert.equal(await settings.checks({GITHUB_REPO:'owner/public'},'github',()=>{},async()=>{throw Error('unexpected');}),false);
});
test('Local receipt binds local commit to upstream head and base, not remote commit equality',()=>{
 const row={ticket:'TC-100',branchName:'BR-001',sourceBase:'a'.repeat(40)};
 const h=require('node:crypto').createHash('sha256').update(JSON.stringify([row.epic,row.ticket,row.summary,row.description,[],[]])).digest('hex');
 const receipt={branch:'BR-001',commit:'b'.repeat(40),verifiedSourceHead:'c'.repeat(40),sourceBase:row.sourceBase,localOnly:true,test:'PASS',requirementHash:h};
 assert.equal(engine.sourceReceipt(row,receipt,receipt.verifiedSourceHead),true);
 assert.equal(engine.sourceReceipt(row,receipt,receipt.commit),false);
 assert.equal(engine.sourceReceipt({...row,sourceBase:'d'.repeat(40)},receipt,receipt.verifiedSourceHead),false);
});

test('Operation main screen omits old diagnostics section',()=>{
 const page=dev.html();assert.doesNotMatch(page,/<h2>BR register|<h2>Access checks|<h2>Live runner output|id="output"|id="runner"/);
 assert.match(page,/id="settings" hidden/);assert.match(page,/id="toggle-settings"/);assert.match(page,/Open logs/);
});
test('Operation detects author without a test command or CLI account',async()=>{
 const c=await settings.resolveDevelopmentConfig({},'/repo',async(folder,args)=>args.includes('user.name')?'Author':args.includes('user.email')?'author@example.com':JSON.stringify({scripts:{test:'vitest run'},packageManager:'pnpm@10.0.0'}));
 assert.equal(c.REPO_GIT_AUTHOR_NAME,'Author');assert.equal(c.REPO_GIT_AUTHOR_EMAIL,'author@example.com');assert.equal(c.TEST_COMMAND,'');
 assert.equal(settings.runnerConfig(c).ACCOUNTS,'NATIVE');assert.deepEqual(settings.developmentMissing(c),[]);
 const missing=await settings.resolveDevelopmentConfig({},'/repo',async()=>'');
 assert.equal(settings.developmentMissing(missing).length,2);
});

test('Operation never requires or executes a project-wide test command',()=>{
 const c={REPO_GIT_AUTHOR_NAME:'Author',REPO_GIT_AUTHOR_EMAIL:'author@example.com'};
 assert.deepEqual(settings.developmentMissing(c),[]);
 assert.deepEqual(settings.developmentMissing({...c,TEST_COMMAND:'npm test'}),[]);
 assert.doesNotMatch(dev.html(),/id="TEST_COMMAND"/);
 assert.match(dev.html(),/No npm tests or dependency installation/);
 const source=require('node:fs').readFileSync(require.resolve('../src/operation-workspace-engine'),'utf8');
 assert.doesNotMatch(source,/await execute\([^\n]+c\.TEST_COMMAND/);
 assert.match(source,/await execute\(nodeExecutable\(\),\[testScript\]/);
 assert.match(source,/await execute\(nodeExecutable\(\),\[script\]/);
});
test('Dependency-free BR checks reject external dependencies and subprocesses',()=>{
 assert.equal(engine.validateDependencyFreeCheck('const assert=require("node:assert");const fs=require("node:fs");assert.ok(fs.existsSync("src"));'),true);
 for(const code of ['require("vitest")','import x from "react"','require("./app")','require("node:child_process")','npm ci','npx exec vitest'])assert.throws(()=>engine.validateDependencyFreeCheck(code));
});

test('Operation native model path selects exact tracked source and returns a validated manifest',async()=>{
 const files=new Map([['src/app.js',{}],['src/style.css',{}],['.env',{}]]);
 const seen=[];
 const result=await engine.modelManifest({target:{maxInputTokens:32000},inventory:files,read:async p=>p==='src/app.js'?'module.exports=1;':'body{color:red}',request:async prompt=>{seen.push(prompt);return seen.length===1?'{"paths":["src/app.js","src/style.css"]}':'{"files":[{"path":"src/app.js","content":"module.exports=2;"},{"path":"tests/br/TC-101.js","content":"require(\"node:assert\").ok(true)"}]}';},evidence:'Jira requirement',prompt:'Preserve existing design',validate:x=>engine.manifest(x,'TC-101')});
 assert.equal(result.length,2);assert.match(seen[1],/body\{color:red\}/);assert.match(seen[1],/Jira requirement/);
 assert.throws(()=>engine.parseReadPaths('{"paths":[".env"]}',new Set(['src/app.js'])));
 assert.equal(engine.sourceTextAllowed('.env'),false);
});
test('Operation fallback does not require CLI and respects abort',async()=>{
 let endpoint=0;
 const result=await engine.operationProviderChain([{name:'native',run:async()=>{throw Error('no quota')}},{name:'endpoint',run:async()=>{endpoint++;return 'manifest'}}]);
 assert.equal(result,'manifest');assert.equal(endpoint,1);
 assert.equal(await engine.operationProviderChain([{name:'native',run:async()=> 'native'},{name:'endpoint',run:async()=>{throw Error('unexpected')}}]),'native');
 const abort=new AbortController();abort.abort();await assert.rejects(()=>engine.operationProviderChain([{name:'native',run:async()=> 'unexpected'}],{signal:abort.signal}),/Stopped/);
 assert.equal(engine.aiTrailer({kind:'vscode-copilot',label:'Copilot'}),'Co-authored-by: Copilot <copilot@github.com>');
 assert.equal(engine.aiTrailer({kind:'ollama',label:'Qwen'}),'AI-assisted-by: Qwen');
});

test('Operation has no CLI execution or mandatory Copilot account configuration',()=>{
 assert.equal(settings.copilotCommand,undefined);
 assert.doesNotMatch(dev.html(),/DEV[123]_COPILOT_GITHUB|Copilot Requests PAT|installed Copilot CLI/);
 const fs=require('node:fs');
 for(const name of ['operation-workspace-engine','operation-workspace-settings','operation-workspace']){
  const source=fs.readFileSync(require.resolve('../src/'+name),'utf8');
  assert.doesNotMatch(source,/copilotCommand\(|copilotEnvironment\(|viaCli|settings\.probe\(|copilot\.exe/);
 }
 assert.deepEqual(settings.developmentMissing({REPO_GIT_AUTHOR_NAME:'Author',REPO_GIT_AUTHOR_EMAIL:'author@example.com',DEV1_COPILOT_GITHUB_LOGIN:'legacy'}),[]);
});
