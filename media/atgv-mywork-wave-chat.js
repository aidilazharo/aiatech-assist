'use strict';
// Canvas-only waveform. The AI instructions are constructed in the extension host.
(function initStartupCursorWave(){
 const card=document.getElementById('startupComputerCard'),gate=document.getElementById('gateView'),details=document.getElementById('startupPrerequisiteDetails');
 const summary=details?.querySelector('summary');
 if(!card||!gate||!summary||document.getElementById('startupCursorWave'))return;
 const canvas=document.createElement('canvas');
 canvas.id='startupCursorWave';canvas.setAttribute('aria-hidden','true');
 Object.assign(canvas.style,{display:'block',position:'absolute',inset:'0',width:'100%',height:'100%',pointerEvents:'none'});
 const ctx=canvas.getContext('2d');if(!ctx)return;
 summary.prepend(canvas);
 summary.classList.add('atgv-startup-circular-wave');
 const motion=window.matchMedia?.('(prefers-reduced-motion: reduce)');
 const clamp=(n,min,max)=>Math.min(max,Math.max(min,n));
 // Loosely traced from the bundled atgv-mark.png: mountain crest and AIA lettering.
 // The middle is deliberately left empty for the actual prerequisite status.
 const emblem=[
  [[.19,.28],[.28,.20],[.32,.23],[.36,.24],[.43,.16],[.48,.13],[.52,.09],[.56,.14],[.65,.18],[.70,.24],[.81,.28]],
  [[.22,.30],[.30,.26],[.34,.27],[.39,.24],[.45,.19],[.49,.16],[.48,.20],[.44,.23],[.51,.26],[.54,.29]],
  [[.52,.14],[.57,.19],[.60,.20],[.57,.21],[.63,.24],[.65,.28],[.72,.29],[.75,.27],[.79,.30]],
  [[.27,.84],[.38,.74],[.42,.87]],[[.32,.80],[.40,.83]],
  [[.50,.76],[.50,.90]],
  [[.58,.87],[.62,.74],[.73,.84]],[[.60,.83],[.68,.80]]
 ];
 let w=1,h=1,dpr=1,frame=0,last=0,phase=0,x=0,y=0,tx=0,ty=0,energy=0,target=0,logoMix=0,logoTarget=0,rainbowMix=0,rainbowTarget=0,previous=null,active=false,idleAngle=0;
 const progressTrack=document.getElementById('startupScanToolTrack');
 const scanProgress=()=>clamp(Number(progressTrack?.getAttribute('aria-valuenow')??100)/100,0,1);
 const progressStart=-Math.PI/2,fullTurn=Math.PI*2;
 const visible=()=>!document.hidden&&canvas.isConnected&&canvas.getClientRects().length>0;
 function measure(){
  const rect=canvas.getBoundingClientRect();if(!rect.width||!rect.height)return false;
  w=rect.width;h=rect.height;dpr=Math.min(window.devicePixelRatio||1,2);
  const px=Math.round(w*dpr),py=Math.round(h*dpr);
  if(canvas.width!==px||canvas.height!==py){canvas.width=px;canvas.height=py;}
  ctx.setTransform(dpr,0,0,dpr,0,0);return true;
 }
 // Each crest/letter stroke is sampled at equal arc length. Its source is a
 // sector of the idle circle, not an independently faded-in logo overlay.
 const steps=80,red=[211,17,69],spectrum=[[255,66,85],[255,179,65],[230,245,80],[61,237,153],[0,214,255],[106,111,255],[239,77,218]];
 const arcSpecs=[[-Math.PI,-Math.PI*2/3],[-Math.PI*2/3,-Math.PI/3],[-Math.PI/3,0],[Math.PI,Math.PI*.8],[Math.PI*.8,Math.PI*.6],[Math.PI*.6,Math.PI*.4],[Math.PI*.4,Math.PI*.2],[Math.PI*.2,0]];
 function sample(points,t){
  const lengths=[0];for(let i=1;i<points.length;i++)lengths.push(lengths[i-1]+Math.hypot(points[i][0]-points[i-1][0],points[i][1]-points[i-1][1]));
  const pos=t*lengths.at(-1);let i=1;while(i<lengths.length-1&&lengths[i]<pos)i++;
  const f=(pos-lengths[i-1])/(lengths[i]-lengths[i-1]||1);
  return [points[i-1][0]+(points[i][0]-points[i-1][0])*f,points[i-1][1]+(points[i][1]-points[i-1][1])*f];
 }
 const paths=emblem.map((points,j)=>Array.from({length:steps+1},(_,i)=>{
  const t=i/steps,[u,v]=sample(points,t);
  const theta=arcSpecs[j][0]+(arcSpecs[j][1]-arcSpecs[j][0])*t;
  // Keep the mountain above the status and the lettering below it.
  const py=j<3?Math.min(v,.235):Math.max(v,.765);
  const px=u-.5,dy=py-.5;
  let a=Math.atan2(dy,px);
  while(a-theta>Math.PI)a-=Math.PI*2;while(a-theta<-Math.PI)a+=Math.PI*2;
  return {theta,a,r:Math.hypot(px,dy)};
 }));
 function draw(){
  ctx.clearRect(0,0,w,h);
  const progress=scanProgress();
  if(progress<=0)return;
  const size=Math.min(w,h),cx=w/2,cy=h/2;
  const progressEnd=progressStart+fullTurn*progress;
  const e=motion?.matches?0:energy,m=motion?.matches||progress<1?0:logoMix,rainbow=motion?.matches?0:rainbowMix;
  const pointerAngle=Math.atan2(y,x),strength=clamp(Math.hypot(x,y),0,1);
  function style(j){
   const grad=ctx.createLinearGradient(0,0,w,h);
   for(let k=0;k<=6;k++){
    const p=k/6,idx=(k+j+Math.floor(phase*.55))%spectrum.length,frac=(phase*.55)%1;
    const rgb=red.map((v,i)=>Math.round(v+(spectrum[idx][i]*(1-frac)+spectrum[(idx+1)%spectrum.length][i]*frac-v)*rainbow));
    grad.addColorStop(p,'rgba('+rgb.join(',')+','+(.48+.24*e+.16*rainbow)+')');
   }
   ctx.strokeStyle=grad;ctx.lineWidth=j===0?1.65:1.15;
  }
  function point(a,r,j,t){
   const focus=Math.pow((1+Math.cos(a-pointerAngle))/2,5)*strength;
   const wave=Math.sin((a-idleAngle)*(5+j%3)-phase+j*.8)*.68+Math.sin((a-idleAngle)*9+phase*.65+j)*.32;
   const ripple=motion?.matches?0:(.014+e*(.014+.022*focus))*wave*(1-.65*m*t);
   const radius=clamp(r+ripple,.245,.485)*size;
   return [cx+Math.cos(a)*radius,cy+Math.sin(a)*radius];
  }
  // Fixed diameter: actual scan progress controls clockwise arc length from 12 o'clock.
  const segments=Math.max(1,Math.ceil(160*progress));
  for(let j=0;j<2;j++){
   style(j);ctx.beginPath();
   for(let i=0;i<=segments;i++){
    const a=progressStart+(progressEnd-progressStart)*i/segments,[px,py]=point(a,.423+j*.012,j,0);
    if(i===0)ctx.moveTo(px,py);else ctx.lineTo(px,py);
   }
   ctx.stroke();
  }
  // During scanning, reveal only the portions of the decorative strands within
  // the completed angular interval. Do not let cursor morphing obscure progress.
  if(progress<1){
   for(let j=0;j<arcSpecs.length;j++){
    const low=Math.min(...arcSpecs[j]),high=Math.max(...arcSpecs[j]);
    for(const offset of [-fullTurn,0,fullTurn]){
     const from=Math.max(progressStart,low+offset),to=Math.min(progressEnd,high+offset);
     if(to<=from)continue;
     const n=Math.max(1,Math.ceil(steps*(to-from)/(high-low)));
     style(j+2);ctx.beginPath();
     for(let i=0;i<=n;i++){
      const a=from+(to-from)*i/n,[px,py]=point(a,.441,j+2,1);
      if(i===0)ctx.moveTo(px,py);else ctx.lineTo(px,py);
     }
     ctx.stroke();
    }
   }
   return;
  }
  // At completion, the remaining eight strands physically travel from their circular arcs
  // into the mountain and AIA strokes, and travel back along the same path.
  for(let j=0;j<paths.length;j++){
   style(j+2);ctx.beginPath();
   for(let i=0;i<paths[j].length;i++){
    const p=paths[j][i],a=p.theta+(p.a-p.theta)*m,r=.441+(p.r-.441)*m;
    const [px,py]=point(a,r,j+2,1);
    if(i===0)ctx.moveTo(px,py);else ctx.lineTo(px,py);
   }
   ctx.stroke();
  }
 }
 function stop(){
  if(frame)cancelAnimationFrame(frame);
  frame=0;last=0;active=false;target=0;energy=0;logoMix=logoTarget=rainbowMix=rainbowTarget=0;previous=null;x=tx=0;y=ty=0;
 }
 function tick(now){
  frame=0;if(!visible()||motion?.matches){stop();return;}
  const idle=energy<.02&&target<.02&&logoMix<.02&&logoTarget<.02&&rainbowMix<.02&&rainbowTarget<.02;
  if(idle&&last&&now-last<33){schedule();return;}
  const dt=last?clamp((now-last)/1000,0,.08):.016;last=now;
  const k=1-Math.exp(-dt*11);
  x+=(tx-x)*k;y+=(ty-y)*k;energy+=(target-energy)*k;target*=Math.exp(-dt*3);
  logoMix+=(logoTarget-logoMix)*(1-Math.exp(-dt*(logoTarget>logoMix?9:1.1)));
  logoTarget*=Math.exp(-dt*.95);
  rainbowMix+=(rainbowTarget-rainbowMix)*(1-Math.exp(-dt*(rainbowTarget>rainbowMix?12:4)));
  rainbowTarget*=Math.exp(-dt*3.5);
  // Gentle clockwise orbit persists after the AIA silhouette dissolves.
  idleAngle=(idleAngle+dt*.44)%(Math.PI*2);
  phase+=dt*(.35+energy*8.5);
  if(energy<.002&&target<.002)energy=target=0;
  if(logoMix<.002&&logoTarget<.002)logoMix=logoTarget=0;
  if(rainbowMix<.002&&rainbowTarget<.002)rainbowMix=rainbowTarget=0;
  draw();schedule();
 }
 function schedule(){if(!frame&&visible()&&!motion?.matches)frame=requestAnimationFrame(tick);}
 function reset(){stop();if(visible()&&measure()){draw();schedule();}}
 function move(event){
  if(event.pointerType==='touch'||motion?.matches||!visible())return;
  const rect=canvas.getBoundingClientRect();
  if(!rect.width||!rect.height)return;
  const nx=clamp((event.clientX-rect.left-rect.width/2)/(rect.width/2),-1,1),ny=clamp((event.clientY-rect.top-rect.height/2)/(rect.height/2),-1,1);
  const stamp=Number.isFinite(event.timeStamp)?event.timeStamp:performance.now();
  const speed=previous?Math.hypot(event.clientX-previous.x,event.clientY-previous.y)/Math.max(8,stamp-previous.t):0;
  previous={x:event.clientX,y:event.clientY,t:stamp};
  const distance=active?Math.hypot(nx-tx,ny-ty):.12;
  tx=nx;ty=ny;active=true;
  target=Math.max(target,clamp(distance*3+speed*.24+.06,0,1));
  // CSS pixels per millisecond: slow motion stays abstract, fast motion
  // converges toward the AIA emblem. No event-count dependence.
  logoTarget=Math.max(logoTarget,clamp((speed-.22)/1.65,0,1));
  rainbowTarget=Math.max(rainbowTarget,clamp((speed-.9)/1.6,0,1));
  schedule();
 }
 function leave(){active=false;previous=null;tx=0;ty=0;target=logoTarget=rainbowTarget=0;schedule();}
 gate.addEventListener('pointermove',move,{passive:true});
 gate.addEventListener('pointerleave',leave,{passive:true});
 window.addEventListener('blur',leave);
 window.addEventListener('focus',reset);
 document.addEventListener('visibilitychange',reset);
 motion?.addEventListener?.('change',reset);
 window.addEventListener('resize',reset);
 window.addEventListener('atgv:viewchange',reset);
 if(typeof ResizeObserver==='function')new ResizeObserver(reset).observe(canvas);
 if(progressTrack&&typeof MutationObserver==='function')new MutationObserver(()=>{
  if(!visible())return;
  draw();schedule();
 }).observe(progressTrack,{attributes:true,attributeFilter:['aria-valuenow']});
 reset();
})();

(function(){
 const get=id=>document.getElementById(id),panel=get('atgvMyWorkAi'),canvas=get('atgvMyWorkAiOrb');
 if(!panel||!canvas||panel.dataset.waveInitialized)return;
 panel.dataset.waveInitialized='yes';
 const ctx=canvas.getContext('2d');
 const input=get('atgvMyWorkAiInput'),form=get('atgvMyWorkAiChatForm'),button=get('atgvMyWorkAiSend');
 const transcript=get('atgvMyWorkAiConversation'),resultsViewport=get('atgvMyWorkAiResults'),status=get('atgvMyWorkAiChatStatus');
 const suggestion=get('atgvMyWorkAiText');
 const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
 // Red intro -> CMYK (cyan, magenta, yellow, key/graphite) -> red fade-out.
 // Key is highlighted graphite so it remains visible against the black page.
 const redRGB=[211,17,69],cmykRGB=[
  [0,219,230],[230,36,187],[249,212,58],[110,125,143]
 ];
 const blendedRGBA=(target,mix,alpha)=>'rgba('+redRGB.map((v,i)=>
  Math.round(v+(target[i]-v)*mix)).join(',')+','+alpha+')';
 let project='',role='',pendingId=0,sequence=0,pending=false;
 const repoPanel=get('developerChatRepoPanel'),repoSelect=get('developerChatRepoSelect'),repoNext=get('developerChatNext'),repoOpen=get('developerChatOpen'),repoOpenSource=get('developerChatOpenSource'),repoRefresh=get('developerChatRefresh'),repoPull=get('developerChatPull'),repoPr=get('developerChatPr');
 let gitRequest=0,gitBusy=false,gitStep='branch',gitPr='',gitReady=false,folderReady=false,pullReady=false;
 const repoHome=repoPanel?.parentElement;
 let toolsMessage=null;
 const gitLabels={branch:'Create Branch',commit:'Commit Code',pr:'Create PR',publish:'Publish',done:'Published'};
 function gitControls(){
  if(!repoPanel)return;
  repoNext.disabled=gitBusy||!gitReady||gitStep==='done';
  repoOpen.disabled=gitBusy||!folderReady;
  repoOpenSource.disabled=gitBusy||!folderReady;
  repoRefresh.disabled=gitBusy;
  repoPull.disabled=gitBusy||!pullReady;
  repoPull.title=gitReady?'Pull the current branch (fast-forward only)':pullReady?'Pull or clone the verified source':'No verified repository to pull';
  repoSelect.disabled=gitBusy||pending;
  repoNext.title=gitReady?'':get('developerChatGitInfo').title||'Git checkout not verified';
  repoNext.textContent=gitBusy?'Working…':gitLabels[gitStep]||gitLabels.branch;
  repoPr.hidden=!gitPr;repoPr.disabled=gitBusy||!gitReady||!gitPr;
 }
 function hideDevTools(){
  if(!repoPanel)return;
  repoPanel.hidden=true;repoHome?.appendChild(repoPanel);toolsMessage?.remove();toolsMessage=null;
  gitRequest++;gitBusy=false;gitReady=false;folderReady=false;pullReady=false;gitPr='';gitStep='branch';
  gitControls();
 }
 function showDevTools(){
  if(!repoPanel||role!=='software-developer')return;
  if(toolsMessage){repoHome?.appendChild(repoPanel);toolsMessage.remove();}
  toolsMessage=document.createElement('div');toolsMessage.className='atgv-mywork-ai-message assistant developer-chat-tools-message';
  toolsMessage.appendChild(repoPanel);transcript.appendChild(toolsMessage);repoPanel.hidden=false;
  gitControls();requestGit();
  if(resultsViewport)resultsViewport.scrollTop=resultsViewport.scrollHeight;
  requestAnimationFrame(()=>{if(toolsMessage?.isConnected&&!repoPanel.hidden)toolsMessage.scrollIntoView({block:'nearest',inline:'nearest'});});
 }
 function requestGit(action='status'){
  if(!repoPanel||repoPanel.hidden||role!=='software-developer'||!project||gitBusy||typeof send!=='function')return;
  gitBusy=true;if(action==='status'){const info=get('developerChatGitInfo');info.textContent='Checking…';info.dataset.state='pending';info.title='Checking selected source folder';}gitControls();
  send('developerChatGit',{projectId:project,roleId:role,repositoryTarget:repoSelect.value,requestId:++gitRequest,action});
 }
 function updateRepoFolders(rows,selected){
  if(!Array.isArray(rows))return;
  for(const option of [...repoSelect.options])if(option.value.startsWith('project:'))option.remove();
  const placeholder=[...repoSelect.options].find(x=>x.value==='project');
  placeholder.textContent=rows.length?'Select project folder…':'No project folders found';
  for(const row of rows){if(!/^project:[a-f0-9]{64}$/.test(row?.target)||typeof row.label!=='string')continue;const option=document.createElement('option');option.value=row.target;option.textContent=row.label;repoSelect.append(option);}
  repoSelect.value=[...repoSelect.options].some(x=>x.value===selected)?selected:'project';
 }
 function renderGit(msg){
  if(!repoPanel||repoPanel.hidden||msg.requestId!==gitRequest||msg.repositoryTarget!==repoSelect.value)return;
  gitBusy=false;
  updateRepoFolders(msg.projectFolders,msg.selectedTarget||repoSelect.value);
  if(!msg.error&&!msg.cancelled){
   folderReady=msg.folderReady===true||!!msg.repository;gitReady=folderReady&&msg.gitReady===true;pullReady=msg.pullReady===true;gitStep=gitLabels[msg.step]?msg.step:'branch';gitPr=String(msg.pr||'');
   const percent=Math.max(0,Math.min(100,Number(msg.percent)||0));
   get('developerChatArc').setAttribute('stroke-dasharray',percent+' 100');
   get('developerChatPercent').textContent=percent+'%';
   const info=get('developerChatGitInfo');
   info.textContent=gitReady?(msg.pullMessage||'Ready'):pullReady?'Clone ready':folderReady?'Git not ready':'Folder unavailable';
   info.dataset.state=gitReady?'ready':'warning';
   info.title=gitReady?msg.repository+' · '+msg.branch+' · '+String(msg.sha||'').slice(0,8)+(msg.clean?'':' · Uncommitted changes')+(gitPr?' · PR #'+gitPr.split('/').pop():''):String(msg.repositoryUrl?msg.repositoryUrl+' · ':'')+String(msg.gitNotice||'No verified Git checkout');
  }else if(msg.error){
   const info=get('developerChatGitInfo');
   folderReady=msg.folderReady===true;gitReady=false;pullReady=msg.pullReady===true;gitPr='';
   info.textContent=pullReady?'Pull failed':folderReady?'Git not ready':'Folder unavailable';info.dataset.state='warning';info.title=String(msg.error);
  }
  gitControls();
 }
 if(repoPanel){
  repoSelect.addEventListener('change',()=>{gitReady=false;folderReady=false;pullReady=false;gitPr='';gitStep='branch';get('developerChatGitInfo').textContent='Checking…';get('developerChatArc').setAttribute('stroke-dasharray','0 100');get('developerChatPercent').textContent='0%';requestGit();});
  repoNext.addEventListener('click',()=>requestGit(gitStep));repoOpen.addEventListener('click',()=>requestGit('open'));repoOpenSource.addEventListener('click',()=>requestGit('open-source'));repoRefresh.addEventListener('click',()=>requestGit());repoPull.addEventListener('click',()=>requestGit('pull'));
  repoPr.addEventListener('click',()=>{if(/^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull\/[1-9][0-9]*$/.test(gitPr))requestGit('open-pr');});
  window.addEventListener('atgv:viewchange',()=>{if(role==='software-developer'&&!repoPanel.hidden&&!document.getElementById('myWorkView')?.classList.contains('hidden'))requestGit();});
 }

 let brActivity=false,brVisible=false,globalAiActive=false;
 let greetingNode=null,briefingNode=null,lastBriefRequest=0,submittedText='',handoffDraft='';
 const dayLocal=(date=new Date())=>[date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
 let sessionDay=dayLocal(),dayTimer=null;
 let w=300,h=150,last=0,phase=0,hue=354,energy=0,opacity=0,height=0,speed=0,colorMix=0;
 let lastActivity=performance.now(),ripples=[],writer=null,queue=[],thinkingBefore=false;
 const prefersReduced=window.matchMedia?.('(prefers-reduced-motion: reduce)');
 let reduceMotion=!!prefersReduced?.matches;
 prefersReduced?.addEventListener?.('change',event=>{reduceMotion=event.matches;});
 function resize(){
  const bounds=canvas.getBoundingClientRect(),d=Math.min(window.devicePixelRatio||1,2);
  w=Math.max(2,bounds.width);h=Math.max(2,bounds.height);
  canvas.width=Math.round(w*d);canvas.height=Math.round(h*d);ctx?.setTransform(d,0,0,d,0,0);
 }
 const resizeObserver=typeof ResizeObserver==='function'?new ResizeObserver(resize):null;
 resizeObserver?.observe(canvas);window.addEventListener('resize',resize);
 // The header canvas is hidden on other pages; measure it again on entering My Work.
 window.addEventListener('atgv:viewchange',resize);resize();
 function pulse(power=1){
  lastActivity=performance.now();
  energy=clamp(energy+power*.35,0,1.8);
  // Restart in the actual header red (#D31145) before blending into CMYK.
  hue=351+Math.random()*8;
  ripples.push({x:w*(.2+Math.random()*.6),age:0,power:clamp(power,.2,2)});
  if(ripples.length>12)ripples.shift();
 }
 function activity(){pulse(1);}
 function startWriter(node,text){
  writer={node,text:String(text||''),index:0,progress:0};
  node.textContent='';activity();
 }
 function typewriter(node,text){queue.push([node,text]);if(!writer)startWriter(...queue.shift());}
 function addMessage(kind,text,animate=false){
  const node=document.createElement('div');
  node.className='atgv-mywork-ai-message '+kind;
  const body=document.createElement('span');
  body.className='atgv-mywork-ai-message-text';
  node.appendChild(body);
  transcript.appendChild(node);
  if(animate)typewriter(body,text);else body.textContent=String(text||'');
  transcript.scrollTop=transcript.scrollHeight;
  if(resultsViewport)resultsViewport.scrollTop=resultsViewport.scrollHeight;
  return node;
 }
 function setBusy(isBusy){
  pending=!!isBusy;button.disabled=pending||!input.value.trim();
  status.textContent=pending?'AI is preparing a response…':'';
  gitControls();
 }
 function expireConversationAtMidnight(){
  const next=dayLocal();
  if(next===sessionDay)return false;
  sessionDay=next;
  pendingId=++sequence;pending=false;submittedText='';
  writer=null;queue.length=0;thinkingBefore=false;
  // Clear all displayed role AI messages; no previous-day dialogue remains.
  hideDevTools();transcript.replaceChildren();
  greetingNode=null;briefingNode=null;lastBriefRequest=0;
  input.value='';status.textContent='';button.disabled=true;
  activity();
  return true;
 }
 function scheduleLocalMidnight(){
  clearTimeout(dayTimer);
  const now=new Date(),next=new Date(now.getFullYear(),now.getMonth(),now.getDate()+1);
  dayTimer=setTimeout(()=>{
   const changed=expireConversationAtMidnight();
   if(changed&&project&&role){
    greetingNode=addMessage('assistant','Hello! I am reviewing your current role work for today.');
    window.ATGVMyWorkAI?.refresh?.();
   }
   scheduleLocalMidnight();
  },Math.max(100,next.getTime()-now.getTime()+100));
 }
 scheduleLocalMidnight();
 function scope(snapshot){
  if(!snapshot)return;
  expireConversationAtMidnight();
  const nextProject=String(snapshot.projectId||''),nextRole=String(snapshot.roleId||'');
  if(project!==nextProject||role!==nextRole){
   project=nextProject;role=nextRole;pendingId=++sequence;pending=false;submittedText='';thinkingBefore=false;
   if(repoPanel){hideDevTools();updateRepoFolders([],'project');repoSelect.value='project';gitControls();}
   // Keep the role context accessible without displaying an extra chat heading.
   input.placeholder=({
    'business-analyst':'type ba-tools',
    'solution-architect':'type sa-tools',
    'project-manager':'type pm-tools',
    'software-developer':'type dev-tools'
   })[nextRole]||'Ask about your current role or task…';
   input.setAttribute('aria-label','Message ATGV AI · '+String(snapshot.roleName||nextRole).slice(0,100));
   writer=null;queue.length=0;transcript.replaceChildren();input.value='';
   greetingNode=null;briefingNode=null;lastBriefRequest=0;
   greetingNode=addMessage('assistant','Hello! I am reviewing your '+String(snapshot.roleName||'project')+' work for today.');
   if(handoffDraft){input.value=handoffDraft.slice(0,4000);handoffDraft='';}
   status.textContent='';button.disabled=!input.value.trim();pulse(1.3);
  }
 }
 if(window.ATGVMyWorkAI&&typeof window.ATGVMyWorkAI.update==='function'){
  const original=window.ATGVMyWorkAI.update;
  window.ATGVMyWorkAI.update=function(snapshot){scope(snapshot);return original(snapshot);};
 }
 window.ATGVMyWorkChat={showSuggestion(text){if(suggestion)this.resetSuggestion('',true,text);},
  resetSuggestion(text,animate=false,animatedText=''){
   if(!suggestion)return;
   if(writer?.node===suggestion)writer=null;
   queue=queue.filter(([node])=>node!==suggestion);
   suggestion.textContent=String(text||'');
   if(animate)queue.push([suggestion,animatedText]);
   if(!writer&&queue.length)startWriter(...queue.shift());
  },
  saveHandoffDraft(text){handoffDraft=String(text||'').slice(0,4000);},
  setBusinessRequirementsActivity(active){
   const running=active===true;
   if(brActivity===running)return;
   brActivity=running;
   ripples=[];
   if(brActivity)requestAnimationFrame(resize);
  },
  setBusinessRequirementsVisible(active){
   const next=active===true;
   if(brVisible===next)return;
   brVisible=next;
   // The canvas is often width 0 while My Work is hidden; remeasure after
   // the Business Requirements header becomes visible, even for idle red waves.
   if(brVisible)requestAnimationFrame(resize);
  }};
 input.addEventListener('input',()=>{
  pulse(.22+Math.min(1,input.value.length/380));
  button.disabled=pending||!input.value.trim();
 });
 form.addEventListener('submit',event=>{
  event.preventDefault();
  if(expireConversationAtMidnight()){
   window.ATGVMyWorkAI?.refresh?.();
   return;
  }
  const userText=input.value.trim();
  if(!userText||!project||!role||pending)return;
  // Local developer command: render the actual tools inside the conversation.
  // Do not send a roleAiChat message or invoke any Git mutation.
  if(/^dev-tools?\s+exit$/i.test(userText)&&role==='software-developer'){
   addMessage('user',userText);input.value='';hideDevTools();repoSelect.value='project';setBusy(false);return;
  }
  if(/^dev-tools?$/i.test(userText)&&role==='software-developer'){
   addMessage('user',userText);input.value='';setBusy(false);showDevTools();return;
  }
  submittedText=userText;
  addMessage('user',userText);input.value='';setBusy(true);activity();
  pendingId=++sequence;
  // Only the user-entered message crosses the webview boundary.
  if(typeof send==='function')send('roleAiChat',{projectId:project,roleId:role,requestId:pendingId,message:userText,...(role==='software-developer'&&repoSelect&&!repoPanel.hidden?{repositoryTarget:repoSelect.value}:{})});
  else{setBusy(false);addMessage('assistant','AI connection unavailable.',true);}
 });
 input.addEventListener('keydown',event=>{
  if(event.key==='Enter'&&!event.shiftKey&&!event.isComposing){event.preventDefault();form.requestSubmit?.();}
 });
 function section(parent,heading,body){
  const wrapper=document.createElement('section');
  const title=document.createElement('strong');
  title.className='atgv-mywork-ai-brief-heading';title.textContent=heading;
  const description=document.createElement('p');
  description.className='atgv-mywork-ai-brief-copy';
  description.textContent=String(body||'');
  wrapper.append(title,description);parent.append(wrapper);
  return wrapper;
 }
 function renderBrief(b){
  if(!b||typeof b!=='object')return;
  if(!greetingNode)greetingNode=addMessage('assistant','');
  greetingNode.textContent=String(b.greeting||'Hello. Here are your priorities for today.').slice(0,380);
  if(!briefingNode)briefingNode=addMessage('assistant','');
  briefingNode.classList.add('atgv-mywork-ai-brief');
  briefingNode.replaceChildren();
  const health=b.health||{};
  section(briefingNode,'Project health · '+String(health.label||'Not yet verified').slice(0,90),
   String(health.detail||'Project delivery evidence is unavailable.').slice(0,540));
  const teamTitle='Other project members · last recorded Jira/Confluence roles';
  const team=Array.isArray(b.team)?b.team.slice(0,6):[];
  if(team.length){
   const block=section(briefingNode,teamTitle,'Recorded membership, not live online presence.');
   const people=document.createElement('div');people.className='atgv-mywork-ai-team-list';
   for(const user of team){
    const person=document.createElement('div');person.className='atgv-mywork-ai-team-member';
    const name=document.createElement('strong');name.textContent=String(user.name||'Project member').slice(0,90);
    const detail=document.createElement('span');detail.textContent=
     (Array.isArray(user.roles)?user.roles.slice(0,3).join(', '):'Role not verified')+
     ' · '+Math.max(0,Number(user.assignedJira)||0)+' Jira task(s) last recorded';
    person.append(name,detail);people.append(person);
   }
   block.append(people);
  }else section(briefingNode,teamTitle,String(b.teamSummary||'Shared roster not verified').slice(0,220));
  if(role==='software-developer'&&b.developerLogs){const logs=b.developerLogs;section(briefingNode,'Today · Unified diagnostic log',logs.available?(logs.priorities?.length?logs.priorities.slice(0,3).map(x=>'Review '+x.label+' ('+x.count+' matching error lines)').join(' · '):'No matching diagnostic signatures recorded.'):'Confluence diagnostic log unavailable.');}
  activity();
 }
 // Host activity is independent of the selected role and the currently open page.
 // The shared canvas remains in the app/notification header, never in a task pane.
 window.addEventListener('message',event=>{
  const msg=event.data||{};
  if(msg.type!=='atgvAiActivity')return;
  const next=msg.active===true;
  if(globalAiActive===next)return;
  globalAiActive=next;
  document.body.classList.toggle('atgv-global-ai-active',next);
  window.ATGVSyncMyWorkHeaderWaveHost?.();
  if(next){pulse(.45);requestAnimationFrame(resize);}
 });
 window.addEventListener('message',event=>{
  if(expireConversationAtMidnight())return;
  const msg=event.data||{};
  if(msg.projectId!==project||msg.roleId!==role)return;
  if(msg.type==='developerChatGitState'){renderGit(msg);return;}
  if(msg.type==='roleAiDailyBrief'){
   if(!Number.isSafeInteger(msg.requestId)||msg.requestId<lastBriefRequest||!window.ATGVMyWorkAI?.isCurrentReview(msg))return;
   if(String(msg.brief?.today||'')!==dayLocal())return; // Ignore yesterday's delayed response.
   lastBriefRequest=msg.requestId;
   renderBrief(msg.brief);
   return;
  }
  if(msg.type!=='roleAiChatReply'||msg.requestId!==pendingId)return;
  setBusy(false);
  const reply=addMessage('assistant',msg.text||'No response received.',true);
  const target=String(msg.suggestedRoleId||'');
  const handoffRequest=submittedText;
  if(/^[a-z][a-z0-9-]{1,78}$/.test(target)&&msg.suggestedRoleName){
    const enabled=msg.suggestedRoleEnabled===true;
    const action=document.createElement('button');
    action.type='button';action.className='atgv-mywork-ai-switch-role';
    action.textContent=(enabled?'Switch to ':'Open Role Settings for ')+String(msg.suggestedRoleName).slice(0,80);
    action.setAttribute('aria-label',(enabled?'Switch My Work chat role to ':'Enable My Work role ')+String(msg.suggestedRoleName).slice(0,80));
    action.addEventListener('click',()=>{
      // Only an explicit user click may trigger role navigation. The target
      // is checked against enabled project roles by the main UI controller.
      window.dispatchEvent(new CustomEvent('atgv:mywork-switch-role',{
        detail:{projectId:project,fromRoleId:role,targetRoleId:target,requestText:handoffRequest.slice(0,4000),enabled}
      }));
    });
    reply.append(action);
  }
  activity();
 });
 function frame(now){
  if(!panel.isConnected){resizeObserver?.disconnect();return;}
  const dt=last?clamp((now-last)/1000,0,.06):0;last=now;
  const thinking=panel.dataset.state==='thinking';
  if(thinking&&!thinkingBefore)activity();
  thinkingBefore=thinking;
  if(writer){
   writer.progress+=dt*270;const next=Math.min(writer.text.length,Math.floor(writer.progress));
   if(next>writer.index){
    writer.index=next;writer.node.textContent=writer.text.slice(0,next);
    lastActivity=now;energy=clamp(energy+.018,0,1.8);transcript.scrollTop=transcript.scrollHeight;
    if(resultsViewport)resultsViewport.scrollTop=resultsViewport.scrollHeight;
   }
   if(next===writer.text.length){
    writer=null;if(queue.length)startWriter(...queue.shift());
   }
  }
  const idle=(now-lastActivity)/1000;
  // Project opening is a visual loading state, not a provider/AI request.
  const projectOpening=document.body.classList.contains('project-opening-mode');
  const engaged=pending||thinking||!!writer||queue.length>0||idle<.8||globalAiActive||projectOpening;
  let targetHeight=0,targetOpacity=0,targetSpeed=0,stage='SLEEPING';
  if(reduceMotion){
   targetOpacity=engaged?1:0;stage=engaged?'ACTIVE':'SLEEPING';
  }else if(engaged){
   targetHeight=clamp(.48+energy*.25,.42,.98);
   targetOpacity=1;targetSpeed=1.3+energy*.5;stage=pending||thinking?'THINKING':'ACTIVE';
  }else if(idle<3){
   const p=clamp((idle-.8)/2.2,0,1);
   targetHeight=.48*(1-p)*(1-p);targetOpacity=1;
   targetSpeed=.12+1.25*(1-p)*(1-p);stage='SLOWING';
  }else if(idle<3.9){
   targetOpacity=1;stage='LINE ONLY';
  }else if(idle<5.2){
   targetOpacity=clamp(1-(idle-3.9)/1.3,0,1);stage='FADING';
  }else{
   // Quiet idle heartbeat: keep a faint red waveform fading in/out.
   targetOpacity=.34;targetHeight=.1;targetSpeed=.22;stage='SLEEPING';
  }
  if(globalAiActive){
   // A calm, low-amplitude red-to-CMYK waveform while any AI model is active.
   targetHeight=reduceMotion?0:Math.min(.17,10/Math.max(h,1));
   targetOpacity=.88;targetSpeed=reduceMotion?0:.92;stage='THINKING';
  }
  if(brActivity){
   targetHeight=reduceMotion?0:Math.min(.15,8/Math.max(h,1));
   targetOpacity=.85;targetSpeed=reduceMotion?0:.85;stage='THINKING';
  }else if(brVisible){
   // Keep a quiet red heartbeat on the BA page, including draft/ready states.
   // Only real AI activity switches to the CMYK processing animation.
   targetHeight=reduceMotion?0:Math.min(.13,7/Math.max(h,1));
   targetOpacity=.62;targetSpeed=reduceMotion?0:.32;stage='READY';
  }
  if(projectOpening){
   // Keep project loading activity within the same top-bar waveform.
   targetHeight=reduceMotion?0:Math.min(.17,10/Math.max(h,1));
   targetOpacity=1;targetSpeed=reduceMotion?0:.92;stage='ACTIVE';
  }
  const smooth=(a,b,k)=>a+(b-a)*(1-Math.exp(-k*dt));
  height=smooth(height,targetHeight,engaged?6:3);
  opacity=smooth(opacity,targetOpacity,engaged?9:4);
  speed=smooth(speed,targetSpeed,engaged?5:2);
  // Keep CMYK during active thinking and slow-down; shift back toward red as opacity fades.
  colorMix=smooth(colorMix,brActivity||engaged||idle<3.9?1:0,engaged?1.25:2.8);
  phase+=dt*speed;energy=Math.max(0,energy-dt*.66);
  if(ctx){
   ctx.clearRect(0,0,w,h);
   if(opacity>.005){
    const mid=h*.48;
    const redBreath=reduceMotion?1:.35+.65*(.5+.5*Math.sin(now*.0024));
    const baseline=ctx.createLinearGradient(0,0,w,0);
    baseline.addColorStop(0,blendedRGBA(cmykRGB[0],colorMix,0));
    baseline.addColorStop(.5,blendedRGBA(cmykRGB[0],colorMix,.8));
    baseline.addColorStop(1,blendedRGBA(cmykRGB[0],colorMix,0));
    ctx.strokeStyle=baseline;ctx.lineWidth=.85;ctx.globalAlpha=opacity*redBreath;
    ctx.beginPath();ctx.moveTo(0,mid);ctx.lineTo(w,mid);ctx.stroke();
    if(height>.004&&!reduceMotion){
     for(let j=0;j<7;j++){
      const strand=cmykRGB[j%cmykRGB.length];
      const redGradient=ctx.createLinearGradient(0,0,w,0);
      redGradient.addColorStop(0,blendedRGBA(strand,colorMix,0));
      redGradient.addColorStop(.15,blendedRGBA(strand,colorMix,.8));
      redGradient.addColorStop(.52,blendedRGBA(strand,colorMix,.95));
      redGradient.addColorStop(.85,blendedRGBA(strand,colorMix,.8));
      redGradient.addColorStop(1,blendedRGBA(strand,colorMix,0));
      ctx.strokeStyle=redGradient;ctx.lineWidth=j===0?2:1.25;
      for(const side of [-1,1]){
       ctx.beginPath();
       for(let x=0;x<=w+2;x+=3){
        const p=clamp(x/w,0,1),envelope=Math.pow(Math.max(0,Math.sin(Math.PI*p)),3);
        const wave=Math.sin(p*(18+j*1.2)-phase*(1.1+j*.13)+j*1.5)*.55+
         Math.sin(p*(36+j)+phase*.8+j)*.28+Math.sin(p*9-phase*.4+j*2)*.23;
        let rippleScale=1;
        for(const ripple of ripples){
         const dist=Math.abs(x-ripple.x)-ripple.age*110;
         rippleScale+=Math.sin(dist*.085)*Math.exp(-(dist*dist)/(57*57))*ripple.power*.17*Math.max(0,1-ripple.age/2);
        }
        const y=mid+side*wave*envelope*h*.44*height*(.55+j*.07)*rippleScale;
        if(x===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);
       }
       ctx.globalAlpha=opacity*redBreath*(.55+j*.05);ctx.stroke();
      }
     }
    }
    ctx.globalAlpha=1;
   }
  }
  for(const ripple of ripples)ripple.age+=dt;
  ripples=ripples.filter(ripple=>ripple.age<2);
  requestAnimationFrame(frame);
 }
 setBusy(false);requestAnimationFrame(frame);
})();
