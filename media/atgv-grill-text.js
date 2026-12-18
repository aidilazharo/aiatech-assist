'use strict';
(function(root,factory){
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 else root.ATGVGrillText=api;
})(typeof window!=='undefined'?window:globalThis,function(){
 // This is plain text only. Do not use it to construct HTML or rewrite saved
 // decision IDs, source documents, or manually entered answers.
 const entities=Object.freeze({amp:'&',quot:'"',apos:"'",lt:'<',gt:'>',nbsp:'\u00a0',thinsp:'\u2009',
  lsquo:'‘',rsquo:'’',sbquo:'‚',ldquo:'“',rdquo:'”',bdquo:'„',laquo:'«',raquo:'»',lsaquo:'‹',rsaquo:'›',
  ndash:'–',mdash:'—',hellip:'…',bull:'•',middot:'·',copy:'©',reg:'®',trade:'™'});
 function decode(value){
  return String(value??'').replace(/&(?:amp;){0,2}(#x[\da-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi,(raw,code)=>{
   const entity=code.toLowerCase();
   if(entity[0]!=='#')return Object.hasOwn(entities,entity)?entities[entity]:raw;
   const n=entity[1]==='x'?parseInt(entity.slice(2),16):Number(entity.slice(1));
   if(n<32||n>=127&&n<=159||n>=0xd800&&n<=0xdfff||n>0x10ffff)return raw;
   const char=String.fromCodePoint(n);
   return /[\p{Cf}\p{Zl}\p{Zp}]/u.test(char)?raw:char;
  });
 }
 const extraPrefix='\nAdditional information: ';
 function selectedAnswer(saved,options){
  for(const option of options)for(const form of new Set([option,decode(option)])){
   if(saved===form)return {option,extra:''};
   if(saved.startsWith(form+extraPrefix))return {option,extra:saved.slice(form.length+extraPrefix.length)};
  }
  return {option:'',extra:saved};
 }
 return {decode,selectedAnswer,extraPrefix};
});
