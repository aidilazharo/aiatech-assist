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

// A pinned contract is part of the review snapshot.
function validate(contract,screen){
 if(contract===null)return null;
 if(!contract||contract.schema!==1||contract.kind!=='single-field-crud'||contract.screen!==screen?.name||typeof contract.field!=='string'||!contract.field||contract.field.length>46||typeof contract.empty!=='string'||!contract.empty||contract.empty.length>100||!Number.isInteger(contract.min)||!Number.isInteger(contract.max)||contract.min<1||contract.max<contract.min||contract.max>1000)throw Error('Invalid pinned UI/UX screen contract.');
 if(JSON.stringify(contract.actions)!==JSON.stringify(['Add','Edit','Delete','Save','Cancel'])||JSON.stringify(contract.layout)!==JSON.stringify({navigation:'existing-shell',content:'single-card',form:'label-input-action',list:'below-form'}))throw Error('Unsupported pinned UI/UX controls or layout.');
 if(!contract.palette||Object.keys(contract.palette).sort().join(',')!=='accent,bg,chip,frame,ink,line,muted,soft,top'||Object.values(contract.palette).some(v=>typeof v!=='string'||!/^#(?:[a-f0-9]{3}|[a-f0-9]{6})$/i.test(v)))throw Error('Invalid pinned UI/UX color tokens.');
 const {sha,...body}=contract;
 if(crypto.createHash('sha256').update(JSON.stringify(body)).digest('hex')!==sha)throw Error('Pinned UI/UX screen contract checksum mismatch.');
 return contract;
}
function resolve(screen,repositorySource){
 return Object.hasOwn(screen,'visualContract')?validate(screen.visualContract,screen):derive(screen,repositorySource);
}
function pin(screen,repositorySource){
 return {...screen,visualContract:derive(screen,repositorySource)};
}
module.exports={derive,inspectSources,validate,resolve,pin};
