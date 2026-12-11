'use strict';
const runtime=require('./lib/runtime/extension-runtime');
const devWorkspace=require('./dev-workspace');
const vscode=require('vscode');
module.exports={
  ...runtime,
  activate(ctx){
    devWorkspace.register(vscode,ctx,runtime.devWorkspaceProject);
    return runtime.activate(ctx);
  }
};
