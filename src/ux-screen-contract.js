'use strict';
// Derive a conservative, versioned visual contract from an explicitly described
// single-field CRUD screen. Unsupported screens must remain specification-only;
// never guess a form or claim that a simulated preview is the actual app.
const crypto=require('node:crypto');
const style=require('./repository-design-style');
function derive(screen,repositorySource){
 const text=[...(screen?.components||[]),...(screen?.interactions||[])].join('\n');
 const form=text.match(/(?:associated\s+)?([\p{L}][\p{L}\p{N} -]{0,45})\s+label\s*,\s*(?:text\s+)?input\b/iu);
 const range=text.match(/(\d+)\s*[–—-]\s*(\d+)\s+characters?\s+after trimming/i);
 const empty=text.match(/empty\s+(?:message|state)\s*[‘“'"]([^’”'"]{1,100})[’”'"]/i);
 if(!form||!range||!empty||!screen?.name||!/\bAdd button\b/i.test(text)||!/\bEdit and Delete buttons\b/i.test(text)||!/\bSave and Cancel buttons\b/i.test(text))return null;
 const min=Number(range[1]),max=Number(range[2]);
 if(!Number.isInteger(min)||!Number.isInteger(max)||min<1||max<min||max>1000)return null;
 const field=form[1].trim().replace(/^.*:\s*/,'');
 const contract={schema:1,kind:'single-field-crud',screen:String(screen.name),field,min,max,empty:empty[1],actions:['Add','Edit','Delete','Save','Cancel'],layout:{navigation:'existing-shell',content:'single-card',form:'label-input-action',list:'below-form'},palette:style.palette(repositorySource)};
 return {...contract,sha:crypto.createHash('sha256').update(JSON.stringify(contract)).digest('hex')};
}
module.exports={derive};
