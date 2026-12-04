'use strict';
// Only host-resolved managed checkouts can be opened or launched.
const fs=require('node:fs/promises'),path=require('node:path');
const run=require('node:util').promisify(require('node:child_process').execFile);
const ENTRY={
 extension:['src/extension.js','package.json'],
 library:['catalog.json','catalog.yaml','VERSION','README.md'],
 project:['src/main.ts','src/main.tsx','src/App.tsx','src/index.ts','src/index.js','app/page.tsx','ReactTS_Frontend/src/App.tsx','ReactTS_Frontend/src/main.tsx','NestJS_Backend/src/main.ts','main.py','app.py','index.php','package.json','README.md']
};
function isDevelopment(vscode,context){return vscode.ExtensionMode?.Development!==undefined&&context.extensionMode===vscode.ExtensionMode.Development;}
async function regularFile(root,relative){
 if(typeof relative!=='string'||!relative||path.isAbsolute(relative)||relative.includes('\\')||relative.split('/').some(s=>!s||s==='.'||s==='..'||s.startsWith('.')||/^(?:node_modules|dist|build|coverage|vendor|secrets?|credentials?)$/i.test(s)))return null;
 let file=root;const segments=relative.split('/');
 for(const [i,segment] of segments.entries()){
  file=path.join(file,segment);const st=await fs.lstat(file).catch(e=>e.code==='ENOENT'?null:Promise.reject(e));
  if(!st||st.isSymbolicLink()||(i===segments.length-1?(!st.isFile()||st.nlink!==1||st.size>2*1024*1024):!st.isDirectory()))return null;
 }
 return await fs.realpath(file)===file?file:null;
}
async function sourceEntry(root,kind,{list=async()=>[]}={}){
 if(!ENTRY[kind])throw Error('Unknown Developer source target.');
 const real=await fs.realpath(root),stat=await fs.lstat(root);
 if(!stat.isDirectory()||stat.isSymbolicLink()||path.resolve(root)!==real)throw Error('Unsafe source checkout.');
 for(const relative of ENTRY[kind]){const file=await regularFile(real,relative);if(file)return file;}
 if(kind==='project'){
  const files=await list(real);
  for(const relative of files.filter(s=>/\.(?:[cm]?[jt]sx?|py|java|cs|go|rs|php|swift|kt|vue|svelte|html|md)$/i.test(s)&&!/(?:secret|credential|password|token|private|\.env)/i.test(s)).sort().slice(0,300)){
   const file=await regularFile(real,relative);if(file)return file;
  }
 }
 throw Error('No readable source entry exists in the selected '+kind+' checkout.');
}
async function extensionRoot(root){
 const entry=await regularFile(root,'src/extension.js'),manifest=await regularFile(root,'package.json');
 if(!entry||!manifest)throw Error('Extension checkout is missing its source entry or package manifest.');
 const pkg=JSON.parse(await fs.readFile(manifest,'utf8'));
 if(pkg.name!=='atgv-aiatech-assist'||pkg.publisher!=='aia-my'||pkg.main!=='./src/extension.js')throw Error('Unexpected ATGV Extension manifest.');
 return root;
}
function launchArgs(extension,workspace){
 if(![extension,workspace].every(x=>typeof x==='string'&&path.isAbsolute(x)))throw Error('Development launch paths must be absolute.');
 return ['--new-window','--extensionDevelopmentPath='+extension,'--',workspace];
}
async function launch(vscode,extension,workspace,{execute=run,platform=process.platform,env=process.env}={}){
 if(vscode.env.remoteName||vscode.env.uiKind===vscode.UIKind?.Web)throw Error('Extension Development Host requires local desktop VS Code.');
 await extensionRoot(extension);
 const appRoot=vscode.env.appRoot;
 if(!appRoot||!path.isAbsolute(appRoot))throw Error('Cannot locate the installed VS Code CLI.');
 const args=launchArgs(extension,workspace),childEnv={...env};
 delete childEnv.ELECTRON_RUN_AS_NODE;delete childEnv.VSCODE_IPC_HOOK_CLI;delete childEnv.VSCODE_CWD;
 if(platform==='win32'){
  const exe=path.resolve(appRoot,'..','..','Code.exe'),cli=path.join(appRoot,'out','cli.js');
  await fs.access(exe);await fs.access(cli);
  await execute(exe,[cli,...args],{cwd:extension,env:{...childEnv,ELECTRON_RUN_AS_NODE:'1'},windowsHide:true,timeout:30000,maxBuffer:262144});
 }else{
  const cli=path.join(appRoot,'bin','code');await fs.access(cli);
  await execute(cli,args,{cwd:extension,env:childEnv,timeout:30000,maxBuffer:262144});
 }
}
async function openEditor(vscode,entry){
 const uri=vscode.Uri.file(entry),document=await vscode.workspace.openTextDocument(uri);
 await vscode.window.showTextDocument(document,{viewColumn:vscode.ViewColumn.Beside,preview:false,preserveFocus:false});
 return uri;
}
async function openFolder(vscode,root){
 const real=await fs.realpath(root),stat=await fs.lstat(root);
 if(!stat.isDirectory()||stat.isSymbolicLink()||path.resolve(root)!==real)throw Error('Unsafe source checkout.');
 const uri=vscode.Uri.file(real);
 await vscode.commands.executeCommand('vscode.openFolder',uri,{forceNewWindow:true});
 return uri;
}
module.exports={isDevelopment,sourceEntry,extensionRoot,launchArgs,launch,openEditor,openFolder};
