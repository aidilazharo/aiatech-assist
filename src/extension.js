'use strict';
const runtime=require('./lib/runtime/extension-runtime');
const operation=require('./operation-workspace');
const vscode=require('vscode');
module.exports={...runtime,activate(ctx){operation.register(vscode,ctx,runtime.operationProject);return runtime.activate(ctx);}};
