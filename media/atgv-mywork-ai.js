'use strict';
// Shared My Work AI. The visual waits for guidance before showing copy or buttons.
// Suggestions are read-only; buttons navigate to existing role workflows only.
(function(){
  const byId=id=>document.getElementById(id);
  const root=()=>byId('atgvMyWorkAi');
  const safe=(value,max=480)=>String(value==null?'':value).replace(/[\x00-\x1f]/g,' ').trim().slice(0,max);
  const routes=Object.freeze({
    'business-analyst':{target:'discoveryView',fallback:'Verify your Business Requirements ownership',action:'View Business Requirements'},
    'solution-architect':{target:'architectBootstrap',fallback:'Review approved requirements and architecture prerequisites',action:'Review Architecture'},
    'ux-designer':{target:'uxDesignWorkspace',fallback:'Review assigned design tasks and developer handoff',action:'Continue UI/UX Design'},
    'software-developer':{target:'developerTaskDashboard',fallback:'Review assigned Jira tickets and your active development branch',action:'Continue Development'},
    'project-manager':{target:'pmDailyCockpit',fallback:'Review delivery progress and Jira blockers',action:'Review Project Delivery'},
    'qa-engineer':{target:'roleStepFlow',fallback:'Review Acceptance Criteria and pending test coverage',action:'Review QA Work'},
    'product-owner':{target:'roleStepFlow',fallback:'Review the prioritized backlog and decision dependencies',action:'Review Product Backlog'},
    'scrum-master':{target:'roleStepFlow',fallback:'Review sprint impediments and team dependencies',action:'Review Sprint Work'},
    'security-engineer':{target:'roleStepFlow',fallback:'Review threat assessments and outstanding security evidence',action:'Review Security Work'},
    'data-engineer':{target:'roleStepFlow',fallback:'Review data model, migrations and data quality tasks',action:'Review Data Work'},
    'uat-tester':{target:'roleStepFlow',fallback:'Review UAT scenarios and business sign-off evidence',action:'Review UAT Work'},
    'technical-writer':{target:'roleStepFlow',fallback:'Review documentation gaps and release notes',action:'Review Documentation'},
    'operations-support':{target:'roleStepFlow',fallback:'Review operations readiness, monitoring and incidents',action:'Review Operations'},
    'release-manager':{target:'roleStepFlow',fallback:'Review release gates, test evidence and rollback',action:'Review Release Readiness'},
    'technical-lead':{target:'roleStepFlow',fallback:'Review implementation risks and pending code reviews',action:'Review Technical Work'},
    'business-owner':{target:'roleStepFlow',fallback:'Review business decisions and outstanding approvals',action:'Review Approval Work'},
    'ai-ml-engineer':{target:'roleStepFlow',fallback:'Review model evaluations, monitoring and data dependencies',action:'Review AI/ML Work'},
    'compliance-officer':{target:'roleStepFlow',fallback:'Review compliance evidence, risks and exceptions',action:'Review Compliance'}
  });
  let signature='',project='',role='',pending=0,lastSnapshot=null,latest=null,lastAnswered=0,dailyBrief=null;
  let requestTimer=null,successTimer=null,watchdogTimer=null;
  function clearTimers(){
    clearTimeout(requestTimer);clearTimeout(successTimer);clearTimeout(watchdogTimer);
  }
  function state(name){
    const panel=root();if(!panel)return;
    panel.dataset.state=name;
    const label={
      idle:'AI ready',thinking:'AI reviewing current work',
      success:'AI recommendation ready',complete:'AI recommendation displayed'
    };
    byId('atgvMyWorkAiOrb')?.setAttribute('aria-label',label[name]||label.idle);
  }
  function displayResults(visible){
    const content=byId('atgvMyWorkAiContent');
    if(content)content.hidden=!visible;
  }
  function nextStep(snapshot){
    const info=routes[snapshot.roleId]||{
      target:'roleStepFlow',fallback:'Review the next available step in your role workflow',action:'Continue My Work'
    };
    const pendingTask=snapshot.tasks?.find(t=>!t.done&&t.title);
    const pendingIssue=snapshot.assigned?.find(t=>t.key&&!/^(done|closed|resolved)$/i.test(t.status));
    if(snapshot.roleId==='business-analyst')return {suggestion:'Verifying your Business Requirements ownership. You can view shared requirements while ownership is checked.',action:'View Business Requirements',target:info.target};
    let suggestion='';
    if((snapshot.roleId==='software-developer'||snapshot.roleId==='ux-designer')&&pendingIssue)
      suggestion='Continue '+pendingIssue.key+' ('+safe(pendingIssue.status,42)+') and review its next role-specific step.';
    else if(snapshot.next&&!/^(all local activities completed|business requirement flow completed)$/i.test(snapshot.next))
      suggestion='Continue with: '+safe(snapshot.next,180)+'.';
    else if(pendingTask)
      suggestion='Complete the next pending step: '+safe(pendingTask.title,145)+'.';
    else suggestion=info.fallback+'.';
    return {suggestion,action:info.action,target:info.target};
  }
  function navigateToWork(item=null){
    if(!root()||root().closest('main')?.classList.contains('hidden'))return;
    if(!project||!role){if(typeof navigate==='function')navigate('projects');return;}
    const selected=item&&typeof item==='object'?item:null;
    const candidate=selected?.target||'';
    const target=['project-settings','projects','role-workspace','discovery'].includes(candidate)
      ?candidate:role==='business-analyst'?'discovery':'role-workspace';
    const jiraKey=/^[A-Z][A-Z0-9_]{0,20}-[0-9]{1,12}$/.test(String(selected?.jiraKey||''))
      ?String(selected.jiraKey):'';
    const brId=/^BR-[0-9]{1,8}$/.test(String(selected?.brId||''))?String(selected.brId):'';
    // Only the verified project/role route is allowed. Main navigation checks
    // enabled roles and opens Jira through its separately secured issue modal.
    if(selected){
      window.dispatchEvent(new CustomEvent('atgv:mywork-open-task',{
        detail:{projectId:project,roleId:role,target,jiraKey,brId}
      }));
      return;
    }
    if(typeof navigate==='function')navigate(role==='business-analyst'?'discovery':'role-workspace');
    const workspace=byId('workView'),workflowTarget=routes[role]?.target||'roleStepFlow';
    const element=byId(workflowTarget);
    if(workspace&&!workspace.classList.contains('hidden')&&element&&!element.classList.contains('hidden'))
      element.scrollIntoView({behavior:'smooth',block:'start'});
  }
  function viewBusinessRequirements(){
    if(role!=='business-analyst'||!project||!root())return;
    window.dispatchEvent(new CustomEvent('atgv:mywork-open-task',{detail:{projectId:project,roleId:role,target:'ba-overview'}}));
  }
  function actionButtons(label,kind=''){
    const list=byId('atgvMyWorkAiActions');if(!list)return;
    // Preserve the static navigation button (including its click listener)
    // when AI recommendations replace the role-specific action buttons.
    const overview=list.querySelector?.('#atgvMyWorkOpenOverview');
    list.replaceChildren();
    const primary=document.createElement('button');
    primary.type='button';
    primary.textContent=safe(label,90)||nextStep(latest).action;
    primary.className='atgv-mywork-ai-button';
    primary.addEventListener('click',()=>{
      if(role==='business-analyst'&&kind==='new')window.dispatchEvent(new CustomEvent('atgv:mywork-open-task',{detail:{projectId:project,roleId:role,target:'new-business-requirements'}}));
      else if(role==='business-analyst'&&kind==='transfer'){if(typeof send==='function')send('baOwnersRefresh');navigateToWork();}
      else if(role==='business-analyst'&&(kind==='view'||!kind||/^view business requirements?$/i.test(primary.textContent)))viewBusinessRequirements();
      else navigateToWork();
    });
    list.append(primary);
    if(role==='business-analyst'){
      if(kind==='new'){
        const view=document.createElement('button');view.type='button';view.className='atgv-mywork-ai-button';
        view.textContent='View Business Requirements';view.addEventListener('click',viewBusinessRequirements);list.append(view);
      }else{
        // Always expose the independent new-cycle action, even during the
        // ownership check or when the current source belongs to someone else.
        // The host revalidates identity and publication before any mutation.
        const create=document.createElement('button');create.type='button';create.className='atgv-mywork-ai-button';
        create.textContent='New Business Requirements';
        create.addEventListener('click',()=>window.dispatchEvent(new CustomEvent('atgv:mywork-open-task',{detail:{projectId:project,roleId:role,target:'new-business-requirements'}})));
        if(kind==='view'||!kind)list.prepend(create);else list.append(create);
      }
    }
    const again=document.createElement('button');
    again.type='button';again.textContent='Review again';
    again.className='atgv-mywork-ai-button';
    again.addEventListener('click',()=>{signature='';if(lastSnapshot)update(lastSnapshot);});
    if(overview)list.prepend(overview);
    list.append(again);
  }
  function result(message,action,error,requestId,kind=''){
    if(requestId!==pending||!latest||!root())return;
    lastAnswered=requestId;
    clearTimeout(watchdogTimer);
    clearTimeout(successTimer);
    const next=nextStep(latest);
    const supplied=safe(message,420);
    byId('atgvMyWorkAiTitle').textContent='AI · '+latest.roleName+' · Next step';
    const text=supplied||next.suggestion;
    if(typeof window.ATGVMyWorkChat?.showSuggestion==='function')window.ATGVMyWorkChat.showSuggestion(text);
    else byId('atgvMyWorkAiText').textContent=text;
    actionButtons(action||next.action,kind);
    displayResults(true);
    if(error){state('idle');return;}
    state('success');
    successTimer=setTimeout(()=>{if(requestId===pending)state('complete');},1250);
  }
  function update(snapshot){
    if(!snapshot||!snapshot.projectId||!snapshot.roleId||!root())return;
    lastSnapshot=snapshot;
    const compact={
      projectId:safe(snapshot.projectId,90),roleId:safe(snapshot.roleId,80),
      roleName:safe(snapshot.roleName,100),progress:safe(snapshot.progress,35),
      next:safe(snapshot.next,180),
      tasks:Array.isArray(snapshot.tasks)?snapshot.tasks.slice(0,16).map(t=>({title:safe(t.title,120),done:t.done===true})):[],
      assigned:Array.isArray(snapshot.assigned)?snapshot.assigned.slice(0,8).map(t=>({key:safe(t.key,40),status:safe(t.status,60)})):[],
      requirements:Array.isArray(snapshot.requirements)?snapshot.requirements.slice(0,10).map(b=>({id:safe(b.id,40),status:safe(b.status,50)})):[]
    };
    const newSignature=JSON.stringify(compact);
    if(newSignature===signature)return;
    if(project!==compact.projectId||role!==compact.roleId)dailyBrief=null;
    signature=newSignature;latest=compact;project=compact.projectId;role=compact.roleId;
    const requestId=++pending;
    clearTimers();
    // Provide a verified navigation button immediately; the AI only refines the explanation.
    const next=nextStep(compact);
    byId('atgvMyWorkAiTitle').textContent='AI · '+compact.roleName+' · Next step';
    if(typeof window.ATGVMyWorkChat?.resetSuggestion==='function')window.ATGVMyWorkChat.resetSuggestion(next.suggestion);
    else byId('atgvMyWorkAiText').textContent=next.suggestion;
    actionButtons(next.action);
    displayResults(true);state('thinking');
    requestTimer=setTimeout(()=>{
      if(requestId!==pending)return;
      if(typeof send==='function')send('roleAiReview',{projectId:project,roleId:role,context:compact,requestId});
      else{
        const next=nextStep(compact);
        result(next.suggestion,next.action,true,requestId);
      }
    },300);
    // Even if the provider is offline or never returns, offer a grounded next step.
    watchdogTimer=setTimeout(()=>{
      if(requestId!==pending||lastAnswered===requestId)return;
      const next=nextStep(compact);
      result(next.suggestion,next.action,true,requestId);
    },18000);
  }
  // Per-task navigation replaces the persistent generic next-action bar.
  window.addEventListener('message',event=>{
    const msg=event.data||{};
    if(msg.projectId!==project||msg.roleId!==role)return;
    if(msg.type==='roleAiDailyBrief'&&msg.requestId===pending){
      dailyBrief=msg.brief&&typeof msg.brief==='object'?msg.brief:null;
      return;
    }
    if(msg.type==='roleAiSuggestion'&&msg.requestId===pending)
      result(msg.message,msg.actionLabel,msg.error===true,msg.requestId,msg.actionKind);
  });
  // A new visit rechecks today's recommendations rather than displaying a
  // stale previous day's summary, without clearing the user's chat history.
  window.ATGVMyWorkAI={update,openTask:navigateToWork,
    selectRole(snapshot){
      if(!snapshot?.projectId||!snapshot.roleId||!root())return;
      if(project===snapshot.projectId&&role===snapshot.roleId)return;
      // The public update method also scopes the conversation before rendering.
      window.ATGVMyWorkAI.update(snapshot);
    },
    isCurrentReview(message){return !!latest&&message?.projectId===project&&message.roleId===role&&message.requestId===pending;},
    refresh(){
    signature='';
    if(lastSnapshot)window.ATGVMyWorkAI.update(lastSnapshot);
    // No generic persistent action is displayed when no project is loaded.
  }};
  let visibleLast=false;
  window.addEventListener('atgv:viewchange',()=>{
    const visible=!!root()&&!root().closest('main')?.classList.contains('hidden');
    if(visible&&!visibleLast)window.ATGVMyWorkAI.refresh();
    visibleLast=visible;
  });
})();