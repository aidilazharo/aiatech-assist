'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const shared=require('../src/ux-crud-preview'),contracts=require('../src/ux-screen-contract'),style=require('../src/repository-design-style');
const frontend=require('../src/ux-frontend-code'),exporter=require('../src/ux-prototype-export');
const source={hasDesign:true,style:{colors:{accent:'#d31145'}}};
const screen=contracts.pin({name:'Person names',components:['Add form: associated Person name label, text input, 1–80 characters after trimming, and Add button.','Empty message “No names yet”.','Edit and Delete buttons.','Save and Cancel buttons.'],interactions:[]},source);
const record={exists:true,status:'approved',key:'TC-712',sourceStoryKey:'TC-712',revisionNumber:2,repositorySource:source,prototype:{screens:[screen]}};
function fixture(){
 class Element{
  constructor(tag){this.tag=tag;this.children=[];this.attrs={};this.value='';}
  append(...items){this.children.push(...items);}replaceChildren(...items){this.children=items;}
  setAttribute(k,v){this.attrs[k]=v;}removeAttribute(k){delete this.attrs[k];}focus(){}
 }
 const root=new Element('main');root.ownerDocument={createElement:tag=>new Element(tag)};
 function find(tag,text){const queue=[root];while(queue.length){const item=queue.shift();if(item.tag===tag&&(text===undefined||item.textContent===text))return item;queue.push(...item.children);}}
 return {root,find};
}
test('Designer simulation and published UI contain the identical shared DOM source and scoped CSS',()=>{
 const html=exporter.render(record),files=frontend.generate(record,record.sourceStoryKey).files,base='src/atgv-design/tc-712/';
 assert.ok(html.includes(shared.mount.toString()));assert.ok(html.includes(shared.css(screen.visualContract,style.contrast)));
 assert.ok(files[base+'SharedCrud.js'].includes(shared.mount.toString()));
 assert.equal(files[base+'Screens.css'],shared.css(screen.visualContract,style.contrast)+'\n');
 assert.match(files[base+'Screens.tsx'],/provider:CrudProvider/);
 assert.doesNotMatch(files[base+'SharedCrud.js'],/function memoryProvider/);
 assert.doesNotMatch(files[base+'Screens.tsx'],/memoryProvider|fetch\(/);
 assert.doesNotMatch(files[base+'Screens.tsx'],/Visual scaffold only/);
 const script=html.match(/<script>([\s\S]*?)<\/script>/)[1];new vm.Script(script);
 assert.throws(()=>shared.mount(screen.visualContract,{},null),/explicit data provider/);
});
test('live adapter boundary loads, mutates and refreshes records; uncertain requests require retry',async()=>{
 const {root,find}=fixture(),event={preventDefault(){}};
 let rows=[{id:'1',value:'Ada'}],failLoad=true,failMutation=false,creates=0;
 const provider={list:async()=>{if(failLoad)throw Error('network');return rows;},create:async value=>{creates++;if(failMutation)throw Error('uncertain');rows=[...rows,{id:'2',value}];},update:async(id,value)=>{rows=rows.map(x=>x.id===id?{id,value}:x);},remove:async id=>{rows=rows.filter(x=>x.id!==id);}};
 const view=shared.mount(screen.visualContract,root,provider);
 assert.equal(await view.ready,false);assert.equal(find('input').disabled,true);assert.ok(find('button','Retry'));
 failLoad=false;await find('button','Retry').onclick();assert.ok(find('strong','Ada'));assert.equal(find('input').disabled,false);
 const form=find('form'),input=find('input');input.value='Grace';failMutation=true;await form.onsubmit(event);
 assert.equal(creates,1);assert.ok(find('strong','Ada'));assert.ok(find('button','Retry'));assert.equal(input.disabled,true);
 await form.onsubmit(event);assert.equal(creates,1);
 failMutation=false;await find('button','Retry').onclick();await form.onsubmit(event);assert.ok(find('strong','Grace'));
 view.dispose();assert.equal(root.children.length,0);
});
