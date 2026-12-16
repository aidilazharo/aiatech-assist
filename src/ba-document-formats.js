'use strict';
// Accept file selection without trusting the extension. Never execute source
// documents, follow external relationships, or invent content from binary files.
const path=require('node:path');
const {TextDecoder}=require('node:util');
const {zipEntries,parseXml}=require('./docx-extractor');
function sourceExtension(filename){
 const ext=path.extname(String(filename||'')).toLowerCase();
 return /^\.[a-z0-9]{1,16}$/.test(ext)?ext:'.bin';
}
function extractText(data){
 let text;
 try{
  const encoding=data[0]===255&&data[1]===254?'utf-16le':data[0]===254&&data[1]===255?'utf-16be':'utf-8';
  text=new TextDecoder(encoding,{fatal:true}).decode(data);
 }catch{throw Error('Unsupported or unreadable binary document. Provide a searchable PDF, Office Open XML, OpenDocument or plain-text copy.');}
 if(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text))throw Error('Unsupported binary or encrypted document. Provide a readable text or searchable PDF copy.');
 if(/^\s*\{\\rtf\d/i.test(text))throw Error('RTF requires conversion to DOCX, searchable PDF or plain text before AI review.');
 return text;
}
function extractOpenDocument(data){
 const read=zipEntries(data);
 const xml=read('content.xml');let text='',depth=0;
 const textNs='urn:oasis:names:tc:opendocument:xmlns:text:1.0';
 parseXml(xml,{opentag(n){if(n.uri===textNs&&['p','h'].includes(n.local))depth++;if(depth&&n.uri===textNs&&n.local==='tab')text+='\t';},
 text(v){if(depth)text+=v;},cdata(v){if(depth)text+=v;},
 closetag(n){if(n.uri===textNs&&['p','h'].includes(n.local)){depth=Math.max(0,depth-1);text+='\n';}}});
 if(!text.trim())throw Error('OpenDocument file has no readable text. Export a searchable PDF or text copy.');
 return text;
}
function extractOther(data,ext){
 if(['.odt','.ods','.odp'].includes(ext))return extractOpenDocument(data);
 return extractText(data);
}
module.exports={sourceExtension,extractOther,extractText,extractOpenDocument};
