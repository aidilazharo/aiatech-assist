'use strict';
// Prepare a public-safe GitHub issue and choose an accessible ATGV issue repository.
const crypto = require('node:crypto');
const REPOSITORIES = Object.freeze([
    'aidilazharo/aiatech-assist',
    'aiamalaysia/my-fow-technology-app-techassists-dev-sdlc'
]);
const CATEGORIES = new Set(['error', 'ui', 'process', 'performance', 'improvement', 'development']);
const {SCREENS,context:screenContext}=require('./issue-report-context');
const PLATFORMS = new Set(['win32', 'darwin', 'linux']);

// Classify diagnostics without exporting user-authored text.
function errorCode(issue) {
    const text = String(issue.observed || '').slice(0, 3000);
    if (/invalid JSON|missing files array|source manifest.*reject/i.test(text)) return 'INVALID_AI_MANIFEST';
    if (/ECONNREFUSED|ENOTFOUND|ETIMEDOUT|network.*unavailable/i.test(text)) return 'CONNECTION_FAILURE';
    if (/EADDRINUSE|port.*(?:occupied|in use)/i.test(text)) return 'PORT_IN_USE';
    if (/node:sqlite|Node\.js 22\.13/i.test(text)) return 'SQLITE_RUNTIME';
    if (/HTTP 401|HTTP 403|permission denied|unauthorized/i.test(text)) return 'ACCESS_FAILURE';
    return 'USER_REPORTED';
}

// Serialize only allowlisted fields; do not export descriptions, paths or raw logs.
function metadata(issue) {
    const category = CATEGORIES.has(issue.category) ? issue.category : 'error';
    const screen = SCREENS.has(issue.screen) ? issue.screen : 'other';
    const target = issue.target === 'library' ? 'library' : 'extension';
    const version = /^\d{1,2}\.\d{1,2}\.\d{1,2}$/.test(issue.extensionVersion || '') ? issue.extensionVersion : 'unknown';
    const platform = PLATFORMS.has(issue.platform) ? issue.platform : 'other';
    const code = errorCode(issue);
    const count = Number.isSafeInteger(issue.count) ? Math.min(100000, Math.max(1, issue.count)) : 1;
    const key = code === 'USER_REPORTED' ? crypto.randomUUID() : [target, category, screen, code].join('|');
    const fingerprint = crypto.createHash('sha256').update(key).digest('hex');
    return { schema: 1, source: 'atgv-user-reported', target, category, screen, version, platform, errorCode: code, count, fingerprint };
}

// Probe fixed GitHub API endpoints without forwarding credentials through redirects.
async function accessible(repository, token, request) {
    try {
        const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'ATGV-AIATECH-Assist' };
        if (token) headers.Authorization = 'Bearer ' + token;
        const response = await request('https://api.github.com/repos/' + repository, {
            method: 'GET', headers, redirect: 'error', signal: AbortSignal.timeout(5000)
        });
        if (!response.ok) return false;
        const data = await response.json();
        return data.full_name?.toLowerCase() === repository.toLowerCase() &&
            data.has_issues === true && data.archived !== true && data.disabled !== true;
    } catch {
        return false;
    }
}

// Prefer development; fall back to the mirror after checking available read credentials.
async function selectRepository({ request = globalThis.fetch, getToken = async () => '' } = {}) {
    if (typeof request !== 'function') throw Error('GitHub access check is unavailable.');
    let token;
    let credentialChecked = false;
    for (const repository of REPOSITORIES) {
        if (await accessible(repository, '', request)) return repository;
        if (!credentialChecked) {
            credentialChecked = true;
            try { token = await getToken(); } catch { token = ''; }
        }
        if (token && await accessible(repository, token, request)) return repository;
    }
    throw Error('Neither ATGV issue repository is accessible with Issues enabled. Check network, GitHub sign-in or organization access. Your local report is retained.');
}

// Build metadata-only issue payloads for the server repair queue.
function payload(issue) {
    const safe = metadata(issue);
    const title = '[ATGV user-reported] ' + safe.errorCode + ' · ' + safe.category;
    const fence = String.fromCharCode(96).repeat(3);
    const body = [
        '<!-- ATGV-USER-REPORT-V1 -->',
        'Sanitized ATGV diagnostic metadata:',
        '',
        fence + 'json',
        JSON.stringify(safe, null, 2),
        fence,
        '',
        'Optional: add non-confidential reproduction steps. Do not include logs, credentials, employee details, business requirements or internal project information.'
    ].join('\n');
    if(safe.category==='development'){
        const page=screenContext(safe.screen);
        return {title,body:body+'\n\n### Development context\n- Detected screen: '+page.label+' (`'+page.screen+'`)\n- Relevant ATGV source files (screen mapping, not a verified stack trace):\n'+page.files.map(file=>'- `'+file+'`').join('\n')+'\n\nA reviewed, non-confidential screenshot can be attached to this issue in GitHub.'};
    }
    return {title,body};
}

// Legacy draft builder retained for compatibility, never opened by the dashboard.
async function prepare(issue, options = {}) {
    const repository = await selectRepository(options);
    const {title,body} = payload(issue);
    const url = new URL('https://github.com/' + repository + '/issues/new');
    url.searchParams.set('title', title);
    url.searchParams.set('body', body);
    return { repository, url: url.href };
}

// Submit directly using the configured user's credential; only retry definite access denials.
async function submit(issue, {request = globalThis.fetch, getToken = async () => '', repositories = REPOSITORIES, unifiedReport} = {}) {
    const token = await getToken();
    if (!token) throw Error('GitHub credential unavailable. Update GitHub access in ATGV Settings and retry.');
    const report = payload(issue);
    const logParts=unifiedReport===undefined?[]:require('./unified-diagnostic-issue-log').parts(unifiedReport);
    if(logParts.length)report.body+='\n\n'+logParts[0];
    if (!Array.isArray(repositories) || !repositories.length || repositories.some(repository => !REPOSITORIES.includes(repository))) throw Error('Invalid ATGV issue repository.');
    for (const repository of repositories) {
        if (!await accessible(repository, token, request)) continue;
        let response;
        try {
            response = await request('https://api.github.com/repos/' + repository + '/issues', {
                method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
                headers: {Accept:'application/vnd.github+json','User-Agent':'ATGV-AIATECH-Assist',
                    'Content-Type':'application/json',Authorization:'Bearer '+token},
                body:JSON.stringify(report)
            });
        } catch {
            throw Object.assign(Error('Submission unconfirmed. Contact support before resubmitting.'),{uncertain:true});
        }
        if (response.status === 201) {
            let data;
            try {data=await response.json();} catch {}
            if (!Number.isSafeInteger(data?.number)||data.number<1||data.html_url!=='https://github.com/'+repository+'/issues/'+data.number)
                throw Object.assign(Error('GitHub accepted the report but its reference is unconfirmed. Contact support.'),{uncertain:true});
            const receipt={repository,number:data.number,url:data.html_url};
            if(!logParts.length)return receipt;
            receipt.logComplete=true;
            for(const body of logParts.slice(1)){
                try{
                    const comment=await request('https://api.github.com/repos/'+repository+'/issues/'+data.number+'/comments',{
                        method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
                        headers:{Accept:'application/vnd.github+json','User-Agent':'ATGV-AIATECH-Assist','Content-Type':'application/json',Authorization:'Bearer '+token},
                        body:JSON.stringify({body})
                    });
                    if(comment.status!==201){receipt.logComplete=false;break;}
                }catch{receipt.logComplete=false;break;}
            }
            return receipt;
        }
        if (response.status===401) throw Error('GitHub authentication failed. Update ATGV Settings.');
        if (response.status===429||response.headers?.get?.('retry-after')||response.headers?.get?.('x-ratelimit-remaining')==='0')
            throw Error('GitHub is rate limiting requests. Retry later.');
        if (response.status===403) {
            let message='';
            try {message=String((await response.json()).message||'');} catch {}
            if (/rate.limit|abuse|spam/i.test(message)) throw Error('GitHub is rate limiting requests. Retry later.');
            continue;
        }
        if ([404,410].includes(response.status)) continue;
        if (response.status>=500||!response.status) throw Object.assign(Error('Submission unconfirmed. Contact support before resubmitting.'),{uncertain:true});
        throw Error('GitHub rejected the report (HTTP '+response.status+').');
    }
    throw Error('The selected ATGV issue repository does not accept reports using this credential. Ask your administrator for Issues write permission; source-code write is not needed.');
}

module.exports = { REPOSITORIES, metadata, selectRepository, prepare, payload, submit };

