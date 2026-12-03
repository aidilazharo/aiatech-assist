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
test('generic, UX, developer and details selectors use role-filtered roots without taskless developer fallback',()=>{
 const ui=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
 assert.ok(ui.includes('visibleRoleBrRoots(rows,selectedRole)'));
 assert.ok(ui.includes("visibleRoleBrRoots(rows,'ux-designer')"));
 assert.ok(ui.includes("visibleRoleBrRoots(roleJiraItems,'software-developer')"));
 assert.ok(ui.includes('visibleRoleBrRoots(rows,role)'));
 assert.ok(ui.includes('visibleRoleBrRoots(roleJiraItems,selectedRole)'));
 assert.ok(!ui.includes('eligible.push(registerById.get(developerBrSelected))'));
});
