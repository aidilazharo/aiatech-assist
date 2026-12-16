@echo off
setlocal EnableExtensions DisableDelayedExpansion
rem Run in ATGV checkout root or beside aiatech-assist. Optional argument: local repo folder.
rem No git push, version bump, full regression or GitHub publishing.
set "STEP=Locate existing repository"
set "SOURCE=%~1"
if not defined SOURCE if exist "%~dp0package.json" if exist "%~dp0scripts\build-vsix.js" set "SOURCE=%~dp0"
if not defined SOURCE if exist "%~dp0aiatech-assist\package.json" set "SOURCE=%~dp0aiatech-assist"
if not defined SOURCE if exist "%~dp0my-fow-technology-app-techassists-dev-sdlc\package.json" set "SOURCE=%~dp0my-fow-technology-app-techassists-dev-sdlc"
if not defined SOURCE goto :fail
for %%D in ("%SOURCE%") do set "SOURCE=%%~fD"
if not exist "%SOURCE%\scripts\build-vsix.js" goto :fail
set "BRANCH=%~2"
if not defined BRANCH set "BRANCH=main"

set "STEP=Install Git if missing"
where git.exe >nul 2>&1 || call :install Git.Git || goto :fail
set "STEP=Install Node.js and npm if missing or outdated"
call :node_ready || call :install OpenJS.NodeJS.LTS || goto :fail
call :node_ready || goto :fail
set "STEP=Install Python if missing or outdated"
call :python_ready || call :install Python.Python.3.12 || goto :fail
call :python_ready || goto :fail

set "STEP=Validate checkout and protect local changes"
git -C "%SOURCE%" rev-parse --is-inside-work-tree >nul 2>&1 || goto :fail
git check-ref-format --branch "%BRANCH%" >nul 2>&1 || goto :fail
set "CURRENT_BRANCH="
for /f "delims=" %%I in ('git -C "%SOURCE%" branch --show-current') do set "CURRENT_BRANCH=%%I"
if not "%CURRENT_BRANCH%"=="%BRANCH%" goto :fail
git -C "%SOURCE%" diff --quiet || goto :fail
git -C "%SOURCE%" diff --cached --quiet || goto :fail
set "STEP=Pull latest source from existing origin"
git -C "%SOURCE%" pull --ff-only origin "%BRANCH%" || goto :fail
set "COMMIT="
set "REMOTE_COMMIT="
for /f "delims=" %%I in ('git -C "%SOURCE%" rev-parse HEAD') do set "COMMIT=%%I"
for /f "delims=" %%I in ('git -C "%SOURCE%" rev-parse "refs/remotes/origin/%BRANCH%"') do set "REMOTE_COMMIT=%%I"
if not defined COMMIT goto :fail
if not "%COMMIT%"=="%REMOTE_COMMIT%" goto :fail
set "UNTRACKED="
for /f "delims=" %%I in ('git -C "%SOURCE%" ls-files --others --exclude-standard -- src assets media resources design-system service scripts') do set "UNTRACKED=1"
if defined UNTRACKED goto :fail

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
set "STEP=Read package version"
set "VSIX_NAME="
for /f "delims=" %%I in ('node -e "const p=require(require('node:path').join(process.env.SOURCE,'package.json'));if(!/^[a-zA-Z0-9_.-]+$/.test(p.name) || !/^\d+\.\d+\.\d+$/.test(p.version))process.exit(1);console.log(p.name+'-'+p.version+'.vsix')"') do set "VSIX_NAME=%%I"
if not defined VSIX_NAME goto :fail
set "RUN_ID="
for /f "delims=" %%I in ('node -p "new Date().toISOString().replace(/[^0-9]/g,'')+'-'+require('node:crypto').randomBytes(3).toString('hex')"') do set "RUN_ID=%%I"
if not defined RUN_ID goto :fail
set "RESULT_DIR=%SOURCE%\dist\local-vsix\%COMMIT:~0,12%-%RUN_ID%"
set "STEP=Create isolated output folder"
mkdir "%RESULT_DIR%" || goto :fail
set "ATGV_VSIX_OUTPUT_DIR=%RESULT_DIR%"
set "LEGACY_LAYOUT="
rem Older enterprise packaging scripts always write into the checkout's parent.
findstr /L /C:"ATGV_VSIX_OUTPUT_DIR" "%SOURCE%\scripts\build-vsix.js" >nul 2>&1 || set "LEGACY_LAYOUT=1"
findstr /L /C:"ATGV_VSIX_OUTPUT_DIR" "%SOURCE%\scripts\package-vsix.py" >nul 2>&1 || set "LEGACY_LAYOUT=1"
if defined LEGACY_LAYOUT call :prepare_legacy || goto :fail
set "ATGV_PACKAGE_INTEGRITY_ONLY=1"
set "STEP=Build and verify VSIX"
pushd "%SOURCE%" || goto :fail
node scripts\build-vsix.js
set "RC=%ERRORLEVEL%"
popd
if not "%RC%"=="0" goto :fail
set "STEP=Collect newly generated VSIX"
if defined LEGACY_LAYOUT call :collect_legacy || goto :fail
if not exist "%RESULT_DIR%\%VSIX_NAME%" goto :fail
set "STEP=Write SHA-256 and build receipt"
node -e "const f=require('node:fs'),p=require('node:path'),c=require('node:crypto'),e=process.env;const d=e.RESULT_DIR,n=e.VSIX_NAME,file=p.join(d,n),st=f.lstatSync(file);if(!st.isFile()||st.isSymbolicLink()||!st.size)throw Error('Invalid VSIX output');const sha=c.createHash('sha256').update(f.readFileSync(file)).digest('hex');f.writeFileSync(p.join(d,'vsix.sha256'),sha+'  '+n+'\n');f.writeFileSync(p.join(d,'build-info.json'),JSON.stringify({branch:e.BRANCH,commit:e.COMMIT,file:n,sha256:sha,bytes:st.size,verified:'repository build-script verification passed; full regression not requested',layout:e.LEGACY_LAYOUT?'legacy-parent':'isolated',builtAt:new Date().toISOString()},null,2)+'\n')" || goto :fail
echo.
echo SUCCESS - repository build and verification completed.
echo "%RESULT_DIR%\%VSIX_NAME%"
echo Install: code --install-extension "%RESULT_DIR%\%VSIX_NAME%" --force
if /i not "%ATGV_NO_PAUSE%"=="1" pause
exit /b 0

:prepare_legacy
set "STEP=Prepare legacy parent-directory output"
for %%D in ("%SOURCE%\..") do set "ATGV_VSIX_OUTPUT_DIR=%%~fD"
rem Preserve an older same-version package and ensure it cannot be mistaken for this run.
node -e "const f=require('node:fs'),p=require('node:path'),e=process.env;const old=p.join(e.ATGV_VSIX_OUTPUT_DIR,e.VSIX_NAME);let st;try{st=f.lstatSync(old)}catch(err){if(err.code!=='ENOENT')throw err}if(st){if(!st.isFile()||st.isSymbolicLink())throw Error('Unsafe previous VSIX path');const backup=p.join(e.RESULT_DIR,'previous');f.mkdirSync(backup);f.renameSync(old,p.join(backup,e.VSIX_NAME));console.log('Previous VSIX preserved in '+backup)}" || exit /b 1
echo Legacy repository: package output will be collected from "%ATGV_VSIX_OUTPUT_DIR%".
exit /b 0

:collect_legacy
rem Only collect after the repository's build and verifier exit successfully.
node -e "const f=require('node:fs'),p=require('node:path'),c=require('node:crypto'),e=process.env;const from=p.join(e.ATGV_VSIX_OUTPUT_DIR,e.VSIX_NAME),to=p.join(e.RESULT_DIR,e.VSIX_NAME),st=f.lstatSync(from);if(!st.isFile()||st.isSymbolicLink()||!st.size)throw Error('Missing or invalid newly built legacy VSIX');f.copyFileSync(from,to,f.constants.COPYFILE_EXCL);const hash=x=>c.createHash('sha256').update(f.readFileSync(x)).digest('hex');if(hash(from)!==hash(to))throw Error('VSIX copy integrity mismatch');" || exit /b 1
exit /b 0

:node_ready
where node.exe >nul 2>&1 || exit /b 1
where npm.cmd >nul 2>&1 || exit /b 1
node -e "if(Number(process.versions.node.split('.')[0])<22)process.exit(1)"
exit /b %ERRORLEVEL%

:python_ready
node -e "const s=require('node:child_process').spawnSync;for(const [b,a] of [['py',['-3']],['python',[]],['python3',[]]]){const r=s(b,[...a,'-c','import sys; assert sys.version_info >= (3,10)'],{stdio:'ignore'});if(!r.error)process.exit(r.status===0?0:1)}process.exit(1)"
exit /b %ERRORLEVEL%

:install
where winget.exe >nul 2>&1 || (echo Install Windows App Installer / winget first.& exit /b 1)
echo Installing %~1 using Windows Package Manager...
winget install --id "%~1" --exact --accept-package-agreements --accept-source-agreements --disable-interactivity
if errorlevel 1 exit /b 1
rem Reload persisted PATH after installer completes; retain current PATH as fallback.
for /f "usebackq delims=" %%P in (`powershell.exe -NoProfile -Command "[Environment]::GetEnvironmentVariable('Path','Machine')+';'+[Environment]::GetEnvironmentVariable('Path','User')"`) do set "PATH=%%P;%PATH%"
set "PATH=%ProgramFiles%\Git\cmd;%ProgramFiles%\nodejs;%LocalAppData%\Programs\Python\Python312;%LocalAppData%\Programs\Python\Python312\Scripts;%PATH%"
exit /b 0

:fail
echo.
echo FAILED: %STEP%
echo If dependencies were just installed, reopen Command Prompt and rerun.
echo Local changes are never reset. No GitHub release was published.
if defined RESULT_DIR echo Files in "%RESULT_DIR%" are NOT certified by this run.
if defined LEGACY_LAYOUT if exist "%RESULT_DIR%\previous\%VSIX_NAME%" echo Previous package preserved in "%RESULT_DIR%\previous".
if /i not "%ATGV_NO_PAUSE%"=="1" pause
exit /b 1
