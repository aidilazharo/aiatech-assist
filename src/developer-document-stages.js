'use strict';
// Each document BR advances only after its preceding stage has verified.
async function advance({next,preview,full,update=async()=>{},check=()=>{}}){
 for(const stage of ['pre','initial']){
  check();if(await next()!==stage)continue;
  await update(stage);const result=await preview(stage);check();
  if(result?.status!=='complete')return result||{status:'failed',error:stage+' did not finish.'};
  if(await next()===stage)return {status:'failed',error:stage+' checkpoint was not verified.'};
 }
 check();if(await next()!=='full')return {status:'failed',error:'Development prerequisites were not verified.'};
 await update('full');return full();
}
function completed(scope,rows,done){
 const byKey=new Map(rows.map(r=>[r.key,r]));
 return scope.entries.length>0&&scope.entries.every(e=>byKey.has(e.key)&&done(byKey.get(e.key)));
}
module.exports={advance,completed};
