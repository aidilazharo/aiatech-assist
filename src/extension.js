'use strict';
const runtime=require('./lib/runtime/extension-runtime');
const devWorkspace=require('./dev-workspace');
module.exports={
  ...runtime,
  activate(ctx){
    devWorkspace.register(require('vscode'),ctx);
    return runtime.activate(ctx);
  }
};
