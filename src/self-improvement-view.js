'use strict';
// Dashboard issue-reporting modal; the Ubuntu repair worker owns source repairs.
const crypto=require('node:crypto');
const {redact,normalizeReport}=require('./self-improvement');
const reporter=require('./github-user-issue-reporter');
const sessions=new WeakMap();

// Render one compact and accessible issue form.
function html(){
    return '<dialog id="issueReportModal" class="atgv-token-help-modal atgv-issue-report-modal" aria-labelledby="issueReportTitle" aria-describedby="issueReportPrivacy">'+
        '<h2 id="issueReportTitle">Report an Issue</h2><p id="issueReportContext" class="muted"></p>'+
        '<form id="issueReportForm"><label for="issueReportCategory">Issue type</label>'+
        '<select id="issueReportCategory"><option value="error">Error or failure</option><option value="ui">UI or layout</option><option value="process">Process or workflow</option><option value="performance">Performance</option><option value="improvement">Improvement</option></select>'+
        '<label for="issueReportDescription">What happened?</label><textarea id="issueReportDescription" required maxlength="3000" rows="4" placeholder="Describe the issue"></textarea>'+
        '<p id="issueReportPrivacy" class="muted">Only standardized diagnostic metadata is sent to GitHub. Your description stays local. Public reports may show your GitHub username.</p>'+
        '<p id="issueReportStatus" role="status" aria-live="polite"></p><div class="stack actions">'+
        '<button id="issueReportCancel" type="button" class="secondary">Cancel</button><button id="submitGithub" type="submit">Submit Report</button></div></form></dialog>';
}

// Bind the report to its originating dashboard, preserving pending retries.
async function open(panel,{store,getToken,screen='',notification=null}={}){
    if(!panel) throw Error('Open ATGV Start first.');
    const current=sessions.get(panel);
    if(current?.busy)return;
    const observed=notification&&typeof notification.message==='string'?redact(notification.message,3000):'';
    const context=redact(screen,100);
    const same=current&&current.screen===context&&current.initial===observed;
    const session=same?current:{id:crypto.randomUUID(),store,getToken,screen:context,initial:observed,observed,category:notification&&notification.error!==true?'process':'error',busy:false,draftId:'',uncertain:false};
    sessions.set(panel,session);
    await panel.webview.postMessage({type:'openIssueReportModal',id:session.id,screen:session.screen,observed:session.observed,category:session.category,uncertain:session.uncertain});
}

// Persist the draft before network activity and verify the receipt before showing success.
async function submit(panel,message){
    const session=panel&&sessions.get(panel);
    if(!session||session.id!==message.id||session.busy)return;
    const send=(text,extra={})=>panel.webview.postMessage({type:'issueReportResult',id:session.id,message:text,...extra});
    if(session.uncertain){await send('Previous submission unconfirmed. Contact support before retrying.',{error:true,uncertain:true});return;}
    session.busy=true;
    let receipt;
    try{
        const observed=redact(message.observed,3000);
        if(!observed)throw Error('Describe what happened.');
        session.observed=observed;
        const input={category:message.category,target:'extension',title:'User-reported issue',screen:session.screen,observed};
        session.category=normalizeReport(input).category;
        const issue=session.draftId?await session.store.update(session.draftId,normalizeReport(input)):await session.store.add(input);
        session.draftId=issue.id;
        await session.store.update(issue.id,{githubSubmission:{status:'sending'}});
        try{receipt=await reporter.submit(issue,{getToken:session.getToken});}
        catch(error){
            session.uncertain=error.uncertain===true;
            await session.store.update(issue.id,{githubSubmission:{status:session.uncertain?'uncertain':'pending'}});
            throw error;
        }
        await session.store.update(issue.id,{githubSubmission:{status:'submitted',...receipt}});
        sessions.delete(panel);
        await send('Report submitted successfully. Reference: #'+receipt.number+'.',{success:true});
    }catch(error){
        if(receipt){sessions.delete(panel);await send('Report submitted: #'+receipt.number+'. Local receipt could not be saved; do not resubmit.',{success:true});}
        else await send(String(error?.message||'Report submission failed.')+' Your report remains local if saved.',{error:true,uncertain:session.uncertain});
    }finally{session.busy=false;}
}

module.exports={html,open,submit};
