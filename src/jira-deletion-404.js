'use strict';
// A direct issue-level 404 is locally unavailable, not proof of remote deletion.
function isIssue404(error,key){
 const message=String(error?.message||error||'');
 if(!/^HTTP 404\b/.test(message)&&error?.status!==404)return false;
 const route=/\/rest\/api\/3\/issue\/([A-Z][A-Z0-9_]*-\d+)(?=[?:\s]|$)/i.exec(message);
 return route?route[1].toUpperCase()===String(key).toUpperCase():/^HTTP 404$/.test(message.trim());
}
async function readOrAbsent(read,key){
 try{return await read();}catch(error){if(isIssue404(error,key))return null;throw error;}
}
module.exports={isIssue404,readOrAbsent};
