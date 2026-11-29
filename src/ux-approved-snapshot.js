'use strict';
// Persist only integrity metadata; recreate exact bytes from trusted versioned
// extension code. Never execute JavaScript received from shared attachments.
const crypto=require('node:crypto'),path=require('node:path');
const {safeKey}=require('./developer-task-artifacts');
const contracts=require('./ux-screen-contract');
const hash=value=>crypto.createHash('sha256').update(value,'utf8').digest('hex');
function htmlEscape(value){return String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));}
function safeJson(value){return JSON.stringify(value).replace(/</g,'\\u003c').replace(/>/g,'\\u003e').replace(/&/g,'\\u0026').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');}
function artifacts(identity,contract,version){
 if(version!==1)throw Error('Approved UI renderer version is unavailable. Install a compatible extension or regenerate and reapprove the design.');
 const key=safeKey(identity.key),story=safeKey(identity.storyKey||key),revision=identity.revision;
 if(!Number.isSafeInteger(revision)||revision<1)throw Error('Invalid approved frontend snapshot revision.');
 contracts.validate(contract,{name:contract?.screen});
 if(!contract)throw Error('Missing approved frontend visual contract.');
 const renderer=require('./ux-approved-renderer-v1'),frontend=require('./ux-approved-frontend-v1');
 const generated=frontend.generateSharedCrud({revisionNumber:revision,designFramework:'repository'},story,key,contract);
 const html=renderer.render(contract,{safeJson,htmlEscape,contrast:renderer.contrast,key});
 const files=Object.entries(generated.files).map(([name,content])=>({name:path.posix.basename(name),sha256:hash(content)})).sort((a,b)=>a.name.localeCompare(b.name));
 const metadata={schema:1,rendererVersion:version,key,storyKey:story,revision,contractSha:contract.sha,previewSha256:hash(html),files};
 return {snapshot:{...metadata,sha256:hash(JSON.stringify(metadata))},generated,html};
}
function create(record){
 const screens=record.prototype?.screens;
 if(!record.repositorySource?.hasDesign||screens?.length!==1||!screens[0].visualContract)return null;
 return artifacts({key:record.key,storyKey:record.sourceStoryKey,revision:record.revisionNumber},screens[0].visualContract,1).snapshot;
}
function verify(snapshot,contract,identity){
 if(!snapshot||snapshot.schema!==1||!Number.isSafeInteger(snapshot.rendererVersion))throw Error('Invalid approved frontend snapshot.');
 if(identity&&(snapshot.key!==identity.key||(identity.storyKey&&snapshot.storyKey!==identity.storyKey)||(identity.revision!=null&&snapshot.revision!==identity.revision)))throw Error('Approved frontend snapshot belongs to another design revision.');
 const expected=artifacts({key:snapshot.key,storyKey:snapshot.storyKey,revision:snapshot.revision},contract,snapshot.rendererVersion);
 if(JSON.stringify(snapshot)!==JSON.stringify(expected.snapshot))throw Error('Approved frontend snapshot integrity mismatch. Regenerate and reapprove the design; do not replace approved source.');
 return expected;
}
function validateRecord(record){
 const screens=record.prototype?.screens||[];
 for(const screen of screens)if(Object.hasOwn(screen,'frontendSnapshot')){
  if(screens.length!==1)throw Error('Unexpected approved frontend snapshot in multi-screen design.');
  verify(screen.frontendSnapshot,screen.visualContract,{key:record.key,storyKey:record.sourceStoryKey||record.key,revision:record.revisionNumber});
 }
 return record;
}
module.exports={create,verify,validateRecord};
