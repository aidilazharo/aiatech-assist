'use strict';
const Module=require('node:module');

function renderDashboardHtml(){
 const vscode={Uri:{joinPath:(base,...parts)=>[base,...parts].join('/')}};
 const load=Module._load;
 let createDashboardHtml;
 try{
  Module._load=function(request,parent,isMain){
   return request==='vscode'?vscode:load.call(this,request,parent,isMain);
  };
  ({createDashboardHtml}=require('../../src/lib/webview/dashboard-html'));
 }finally{Module._load=load;}
 const render=createDashboardHtml(()=>({extensionUri:'/atgv-extension'}),()=>null);
 return render({asWebviewUri:uri=>uri,cspSource:'vscode-resource:'});
}

module.exports={renderDashboardHtml};
