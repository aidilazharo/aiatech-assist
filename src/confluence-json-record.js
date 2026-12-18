'use strict';
// Runtime Confluence records are plain JSON only. Migration is a separate administration operation.
const escapeHtml=text=>text.replace(/[&<>]/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[ch]));
const unescapeHtml=text=>text.replace(/&(#x[0-9a-f]+|#[0-9]+|amp|lt|gt|quot|apos|nbsp);/gi,(_m,entity)=>{
 if(entity[0]==='#')return String.fromCodePoint(entity[1].toLowerCase()==='x'?parseInt(entity.slice(2),16):Number(entity.slice(1)));
 return ({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:'\u00a0'})[entity.toLowerCase()];
});
const escapeRegex=text=>text.replace(/[.*+?^$\{\}()|[\]\\]/g,'\\$&');
const jsonMarker=marker=>marker.replace(/:$/,'')+'_JSON:';
function encodeJsonBlock(marker,raw,maxBytes){
 if(typeof raw!=='string'||Buffer.byteLength(raw,'utf8')>maxBytes)throw Error('Confluence JSON record exceeds the safe page size.');
 return '<pre>'+jsonMarker(marker)+'\n'+escapeHtml(raw)+'</pre>';
}
function locateJsonBlock(body,marker,maxBytes,options={}){
 const html=String(body||'');
 const missing=options.missing||'Missing or invalid Confluence JSON record marker.';
 const invalid=options.invalid||'Invalid Confluence JSON record.';
 const newPattern=new RegExp('<pre(?:\\s[^>]*)?>\\s*'+escapeRegex(jsonMarker(marker))+'\\s*([\\s\\S]*?)<\\/pre\\s*>','dgi');
 const matches=[...html.matchAll(newPattern)];
 if(matches.length!==1){
  if(matches.length===0&&(html.includes(marker)||(marker==='ATGV_APPROVED_JIRA_TEMPLATE_V1:'&&html.includes('data-atgv-approved-jira-template="1"')))){
   const error=Error('Legacy Confluence record requires the one-time JSON migration. No content was overwritten.');
   error.code='ATGV_CONFLUENCE_JSON_MIGRATION_REQUIRED';throw error;
  }
  throw Error(missing);
 }
 const encoded=matches[0][1];
 if(encoded.length>maxBytes*6||/[<>]/.test(encoded))throw Error(invalid);
 const raw=unescapeHtml(encoded);
 if(Buffer.byteLength(raw,'utf8')>maxBytes)throw Error(invalid);
 try{JSON.parse(raw);}catch{throw Error(invalid);}
 return {raw,range:matches[0].indices[1]};
}
function readJsonBlock(body,marker,maxBytes,options){
 return locateJsonBlock(body,marker,maxBytes,options).raw;
}
function replaceJsonBlock(html,marker,raw,maxBytes){
 const {range:[start,end]}=locateJsonBlock(html,marker,maxBytes);
 if(typeof raw!=='string'||Buffer.byteLength(raw,'utf8')>maxBytes)throw Error('Confluence JSON record exceeds the safe page size.');
 return html.slice(0,start)+escapeHtml(raw)+html.slice(end);
}
module.exports={encodeJsonBlock,readJsonBlock,replaceJsonBlock};
