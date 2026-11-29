'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const vm=require('node:vm');
const contract=require('../src/ux-screen-contract');
const exporter=require('../src/ux-prototype-export');
const screen={name:'Person names',purpose:'View and manage persisted names on one screen.',components:[
 'Heading: Person names. Placement within the existing application shell is unresolved.',
 'Add form: associated Person name label, text input, guidance ‘1–80 characters after trimming’, and Add button.',
 'Names region: loading status, load-error message with Retry, empty message ‘No names yet’, or an oldest-first list.',
 'Each list item shows the complete name and stable ID, plus Edit and Delete buttons with accessible names identifying the record.',
 'Inline editing state for the selected item: labeled name input prefilled with its current value, Save and Cancel buttons, and an associated field-error region.'
],interactions:[]};
const repositorySource={hasDesign:true,style:{colors:{accent:'#d31145'}}};
function design(s=screen){return {exists:true,status:'review',key:'TC-712',revisionNumber:2,repositorySource,prototype:{screens:[s]}};}
test('explicit CRUD screen produces a stable derived contract without inventing controls for unsupported screens',()=>{
 const c=contract.derive(screen,repositorySource);assert.equal(c.field,'Person name');assert.equal(c.max,80);assert.equal(c.min,1);assert.equal(c.empty,'No names yet');assert.equal(c.palette.accent,'#d31145');assert.match(c.sha,/^[a-f0-9]{64}$/);assert.deepEqual(c,contract.derive(screen,repositorySource));assert.equal(contract.derive({name:'Dashboard',components:['Report table']},repositorySource),null);
});
test('repository CRUD preview renders real controls, not the proposed component descriptions',async()=>{
 const html=exporter.render(design());assert.doesNotMatch(html,/Proposed components/);assert.match(html,/no application shell or live API loaded/);assert.match(html,/connect-src 'none'/);assert.match(html,/--accent:#d31145/);
 class Element{
  constructor(tag){this.tag=tag;this.children=[];this.attrs={};this.value='';}
  append(...items){this.children.push(...items);}
  replaceChildren(...items){this.children=items;}
  setAttribute(k,v){this.attrs[k]=v;}
  removeAttribute(k){delete this.attrs[k];}
  focus(){}
 }
 const root=new Element('main');
 const doc={getElementById:()=>root,createElement:tag=>new Element(tag)};
 const view=vm.runInNewContext(html.match(/<script>([\s\S]*?)<\/script>/)[1],{document:doc});
 await view.ready;
 const find=(tag,text)=>{const queue=[root];while(queue.length){const item=queue.shift();if(item.tag===tag&&(text===undefined||item.textContent===text))return item;queue.push(...item.children);}};
 const event={preventDefault(){}};
 assert.ok(find('p','No names yet'));
 const input=find('input'),form=find('form');await form.onsubmit(event);assert.equal(input.attrs['aria-invalid'],'true');
 input.value=' Ada ';await form.onsubmit(event);assert.ok(find('strong','Ada'));assert.equal(input.attrs['aria-invalid'],undefined);
 find('button','Edit').onclick();const editor=find('button','Save');assert.ok(editor);
 const editForm=root.children[0].children[2].children[0].children[0];editForm.children[1].value='Grace';await editForm.onsubmit(event);assert.ok(find('strong','Grace'));
 await find('button','Delete').onclick();assert.ok(find('p','No names yet'));
});
test('developer source guard rejects missing controls or tampered derived contract',()=>{
 const c=contract.derive(screen,repositorySource);
 assert.ok(contract.inspectSources([{derivedVisualContract:c}],['<h1>Person names</h1>']).length);
 assert.deepEqual(contract.inspectSources([{derivedVisualContract:c}],['<label>Person name</label><input/><button>Add</button><button>Edit</button><button>Delete</button><button>Save</button><button>Cancel</button><p>No names yet</p>']),[]);
 assert.match(contract.inspectSources([{derivedVisualContract:{...c,max:81}}],['<input/>']).join(' '),/checksum mismatch/);
});
