'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const root=path.resolve(__dirname,'..');
const read=name=>fs.readFileSync(path.join(root,name),'utf8');
const html=read('src/lib/webview/dashboard-html.js');
const css=read('media/atgv-mywork-ai.css');
const ui=read('media/atgv-mywork-ai.js');
const start=read('media/start.js');
const host=read('src/lib/runtime/extension-runtime.js');
const packageJson=JSON.parse(read('package.json'));

function fixture(){
  const handlers={},sent=[],timeouts=new Map(),calls=[],events=[];
  let id=0;
  const element=()=>({
    hidden:false,children:[],classList:{contains:()=>false},
    setAttribute(name,value){this[name]=value;},
    replaceChildren(...children){this.children=children;},
    append(child){this.children.push(child);},
    prepend(child){this.children.unshift(child);},
    addEventListener(name,fn){this['on'+name]=fn;},
    scrollIntoView(){calls.push('scroll');},
    closest(){return {classList:{contains:()=>false}};}
  });
  const nodes=new Map();
  for(const key of ['atgvMyWorkAi','atgvMyWorkAiOrb','atgvMyWorkAiContent',
      'atgvMyWorkAiText','atgvMyWorkAiActions','atgvMyWorkAiTitle',
      'discoveryView','architectBootstrap','uxDesignWorkspace',
      'developerTaskDashboard','pmDailyCockpit','roleStepFlow'])nodes.set(key,element());
  nodes.get('atgvMyWorkAi').dataset={state:'idle'};
  const document={
    getElementById:key=>nodes.get(key)||null,
    createElement:()=>element()
  };
  const window={
    addEventListener:(name,fn)=>{handlers[name]=fn;},
    dispatchEvent:event=>events.push(event)
  };
  const timers={
    setTimeout(fn,ms){const key=++id;timeouts.set(key,{fn,ms});return key;},
    clearTimeout(key){timeouts.delete(key);},
    fire(ms){const entry=[...timeouts].find(([,item])=>item.ms===ms);if(!entry)return false;
      timeouts.delete(entry[0]);entry[1].fn();return true;}
  };
  const navigate=x=>calls.push('navigate:'+x);
  const send=(name,payload)=>sent.push({name,payload});
  vm.runInNewContext(ui,{window,document,send,navigate,CustomEvent,
    setTimeout:timers.setTimeout.bind(timers),clearTimeout:timers.clearTimeout.bind(timers)});
  const update=window.ATGVMyWorkAI.update;
  const reply=msg=>handlers.message({data:msg});
  return {nodes,send,update,reply,sent,timers,calls,events};
}
const sample=(roleId='business-analyst')=>({
  projectId:'project-one',roleId,roleName:'Business Analyst',progress:'35%',next:'Complete 12 discovery questions',
  tasks:[{title:'Discovery',done:false}],requirements:[{id:'BR-01',status:'draft'}],
  assigned:[{key:'TC-7',status:'In Progress'}]
});
test('panel is shared by all My Work roles and includes a reactive canvas and chat',()=>{
  const begin=html.indexOf('<main id="myWorkView"');
  const panel=html.indexOf('id="atgvMyWorkAi"',begin);
  const end=html.indexOf('</main>',begin);
  const workspace=html.indexOf('<main id="workView"');
  const roles=html.indexOf('id="baMyWorkDashboard"',workspace);
  assert.ok(begin>=0&&panel>begin&&panel<end&&end<workspace&&roles>workspace);
  assert.doesNotMatch(html.slice(workspace,html.indexOf('</main>',workspace)),/id="atgvMyWorkAi"/);
  assert.equal(html.match(/id="atgvMyWorkAi"/g)?.length,1);
  const section=html.slice(panel,roles);
  const header=html.slice(html.indexOf('<header class="app-header"'),html.indexOf('</header>')+9);
  assert.match(header,/<canvas id="atgvMyWorkAiOrb"/);
  assert.doesNotMatch(section,/<canvas id="atgvMyWorkAiOrb"/);
  assert.equal(html.match(/id="atgvMyWorkAiOrb"/g)?.length,1);
  assert.match(section,/id="atgvMyWorkAiInput"/);
  assert.match(section,/id="atgvMyWorkAiSend"/);
  assert.match(section,/id="atgvMyWorkAiConversation"/);
  assert.match(section,/id="atgvMyWorkAiContent" class="atgv-mywork-ai-content" hidden/);
  assert.match(css,/background:#000!important;color:#fff!important/);
  assert.match(css,/border:0!important/);
});
test('waveform wakes for text and fades through slowing, line and sleeping states',()=>{
 const wave=read('media/atgv-mywork-wave-chat.js');
 assert.match(wave,/LINE ONLY/);
 assert.match(wave,/SLOWING/);
 assert.match(wave,/FADING/);
 assert.match(wave,/SLEEPING/);
 assert.match(wave,/requestAnimationFrame\(frame\)/);
 assert.match(wave,/Math\.random\(\)/);
 assert.match(wave,/typewriter/);
 assert.match(wave,/roleAiChat/);
 assert.match(css,/prefers-reduced-motion:reduce/);
});
test('BA actions are available immediately and guidance updates after a scoped response',()=>{
  const f=fixture();
  const actions=f.nodes.get('atgvMyWorkAiActions');
  f.update(sample());
  assert.equal(f.nodes.get('atgvMyWorkAi').dataset.state,'thinking');
  assert.equal(f.nodes.get('atgvMyWorkAiContent').hidden,false);
  assert.deepEqual(actions.children.map(button=>button.textContent),[
    'New Business Requirements','View Business Requirements','Review again'
  ]);
  actions.children[1].onclick();
  assert.equal(f.events.length,1);
  assert.equal(f.events[0].type,'atgv:mywork-open-task');
  assert.deepEqual({...f.events[0].detail},{
    projectId:'project-one',roleId:'business-analyst',target:'ba-overview'
  });
  assert.equal(f.sent.length,0);
  assert.equal(f.timers.fire(300),true);
  assert.equal(f.sent.length,1);
  assert.equal(f.sent[0].name,'roleAiReview');
  assert.equal(f.sent[0].payload.roleId,'business-analyst');
  f.reply({type:'roleAiSuggestion',projectId:'project-one',roleId:'business-analyst',
    requestId:1,message:'Complete the 12 discovery questions.',actionLabel:'Open Business Requirements',actionKind:'view',error:false});
  assert.equal(f.nodes.get('atgvMyWorkAiContent').hidden,false);
  assert.equal(f.nodes.get('atgvMyWorkAiText').textContent,'Complete the 12 discovery questions.');
  assert.deepEqual(actions.children.map(button=>button.textContent),[
    'New Business Requirements','Open Business Requirements','Review again'
  ]);
  assert.equal(f.nodes.get('atgvMyWorkAi').dataset.state,'success');
  assert.equal(f.timers.fire(1250),true);
  assert.equal(f.nodes.get('atgvMyWorkAi').dataset.state,'complete');
  actions.children[1].onclick();
  assert.equal(f.events.at(-1).detail.target,'ba-overview');
});
test('AI suggestions open Role Workspace for non-BA roles and do not scroll hidden work sections',()=>{
 const f=fixture();
 f.update(sample('software-developer'));f.timers.fire(300);
 f.reply({type:'roleAiSuggestion',projectId:'project-one',roleId:'software-developer',requestId:1,
  message:'Open the development task.',actionLabel:'Open Development Work',error:false});
 f.nodes.get('atgvMyWorkAiActions').children[0].onclick();
 assert.ok(f.calls.includes('navigate:role-workspace'));
 assert.equal(f.calls.includes('scroll'),false);
});
test('all roles have grounded suggestions when no provider response arrives',()=>{
  for(const roleId of ['business-analyst','solution-architect','ux-designer',
    'software-developer','project-manager','qa-engineer']){
    const f=fixture();
    const data=sample(roleId);
    data.roleName=roleId;
    f.update(data);
    f.timers.fire(300);
    assert.equal(f.timers.fire(18000),true);
    assert.equal(f.nodes.get('atgvMyWorkAiContent').hidden,false,roleId);
    assert.ok(f.nodes.get('atgvMyWorkAiText').textContent.length>12,roleId);
    const buttons=f.nodes.get('atgvMyWorkAiActions').children;
    if(roleId==='business-analyst'){
      assert.deepEqual(buttons.map(button=>button.textContent),[
        'New Business Requirements','View Business Requirements','Review again'
      ],roleId);
    }else{
      assert.equal(buttons.length,2,roleId);
    }
  }
});
test('stale responses cannot overwrite next role, Review again re-analyzes',()=>{
  const f=fixture();
  f.update(sample('business-analyst'));
  f.update(sample('ux-designer'));
  f.reply({type:'roleAiSuggestion',projectId:'project-one',roleId:'business-analyst',
    requestId:1,message:'Ignore this stale suggestion'});
  assert.equal(f.nodes.get('atgvMyWorkAiContent').hidden,false);
  f.reply({type:'roleAiSuggestion',projectId:'project-one',roleId:'ux-designer',
    requestId:2,message:'Review the design workflow',error:false});
  const buttons=f.nodes.get('atgvMyWorkAiActions').children;
  assert.equal(buttons.length,2);
  buttons[1].onclick();
  assert.equal(f.nodes.get('atgvMyWorkAiContent').hidden,false);
  assert.equal(f.nodes.get('atgvMyWorkAi').dataset.state,'thinking');
});
test('AI calls are read-only and scoped to visible role work',()=>{
  assert.match(start,/if\(view==='myWork'\)window\.ATGVMyWorkAI\?\.update/);
  assert.match(host,/case 'roleAiReview'/);
  assert.match(host,/requireOpened\(\)/);
  assert.match(host,/activeAiTarget\(\)/);
  assert.match(host,/const groundedNext=/);
  assert.match(ui,/send\('roleAiReview'/);
  assert.doesNotMatch(ui,/send\('(?:brJiraSync|pmJiraSetAssignee|architectApproveStack|uxPublishFrontend|delete|publish)'/);
  assert.match(host,/The AI cannot invoke commands/);
  assert.match(packageJson.version,/^\d+\.\d+\.\d+$/);
  assert.equal(packageJson.atgvDisplayVersion,packageJson.version);
});

test('BA briefing View Business Requirements opens unfiltered All Jira Project Items, not the editor',()=>{
 const f=fixture();f.update(sample());f.timers.fire(300);
 f.reply({type:'roleAiSuggestion',projectId:'project-one',roleId:'business-analyst',requestId:1,message:'No BRs in progress.',actionLabel:'New Business Requirements',actionKind:'new',error:false});
 const buttons=f.nodes.get('atgvMyWorkAiActions').children;
 assert.deepEqual(buttons.map(b=>b.textContent),['New Business Requirements','View Business Requirements','Review again']);
 buttons[1].onclick();
 assert.equal(f.events.at(-1).detail.target,'ba-overview');
 assert.equal(f.events.at(-1).detail.projectId,'project-one');
 buttons[0].onclick();assert.equal(f.events.at(-1).detail.target,'new-business-requirements');
 const route=start.slice(start.indexOf("window.addEventListener('atgv:mywork-open-task'"),start.indexOf("window.addEventListener('atgv:mywork-switch-role'"));
 assert.match(route,/detail\.projectId!==activeId/);
 assert.match(route,/target==='ba-overview'/);
 assert.match(route,/navigate\('ba-overview'\)/);
 assert.match(route,/baJiraBrFilter.*baJiraTypeFilter.*baJiraStatusFilter.*baJiraRoleFilter/);
 assert.match(route,/baJiraView='list';renderBAJiraInventory\(\)/);
 assert.doesNotMatch(ui,/textContent='(?:Independent BRs|Select BR)'/);
});
test('BA resume and transfer still open the existing BR workflow',()=>{
 for(const [kind,label] of [['resume','Resume Business Requirements'],['transfer','Review Transfer']]){
  const f=fixture();f.update(sample());f.timers.fire(300);
  f.reply({type:'roleAiSuggestion',projectId:'project-one',roleId:'business-analyst',requestId:1,message:'Continue.',actionLabel:label,actionKind:kind,error:false});
  f.nodes.get('atgvMyWorkAiActions').children[0].onclick();
  assert.ok(f.calls.includes('navigate:discovery'));
 }
});
