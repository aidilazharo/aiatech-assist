@echo off
setlocal EnableExtensions DisableDelayedExpansion
rem Download the latest published VSIX and build from the latest main source.
rem Usage: build-atgv-vsix.bat [--download ^| --build ^| --both] [checkout-path]
rem ATGV_SOURCE_DIR may identify a checkout; clone it if its path does not exist.
set "REPOSITORY=https://github.com/aidilazharo/aiatech-assist.git"
set "BRANCH=main"
set "MODE=both"
if /i "%~1"=="--download" set "MODE=download"
if /i "%~1"=="--build" set "MODE=build"
if /i "%~1"=="--both" set "MODE=both"
if not "%~1"=="" if /i not "%~1"=="--download" if /i not "%~1"=="--build" if /i not "%~1"=="--both" goto :usage
if /i "%MODE%"=="download" if not "%~2"=="" goto :usage
if not "%~3"=="" goto :usage
if /i "%MODE%"=="build" goto :locate_source
set "STEP=Install Node.js and npm if missing or outdated"
call :node_ready || call :install OpenJS.NodeJS.LTS || goto :fail
call :node_ready || goto :fail
call :download_release
if errorlevel 1 goto :fail
if /i "%MODE%"=="download" goto :done
:locate_source
set "STEP=Locate ATGV checkout"
set "SOURCE=%~2"
if not defined SOURCE if defined ATGV_SOURCE_DIR set "SOURCE=%ATGV_SOURCE_DIR%"
if not defined SOURCE if exist "%~dp0package.json" if exist "%~dp0scripts\build-vsix.js" set "SOURCE=%~dp0"
if not defined SOURCE set "SOURCE=%~dp0aiatech-assist"
for %%D in ("%SOURCE%") do set "SOURCE=%%~fD"
echo Source repository: %REPOSITORY%
echo Source folder: "%SOURCE%"
set "STEP=Install Git if missing"
where git.exe >nul 2>&1 || call :install Git.Git || goto :fail
set "STEP=Clone ATGV checkout if missing"
if exist "%SOURCE%" goto :checkout_exists
echo Cloning main into "%SOURCE%"...
git clone --branch main --single-branch "%REPOSITORY%" "%SOURCE%" || goto :fail
:checkout_exists
set "STEP=Install Node.js and npm if missing or outdated"
call :node_ready || call :install OpenJS.NodeJS.LTS || goto :fail
call :node_ready || goto :fail
set "STEP=Validate repository origin (public ATGV only)"
node -e "const cp=require('node:child_process'),p=require('node:path'),e=process.env;const git=(...a)=>cp.execFileSync('git',['-C',e.SOURCE,...a],{encoding:'utf8'}).trim();const allowed=['https://github.com/aidilazharo/aiatech-assist','https://github.com/aidilazharo/aiatech-assist.git','git@github.com:aidilazharo/aiatech-assist.git','ssh://git@github.com/aidilazharo/aiatech-assist.git'];const urls=git('remote','get-url','--all','origin').split(/\r?\n/);if(urls.length!==1||!allowed.includes(urls[0])||p.resolve(git('rev-parse','--show-toplevel')).toLowerCase()!==p.resolve(e.SOURCE).toLowerCase())throw Error('Wrong checkout. Only aidilazharo/aiatech-assist is allowed; no remote was changed.');console.log('Verified origin: '+urls[0]);" || goto :fail
if not exist "%SOURCE%\scripts\build-vsix.js" goto :fail
set "STEP=Validate checkout and protect local changes"
git -C "%SOURCE%" rev-parse --is-inside-work-tree >nul 2>&1 || goto :fail
git check-ref-format --branch "%BRANCH%" >nul 2>&1 || goto :fail
set "CURRENT_BRANCH="
for /f "delims=" %%I in ('git -C "%SOURCE%" branch --show-current') do set "CURRENT_BRANCH=%%I"
if not "%CURRENT_BRANCH%"=="%BRANCH%" goto :fail
git -C "%SOURCE%" diff --quiet || goto :fail
git -C "%SOURCE%" diff --cached --quiet || goto :fail
set "STEP=Pull latest public ATGV main"
git -C "%SOURCE%" pull --ff-only --no-rebase origin "%BRANCH%" || goto :fail
set "COMMIT="
set "REMOTE_COMMIT="
for /f "delims=" %%I in ('git -C "%SOURCE%" rev-parse HEAD') do set "COMMIT=%%I"
for /f "delims=" %%I in ('git -C "%SOURCE%" rev-parse "refs/remotes/origin/%BRANCH%"') do set "REMOTE_COMMIT=%%I"
if not defined COMMIT goto :fail
if not "%COMMIT%"=="%REMOTE_COMMIT%" goto :fail
set "UNTRACKED="
for /f "delims=" %%I in ('git -C "%SOURCE%" ls-files --others --exclude-standard -- src assets media resources design-system service scripts') do set "UNTRACKED=1"
if defined UNTRACKED goto :fail

set "STEP=Read package version"
set "VSIX_NAME="
for /f "delims=" %%I in ('node -e "const p=require(require('node:path').join(process.env.SOURCE,'package.json'));if(!/^[a-zA-Z0-9_.-]+$/.test(p.name) || !/^\d+\.\d+\.\d+$/.test(p.version))process.exit(1);console.log(p.name+'-'+p.version+'.vsix')"') do set "VSIX_NAME=%%I"
if not defined VSIX_NAME goto :fail
set "STEP=Check existing verified VSIX for latest main"
set "RESULT_DIR="
for /f "delims=" %%I in ('node -e "const f=require('node:fs'),p=require('node:path'),c=require('node:crypto'),e=process.env;const root=p.join(e.SOURCE,'dist','local-vsix');if(!f.existsSync(root))process.exit(0);const prefix=e.COMMIT.slice(0,12)+'-';const dirs=f.readdirSync(root,{withFileTypes:true}).filter(x=>x.isDirectory()&&x.name.startsWith(prefix)).map(x=>x.name).sort().reverse();const regular=x=>{const s=f.lstatSync(x);return s.isFile()&&!s.isSymbolicLink();};for(const n of dirs){try{const d=p.join(root,n),file=p.join(d,e.VSIX_NAME),receipt=p.join(d,'build-info.json'),sum=p.join(d,'vsix.sha256');if(!regular(file)||!regular(receipt)||!regular(sum))continue;const m=JSON.parse(f.readFileSync(receipt,'utf8')),size=f.statSync(file).size;if(m.repository!==e.REPOSITORY||m.branch!==e.BRANCH||m.commit!==e.COMMIT||m.file!==e.VSIX_NAME||m.bytes!==size||size===0||!(/^[a-f0-9]{64}$/).test(m.sha256)||m.verified!=='repository build-script verification passed; full regression not requested')continue;const sha=c.createHash('sha256').update(f.readFileSync(file)).digest('hex');if(sha!==m.sha256||f.readFileSync(sum,'utf8').trim()!==sha+'  '+e.VSIX_NAME)continue;console.log(d);break;}catch(err){continue;}} "') do set "RESULT_DIR=%%I"
if defined RESULT_DIR goto :already_created
echo No verified VSIX for latest main commit %COMMIT%.
echo Building local source at commit %COMMIT%...
echo The local package may differ from the published release, even at the same base version.

set "STEP=Install Python if missing or outdated"
call :python_ready || call :install Python.Python.3.12 || goto :fail
call :python_ready || goto :fail

set "STEP=Install npm build dependencies"
pushd "%SOURCE%" || goto :fail
if exist package-lock.json (
 call npm.cmd ci --include=dev --ignore-scripts --no-audit --no-fund
) else (
 call npm.cmd install --include=dev --ignore-scripts --no-package-lock --no-audit --no-fund
)
set "RC=%ERRORLEVEL%"
popd
if not "%RC%"=="0" goto :fail
rem ATGV's Python packaging uses the standard library; zopfli is optional.
set "RUN_ID="
for /f "delims=" %%I in ('node -p "new Date().toISOString().replace(/[^0-9]/g,'')+'-'+require('node:crypto').randomBytes(3).toString('hex')"') do set "RUN_ID=%%I"
if not defined RUN_ID goto :fail
set "RESULT_DIR=%SOURCE%\dist\local-vsix\%COMMIT:~0,12%-%RUN_ID%"
set "STEP=Create isolated output folder"
mkdir "%RESULT_DIR%" || goto :fail
set "ATGV_VSIX_OUTPUT_DIR=%RESULT_DIR%"
set "ATGV_PACKAGE_INTEGRITY_ONLY=1"
set "STEP=Build and verify VSIX"
pushd "%SOURCE%" || goto :fail
node scripts\build-vsix.js
set "RC=%ERRORLEVEL%"
popd
if not "%RC%"=="0" goto :fail
set "STEP=Collect newly generated VSIX"
if not exist "%RESULT_DIR%\%VSIX_NAME%" goto :fail
set "STEP=Write SHA-256 and build receipt"
node -e "const f=require('node:fs'),p=require('node:path'),c=require('node:crypto'),e=process.env;const d=e.RESULT_DIR,n=e.VSIX_NAME,file=p.join(d,n),st=f.lstatSync(file);if(!st.isFile()||st.isSymbolicLink()||!st.size)throw Error('Invalid VSIX output');const sha=c.createHash('sha256').update(f.readFileSync(file)).digest('hex');f.writeFileSync(p.join(d,'vsix.sha256'),sha+'  '+n+'\n');f.writeFileSync(p.join(d,'build-info.json'),JSON.stringify({repository:e.REPOSITORY,branch:e.BRANCH,commit:e.COMMIT,file:n,sha256:sha,bytes:st.size,verified:'repository build-script verification passed; full regression not requested',builtAt:new Date().toISOString()},null,2)+'\n')" || goto :fail
echo.
echo SUCCESS - local source build and package verification completed.
echo Source commit: %COMMIT%
echo Full regression was not run.
echo "%RESULT_DIR%\%VSIX_NAME%"
echo Install: code --install-extension "%RESULT_DIR%\%VSIX_NAME%" --force
if /i not "%ATGV_NO_PAUSE%"=="1" pause
exit /b 0

:already_created
echo.
echo SUCCESS - cached local source build is SHA-256 verified.
echo Full regression was not run.
echo Source commit: %COMMIT%
echo "%RESULT_DIR%\%VSIX_NAME%"
echo Install: code --install-extension "%RESULT_DIR%\%VSIX_NAME%" --force
if /i not "%ATGV_NO_PAUSE%"=="1" pause
exit /b 0

:download_release
set "STEP=Download latest published VSIX"
set "ATGV_DOWNLOAD_DIR=%~dp0vsix"
echo Checking GitHub for the latest published ATGV VSIX...
node -e "const https=require('node:https'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');const headers={'User-Agent':'ATGV-VSIX-Downloader','Accept':'application/vnd.github+json'};function fetch(url,limit,hops=0){return new Promise((resolve,reject)=>{let u;try{u=new URL(url);if(u.protocol!=='https:'||!(u.hostname==='api.github.com'||u.hostname==='github.com'||u.hostname.endsWith('.githubusercontent.com')))throw Error('Unexpected download host');if(hops>5)throw Error('Too many redirects');}catch(e){reject(e);return}let req=https.get(u,{headers,timeout:60000},r=>{if(r.statusCode>=300&&r.statusCode<400&&r.headers.location){r.resume();fetch(new URL(r.headers.location,u).href,limit,hops+1).then(resolve,reject);return}if(r.statusCode!==200){r.resume();reject(Error('HTTP '+r.statusCode+' from '+u.hostname));return}let n=0,chunks=[];r.on('data',c=>{n+=c.length;if(n>limit){r.destroy(Error('Response exceeds size limit'));return}chunks.push(c)});r.on('end',()=>resolve(Buffer.concat(chunks)));r.on('error',reject)});req.on('timeout',()=>req.destroy(Error('Network timeout')));req.on('error',reject)})};(async()=>{const data=JSON.parse((await fetch('https://api.github.com/repos/aidilazharo/aiatech-assist/releases?per_page=100',5000000)).toString('utf8'));if(!Array.isArray(data))throw Error('Invalid GitHub releases response');const re=/^atgv-aiatech-assist-[0-9]+\.[0-9]+\.[0-9]+(\.[A-Z]+)?\.vsix$/;const releases=data.filter(r=>!r.draft&&r.published_at&&Array.isArray(r.assets)&&r.assets.some(a=>re.test(a.name))).sort((a,b)=>Date.parse(b.published_at)-Date.parse(a.published_at));const release=releases[0];if(!release)throw Error('No published ATGV VSIX release found');const files=release.assets.filter(a=>re.test(a.name)),asset=files.find(a=>/\.[A-Z]+\.vsix$/.test(a.name))||files[0];const u=new URL(asset.browser_download_url);if(u.protocol!=='https:'||u.hostname!=='github.com'||!u.pathname.startsWith('/aidilazharo/aiatech-assist/releases/download/'))throw Error('Unexpected asset URL');const digest=/^sha256:([0-9a-fA-F]{64})$/.exec(asset.digest||'');if(!digest)throw Error('GitHub did not provide a SHA-256 digest');const bytes=await fetch(u.href,100000000),actual=crypto.createHash('sha256').update(bytes).digest('hex');if(actual!==digest[1].toLowerCase())throw Error('Downloaded VSIX checksum mismatch');const dir=process.env.ATGV_DOWNLOAD_DIR,out=path.join(dir,asset.name);fs.mkdirSync(dir,{recursive:true});if(fs.existsSync(out)){const prior=crypto.createHash('sha256').update(fs.readFileSync(out)).digest('hex');if(prior!==actual)throw Error('Different file already exists; not overwritten')}else{fs.writeFileSync(out,bytes,{flag:'wx'})}console.log('Published release: '+release.tag_name+' | '+release.published_at);console.log('Verified SHA-256: '+actual);console.log('VSIX: '+out);console.log('Check release notes for regression status.')})().catch(e=>{console.error('Download failed: '+e.message);process.exitCode=1})"
exit /b %ERRORLEVEL%

:done
echo.
echo To build from a checkout: "%~f0" --build "C:\path\to\aiatech-assist"
if /i not "%ATGV_NO_PAUSE%"=="1" pause
exit /b 0

:usage
echo Usage: "%~nx0" [--download ^| --build ^| --both] [checkout-path]
echo Set ATGV_SOURCE_DIR or pass a checkout path. Missing paths are cloned.
if /i not "%ATGV_NO_PAUSE%"=="1" pause
exit /b 1

:node_ready
where node.exe >nul 2>&1 || exit /b 1
where npm.cmd >nul 2>&1 || exit /b 1
node -e "const [a,b]=process.versions.node.split('.').map(Number);if(a<22||(a===22&&b<13))process.exit(1)"
exit /b %ERRORLEVEL%

:python_ready
node -e "const s=require('node:child_process').spawnSync;for(const [b,a] of [['py',['-3']],['python',[]],['python3',[]]]){const r=s(b,[...a,'-c','import sys; assert sys.version_info >= (3,10)'],{stdio:'ignore'});if(!r.error)process.exit(r.status===0?0:1)}process.exit(1)"
exit /b %ERRORLEVEL%

:install
where winget.exe >nul 2>&1 || (echo Install Windows App Installer / winget first.& exit /b 1)
echo Installing %~1 using Windows Package Manager...
winget install --id "%~1" --exact --accept-package-agreements --accept-source-agreements --disable-interactivity
if errorlevel 1 exit /b 1
rem Add common installer locations for the current Command Prompt session.
set "PATH=%ProgramFiles%\Git\cmd;%ProgramFiles%\nodejs;%LocalAppData%\Programs\Python\Python312;%LocalAppData%\Programs\Python\Python312\Scripts;%PATH%"
exit /b 0

:fail
echo.
echo FAILED: %STEP%
echo If dependencies were just installed, reopen Command Prompt and rerun.
echo Local changes are never reset. No GitHub release was published.
if defined RESULT_DIR echo Files in "%RESULT_DIR%" are NOT certified by this run.
if /i not "%ATGV_NO_PAUSE%"=="1" pause
exit /b 1
