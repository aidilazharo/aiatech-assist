'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const text=require('../media/atgv-grill-text');
const grill=require('../src/ba-independent-grill');
const read=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');

test('workspace heading is renamed without renaming its requirements actions',()=>{
 const page=read('src/lib/webview/dashboard-html.js');
 assert.match(page,/<h2 id="baDocumentGroupsTitle">Business Analyst Workspace<\/h2>/);
 assert.match(page,/>Refresh Business Requirements<\/button>/);
 assert.match(page,/>New Business Requirements<\/button>/);
 assert.ok(page.indexOf('<script src="${grillTextJs}"></script>')<page.indexOf('<script src="${js}"></script>'));
});
test('grill decoder renders typographic references as plain text and leaves invalid references intact',()=>{
 assert.equal(text.decode('&ldquo;Health and Claims&rdquo; &amp; &#x2018;Healthcare&#8217;'),'“Health and Claims” & ‘Healthcare’');
 assert.equal(text.decode('&amp;ldquo;Healthcare&amp;rdquo; &notARef; &#0; &#xD800; &#x110000; &#x202e;'),'“Healthcare” &notARef; &#0; &#xD800; &#x110000; &#x202e;');
});
test('fresh AI output stores real punctuation and deduplicates equivalent Grill questions',()=>{
 const result=grill.parse({questions:[
  {key:'scope',question:'Use &ldquo;Healthcare&rdquo;?',suggestions:['Use &ldquo;Healthcare&rdquo;', 'Use “Healthcare”','Use two names']},
  {key:'scope',question:'Use “Healthcare”?',suggestions:[]}
 ]});
 assert.equal(result.length,1);
 assert.equal(result[0].question,'Use “Healthcare”?');
 assert.deepEqual(result[0].suggestions,['Use “Healthcare”','Use two names']);
});
test('the rendered radio selection decodes old labels without altering saved free text',()=>{
 const ui=read('media/start.js'),start=ui.indexOf('function atgvGrillChoices('),end=ui.indexOf('// Development banner',start);
 const element=tag=>({tag,style:{setProperty(){}},children:[],events:{},appendChild(x){this.children.push(x);},insertBefore(x,b){this.children.splice(this.children.indexOf(b),0,x);},setAttribute(){},addEventListener(name,fn){this.events[name]=fn;},dispatchEvent(){},set innerHTML(_){throw Error('HTML is not allowed');}});
 const render=vm.runInNewContext(ui.slice(start,end)+';atgvGrillChoices',{ATGVGrillText:text,document:{createElement:element},Event:class{}});
 const row=element('div'),input=element('textarea');input.id='q';
 const encoded='Use &ldquo;Healthcare&rdquo;',markup='Use &lt;i&gt;literal text&lt;/i&gt;',extra='My note: &ldquo;literal&rdquo;';
 input.value=encoded+text.extraPrefix+extra;row.appendChild(input);
 render(row,input,{suggestions:[encoded,markup]});
 const [group,,detail]=row.children;
 assert.equal(group.children[1].children[1].textContent,'Use “Healthcare”');
 assert.equal(group.children[1].children[0].checked,true);
 assert.equal(group.children[2].children[1].textContent,'Use <i>literal text</i>');
 assert.equal(detail.value,extra);
 assert.equal(input.value,encoded+text.extraPrefix+extra);
 group.children[2].children[0].events.change();
 assert.equal(input.value,'Use <i>literal text</i>'+text.extraPrefix+extra);
});
