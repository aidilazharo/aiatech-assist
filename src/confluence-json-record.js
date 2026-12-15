'use strict';
// All new and updated Confluence records use plain JSON. Legacy decoding is read-only.
const escapeHtml=text=>text.replace(/[&<>]/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[ch]));
const unescapeHtml=text=>text.replace(/&(#x[0-9a-f]+|#[0-9]+|amp|lt|gt|quot|apos);/gi,(_m,entity)=>{
 if(entity[0]==='#')return String.fromCodePoint(entity[1].toLowerCase()==='x'?parseInt(entity.slice(2),16):Number(entity.slice(1)));
 return ({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"})[entity.toLowerCase()];
});
const escapeRegex=text=>text.replace(/[.*+?^$\{\}()|[\]\\]/g,'\\$&');
const jsonMarker=marker=>marker.replace(/:$/,'')+'_JSON:';
function encodeJsonBlock(marker,raw,maxBytes){
 if(typeof raw!=='string'||Buffer.byteLength(raw,'utf8')>maxBytes)throw Error('Confluence JSON record exceeds the safe page size.');
 return '<pre>'+jsonMarker(marker)+'\n'+escapeHtml(raw)+'</pre>';
}
function readJsonBlock(body,marker,maxBytes,options={}){
 const html=String(body||'');
 const missing=options.missing||'Missing or invalid Confluence JSON record marker.';
 const invalid=options.invalid||'Invalid Confluence JSON record.';
 const newPattern=new RegExp('<pre(?:\\s[^>]*)?>\\s*'+escapeRegex(jsonMarker(marker))+'\\s*([\\s\\S]*?)<\\/pre\\s*>','gi');
 const matches=[...html.matchAll(newPattern)];
 if(matches.length>1)throw Error(missing);
 let raw;
 if(matches.length===1){
  const encoded=matches[0][1];
  if(encoded.length>maxBytes*6||/[<>]/.test(encoded))throw Error(invalid);
  raw=unescapeHtml(encoded);
 }else{
  const legacy=options.legacyPattern||new RegExp(escapeRegex(marker)+'([A-Za-z0-9+/=]+)','g');
  const old=[...html.matchAll(legacy)];
  if(old.length!==1)throw Error(missing);
  if(old[0][1].length>Math.ceil(maxBytes/3)*4)throw Error(invalid);
  raw=Buffer.from(old[0][1],'base64').toString('utf8');
 }
 if(Buffer.byteLength(raw,'utf8')>maxBytes)throw Error(invalid);
 return raw;
}
module.exports={encodeJsonBlock,readJsonBlock};
