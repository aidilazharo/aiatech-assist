'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {visibleRoleBrRoots}=require('../media/ba-jira-epics');
const epic=(key,brId,extra={})=>({key,type:'Epic',brId,summary:brId,...extra});
test('BR picker requires actual role work, including blocked, completed and other-owned tasks',()=>{
 const rows=[epic('TC-1','BR-001'),epic('TC-2','BR-002'),epic('TC-3','BR-003',{brHidden:true}),epic('TC-4','BR-004'),epic('TC-5','BR-005'),epic('TC-6','BR-005'),
 {key:'TC-11',type:'Story',parentKey:'TC-1'},
 {key:'TC-12',type:'UI/UX Design',parentKey:'TC-11',status:'Done',assigneeId:'other'},
 {key:'TC-13',type:'Task',parentKey:'TC-2',labels:['atgv-role-software-developer'],completionBlocked:true},
 {key:'TC-14',type:'UI/UX Design',parentKey:'TC-3'},
 {key:'TC-15',type:'UI/UX Design',parentKey:'TC-4',labels:['atgv-role-software-developer']},
 {key:'TC-16',type:'UI/UX Design',parentKey:'TC-5'},
 {key:'TC-17',type:'Task',parentKey:'TC-4',taskRole:'ux-designer'},
 {key:'TC-18',type:'Task',parentKey:'TC-2',taskRole:'security-engineer',roleMappingVerified:true}];
 assert.deepEqual(visibleRoleBrRoots(rows,'ux-designer').map(r=>[r.key,r.duplicate]),[['TC-1',false],['TC-5',true]]);
 assert.deepEqual(visibleRoleBrRoots(rows,'software-developer').map(r=>r.key),['TC-2']);
 assert.deepEqual(visibleRoleBrRoots(rows,'security-engineer').map(r=>r.key),['TC-2']);
 assert.deepEqual(visibleRoleBrRoots(rows,'uat-tester'),[]);
});
test('hidden tasks, missing scoped tasks, root-only labels and conflicting roots do not qualify',()=>{
 const a=epic('TC-1','BR-001',{roleScopes:{'ux-designer':{count:2,keys:['TC-10','TC-11']}}}),b=epic('TC-2','BR-002',{labels:['atgv-role-ux-designer']});
 const hidden={key:'TC-10',type:'UI/UX Design',parentKey:'TC-1',brHidden:true};
 const conflict={key:'TC-11',type:'UI/UX Design',parentKey:'TC-2'};
 assert.deepEqual(visibleRoleBrRoots([a,b,hidden,conflict],'ux-designer'),[]);
 assert.deepEqual(visibleRoleBrRoots([a,b,{...hidden,brHidden:false,parentKey:''}],'ux-designer').map(r=>r.key),['TC-1']);
 assert.deepEqual(visibleRoleBrRoots([a,{...b,brHidden:true},conflict],'ux-designer'),[]);
});
test('generic, UX and details selectors retain role filtering; Developer lists published BRs',()=>{
 const ui=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
 assert.ok(ui.includes('visibleRoleBrRoots(rows,selectedRole)'));
 assert.ok(ui.includes("visibleRoleBrRoots(rows,'ux-designer')"));
 assert.ok(ui.includes('developerVisibleBrRoots(roleJiraItems)'));
 assert.ok(ui.includes('visibleRoleBrRoots(rows,role)'));
 assert.ok(ui.includes('visibleRoleBrRoots(roleJiraItems,selectedRole)'));
 assert.ok(!ui.includes('eligible.push(registerById.get(developerBrSelected))'));
});

test('Developer lists published BR roots irrespective of design or Developer task readiness',()=>{
 const ui=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
 const start=ui.indexOf('function developerVisibleBrRoots('),end=ui.indexOf('function renderDeveloperBrChoices(',start);
 const {roots,label}=new Function(ui.slice(start,end)+'return {roots:developerVisibleBrRoots,label:developerBrDesignLabel}')();
 const row=(n,extra={})=>({key:'TC-'+n,publishedRootKey:'TC-'+n,brId:'BR-'+String(n).padStart(3,'0'),publishedApproval:true,brRoot:true,...extra});
 const rows=[row(1),row(2,{brRoot:false}),row(3,{brHidden:true}),row(4,{publishedApproval:false}),row(5,{status:'Cancelled'}),row(6),row(7,{brId:'BR-006'}),row(8,{publishedRootKey:'TC-1',brRoot:false})];
 assert.deepEqual(roots(rows).map(r=>r.brId),['BR-001','BR-002']);
 const br={approvedRevision:1};
 assert.equal(label(br,{revision:1,approved:true}),'UI/UX Ready');
 assert.equal(label(br,{revision:1,approved:false}),'UI/UX Pending');
 assert.equal(label(br,{revision:2,approved:true}),'UI/UX Not verified');
 assert.equal(label(br,undefined),'UI/UX Not verified');
 assert.equal(label(br,{revision:1,error:'offline'}),'UI/UX Not verified');
 const picker=ui.slice(end,ui.indexOf("$('developerBrSelect').addEventListener",end));
 assert.match(picker,/const eligible=candidates;/);
 assert.doesNotMatch(picker,/candidates\.filter|Verifying UI\/UX approvals/);
});
