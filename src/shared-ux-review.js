'use strict';
// Transfer exact review bytes, not a reconstructed or implicitly approved design.
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const {ConfluenceSourceVault}=require('./confluence-source-vault');
const {getConfluenceSpace}=require('./clients');
const ticket=require('./ux-ticket-designs'),pipeline=require('./ux-design-pipeline'),refs=require('./ux-design-references');
const {binding}=require('./shared-ux-handoff');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const MAX=85*1024*1024;
const allowed=/^(?:ui-ux-workflow(?:-v[1-9]\d{0,7})?\.json|wireframe\.json|mockup\.json|(?:wireframe|mockup)-r[1-9]\d{0,7}-screen-\d{2}\.svg|reference\.json|images\.json|(?:reference|image)-[a-f0-9]{40}\.(?:png|jpe?g|webp|pdf|md|txt))$/;
function validate(bundle,scope){
 if(bundle?.schema!==1||bundle.key!==scope.key||bundle.brId!==scope.brId||bundle.issueId!==scope.issueId||!Array.isArray(bundle.files)||bundle.files.length>55||!bundle.files.length)throw Error('Invalid shared design review identity.');
 const files=new Map();let size=0;
 for(const f of bundle.files){
  if(!allowed.test(f.name)||files.has(f.name)||typeof f.data!=='string'||!/^([a-f0-9]{64})$/.test(f.sha))throw Error('Invalid shared design file.');
  size+=f.data.length;if(size>MAX)throw Error('Shared review package exceeds size limit.');
  const bytes=Buffer.from(f.data,'base64');
  if(hash(bytes)!==f.sha)throw Error('Shared review file checksum mismatch.');
  files.set(f.name,bytes);
 }
 const json=name=>JSON.parse(files.get(name)?.toString('utf8')||'null');
 const record=json('ui-ux-workflow.json'),wire=json('wireframe.json'),mock=json('mockup.json');
 if(!record||record.key!==scope.key||record.sourceBrId!==scope.brId||!record.designerAccountId||!['review','approved','rejected'].includes(record.status)||record.sourceBRHashScope!=='br-v1'||!Number.isSafeInteger(record.revisionNumber)||record.revisionNumber<1||record.revisionNumber>99999999||record.sourceBRHash!==bundle.sourceBRHash||hash(files.get('ui-ux-workflow.json'))!==bundle.revision||wire?.key!==scope.key||mock?.key!==scope.key||wire.kind!=='wireframe'||mock.kind!=='mockup'||hash(files.get('wireframe.json'))!==record.wireframeRevision||hash(files.get('mockup.json'))!==record.mockupRevision)throw Error('Shared review revision or draft identity mismatch.');
 const original=json('ui-ux-workflow-v'+record.revisionNumber+'.json');
 if(!original||original.key!==scope.key||original.sourceBrId!==scope.brId||original.revisionNumber!==record.revisionNumber||original.status!=='review'||require('./ux-revision-comparison').designDigest(original)!==require('./ux-revision-comparison').designDigest(record))throw Error('Shared review original revision mismatch.');
 pipeline.validFlow(record.flow);require('./design-proposals').validate(wire.design,'design');require('./design-proposals').validate(mock.design,'mockup');
 for(const draft of [wire,mock])if(draft.nativeMockups)for(const [i,img] of draft.nativeMockups.entries()){
  const name=require('./ux-design-visual').svgName(draft.kind,draft.revisionNumber,i+1),svg=files.get(name);
  if(!svg||hash(svg)!==img.sha||!require('./ux-native-mockup').validSvg(svg.toString('utf8')))throw Error('Shared native mockup integrity failed.');
 }
 const ref=json('reference.json'),gallery=json('images.json');
 const checkRef=item=>{if(!item||!allowed.test(item.filename)||!files.has(item.filename)||hash(files.get(item.filename))!==item.sha256)throw Error('Shared design reference integrity failed.');};
 if(ref)checkRef(ref);
 if(gallery){if(gallery.key!==scope.key||!Array.isArray(gallery.images)||gallery.images.length>10)throw Error('Invalid shared reference gallery.');gallery.images.forEach(checkRef);}
 const images=[...(ref?.mime?.startsWith('image/')?[{id:'legacy',sha256:ref.sha256,notes:ref.notes}]:[]),...(gallery?.images||[])];
 const refHash=images.length&&!(images.length===1&&images[0].id==='legacy')?hash(Buffer.from(JSON.stringify({legacy:ref?.sha256||'',images:images.map(i=>[i.id,i.sha256,i.notes||''])}))):String(ref?.sha256||'');
 if(String(record.designReferenceHash||'')!==refHash)throw Error('Shared review reference digest mismatch.');
 return {bundle,record,files};
}
async function collect(root,scope){
 const record=await pipeline.read(root,scope.key,{includeComparison:false});
 if(!record.exists)throw Error('No local review to synchronize.');
 const [wire,mock,ref]=await Promise.all([ticket.read(root,scope.key,'wireframe'),ticket.read(root,scope.key,'mockup'),refs.readBundle(root,scope.key)]);
 if(!wire.previews?.length||!mock.previews?.length||mock.previewError||record.wireframeRevision!==wire.revision||record.mockupRevision!==mock.revision||String(record.designReferenceHash||'')!==String(ref.sha256||''))throw Error('Local review evidence changed; regenerate or restore the exact revision.');
 const names=new Set(['ui-ux-workflow.json','ui-ux-workflow-v'+record.revisionNumber+'.json','wireframe.json','mockup.json']);
 for(const d of [wire,mock])for(const image of d.images||[])names.add(path.basename(image));
 const dir=path.dirname(pipeline.location(root,scope.key));
 for(const name of ['reference.json','images.json'])if(await fs.stat(path.join(dir,name)).then(()=>true,e=>e.code==='ENOENT'?false:Promise.reject(e)))names.add(name);
 if(ref.filename)names.add(ref.filename);for(const image of ref.images||[])names.add(image.filename);
 const files=[];let size=0;
 for(const name of names){if(!allowed.test(name))throw Error('Invalid review artifact path.');const file=path.join(dir,name);await ticket.checkPath(root,file);const st=await fs.lstat(file);if(st.nlink!==1||st.size>MAX||size+st.size*4/3>MAX)throw Error('Review artifact too large or unsafe.');const b=await fs.readFile(file);size+=b.length*4/3;files.push({name,sha:hash(b),data:b.toString('base64')});}
 const bundle={schema:1,...scope,sourceBRHash:record.sourceBRHash,revision:record.revision,files};validate(bundle,scope);return bundle;
}
class Store{
 constructor({registry,projectId,config,token}){this.config=config;this.token=token;this.vault=new ConfluenceSourceVault({registry,projectId,config,token});}
 async location(scope,create){const space=await getConfluenceSpace(this.config,this.token),page=await this.vault.page(space,create);if(!page)return null;const pageId=String(page.id),name='ATGV-review-UX-'+scope.key+'.json',entries=(await this.vault.attachments(pageId)).filter(x=>x.title===name);if(entries.length>1)throw Error('Duplicate shared design review packages.');return {pageId,name,entry:entries[0]};}
 async read(scope){const loc=await this.location(scope,false);if(!loc?.entry)return null;const bytes=await this.vault.download(loc.pageId,loc.entry);if(bytes.length>MAX)throw Error('Shared review exceeds size limit.');return validate(JSON.parse(bytes.toString('utf8')),scope);}
 async write(scope,bundle,expectedRevision=''){
  validate(bundle,scope);const loc=await this.location(scope,true),prior=await this.read(scope);
  if(prior?.bundle.revision===bundle.revision)return prior;
  if((prior?.bundle.revision||'')!==expectedRevision)throw Error('Shared design changed on another computer. Reload before publishing or approving.');
  const bytes=Buffer.from(JSON.stringify(bundle));if(bytes.length>MAX)throw Error('Shared review exceeds size limit.');
  const latest=await this.location(scope,false);
  if((latest?.entry?.id||'')!==(loc.entry?.id||'')||latest?.entry?.version?.number!==loc.entry?.version?.number)throw Error('Shared design attachment changed.');
  if(loc.entry)await this.vault.updateAttachment(loc.pageId,loc.entry,loc.name,bytes);else await this.vault.upload(loc.pageId,loc.name,bytes);
  const saved=await this.read(scope);if(saved?.bundle.revision!==bundle.revision)throw Error('Shared review upload could not be verified.');return saved;
 }
}
async function restore(root,scope,remote){
 if(!remote)return null;const verified=validate(remote.bundle,scope),local=await pipeline.read(root,scope.key,{includeComparison:false});
 if(local.revision===verified.bundle.revision)return local;
 if(local.exists)throw Error('A different local design exists. Preserve it; use a clean workspace to open the shared review.');
 const dir=path.dirname(pipeline.location(root,scope.key));
 // Never replace local references or a partly generated draft with remote bytes.
 for(const [name,b] of verified.files){const file=path.join(dir,name);await ticket.checkPath(root,file);const existing=await fs.readFile(file).catch(e=>e.code==='ENOENT'?null:Promise.reject(e));if(existing&&hash(existing)!==hash(b))throw Error('Local design artifact differs: '+name);}
 await fs.mkdir(dir,{recursive:true});
 // Workflow pointer written last. A partial restore cannot look complete.
 const ordered=[...verified.files].sort(([a],[b])=>Number(a==='ui-ux-workflow.json')-Number(b==='ui-ux-workflow.json'));
 for(const [name,bytes] of ordered){const file=path.join(dir,name);await ticket.checkPath(root,file);try{await fs.writeFile(file,bytes,{flag:'wx',mode:0o600});}catch(e){if(e.code!=='EEXIST'||hash(await fs.readFile(file))!==hash(bytes))throw e;}}
 const record=await pipeline.read(root,scope.key),wire=await ticket.read(root,scope.key,'wireframe'),mock=await ticket.read(root,scope.key,'mockup'),ref=await refs.readBundle(root,scope.key);
 if(record.revision!==verified.bundle.revision||wire.revision!==record.wireframeRevision||mock.revision!==record.mockupRevision||!wire.previews?.length||!mock.previews?.length||String(ref.sha256||'')!==String(record.designReferenceHash||''))throw Error('Restored review could not be verified.');
 return record;
}
module.exports={binding,validate,collect,Store,restore};
