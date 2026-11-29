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

// This is only a source-level prerequisite, never visual approval. Labels may
// reside in reusable components or translations; runtime fidelity is separate.
function inspectSources(handoffs,sources){
 const code=sources.join('\n').replace(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g,' ').replace(/^\s*\/\/.*$/gm,' ');
 const problems=[];
 for(const item of handoffs||[]){
  const contract=item.derivedVisualContract;if(contract?.kind!=='single-field-crud')continue;
  const {sha,...body}=contract;
  if(crypto.createHash('sha256').update(JSON.stringify(body)).digest('hex')!==sha){problems.push('Derived visual contract checksum mismatch: '+contract.screen);continue;}
  const lower=code.toLowerCase();
  if(!/<(?:input|[A-Za-z][\w.]*Input)\b|createElement\(\s*['"]input['"]/i.test(code))problems.push('Derived visual contract requires an actual input control: '+contract.screen);
  for(const label of [contract.field,contract.empty,...contract.actions]){
   if(!lower.includes(label.toLowerCase()))problems.push('Derived visual contract label not found in frontend source: '+label);
  }
 }
 return problems;
}

module.exports={derive,inspectSources};
