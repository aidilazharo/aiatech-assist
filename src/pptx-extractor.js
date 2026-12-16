'use strict';
// Read visible text from bounded presentation slide parts, in presentation order.
// Do not follow external links, execute embedded content or resolve remote resources.
const path=require('node:path').posix;
const {zipEntries,parseXml}=require('./docx-extractor');
const DRAWING=new Set(['http://schemas.openxmlformats.org/drawingml/2006/main','http://purl.oclc.org/ooxml/drawingml/main']);
const attr=(n,k)=>Object.values(n.attributes||{}).find(a=>a.local===k)?.value||'';
function extractPptx(data){
 const read=zipEntries(data),ids=[],relationships=new Map();
 parseXml(read('ppt/presentation.xml'),{opentag(n){if(n.local==='sldId'){
  const id=Object.values(n.attributes||{}).find(a=>a.local==='id'&&a.prefix==='r')?.value;
  if(!id)throw Error('Invalid PowerPoint slide relationship.');ids.push(id);
 }}});
 if(!ids.length||ids.length>250)throw Error('PowerPoint must contain 1–250 slides.');
 parseXml(read('ppt/_rels/presentation.xml.rels'),{opentag(n){
  if(n.local!=='Relationship'||!attr(n,'Type').endsWith('/slide'))return;
  const id=attr(n,'Id'),target=attr(n,'Target');
  if(!id||!target||relationships.has(id)||attr(n,'TargetMode').toLowerCase()==='external')throw Error('Invalid PowerPoint slide relationship.');
  const resolved=target.startsWith('/')?path.normalize(target.slice(1)):path.normalize(path.join('ppt',target));
  if(!/^ppt\/slides\/slide[0-9]+\.xml$/.test(resolved))throw Error('Unsafe PowerPoint slide path.');
  relationships.set(id,resolved);
 }});
 const slides=[];
 for(const [i,id] of ids.entries()){
  if(!relationships.has(id))throw Error('PowerPoint slide is missing.');
  let text='',capture=0;
  parseXml(read(relationships.get(id)),{opentag(n){if(DRAWING.has(n.uri)&&n.local==='t')capture++;},
   text(v){if(capture)text+=v;},cdata(v){if(capture)text+=v;},
   closetag(n){if(DRAWING.has(n.uri)&&n.local==='t')capture--;if(DRAWING.has(n.uri)&&n.local==='p')text+='\n';}});
  if(text.trim())slides.push('## Slide '+(i+1)+'\n'+text.trim());
 }
 if(!slides.length)throw Error('PowerPoint has no readable slide text. Provide a text-based presentation.');
 return slides.join('\n\n');
}
module.exports={extractPptx};
