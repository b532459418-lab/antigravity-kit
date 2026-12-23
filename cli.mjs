#!/usr/bin/env node
/**
 * antigravity-kit · Unified Orchestrator for:
 *   1) Antigravity-Chinese-Localization (exact-version app.asar Chinese UI patch)
 *   2) antigravity-codex-theme (CDP quota dashboard & live session telemetry)
 *
 * Zero npm dependencies; requires Node.js >= 22.13.0.
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawnSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const CONFIG_DIR = path.join(__dirname, 'config');
const PROFILE_PATH = path.join(CONFIG_DIR, 'profile.json');
const CODEX_CONFIG_SRC = path.join(CONFIG_DIR, 'codex-theme.json');
const CUSTOM_CSS_SRC = path.join(CONFIG_DIR, 'custom.css');
const CUSTOM_JS_SRC = path.join(CONFIG_DIR, 'custom.js');
const CACHE_DIR = path.join(__dirname, '.cache');
const WIN_APPLY_SCRIPT = path.join(__dirname, 'scripts', 'win-apply-asar.ps1');
const WIN_LAUNCHER_VBS = path.join(__dirname, 'scripts', 'launch-antigravity.vbs');
const DESKTOP_LAUNCHER_NAME = 'Antigravity.lnk';

const CODEX_DEPLOY_DIR = path.join(os.homedir(), '.gemini', 'antigravity', 'codex-theme');
const CODEX_USER_DIR = path.join(CODEX_DEPLOY_DIR, 'user');
const CODEX_INSTALLER = path.join(CODEX_DEPLOY_DIR, 'install.mjs');

const args = process.argv.slice(2);
const command = args.find((a) => !a.startsWith('-')) || 'help';
const hasFlag = (flag) => args.includes(flag);

function log(msg) {
  console.log(`[antigravity-kit] ${msg}`);
}

function warn(msg) {
  console.warn(`[antigravity-kit] WARN: ${msg}`);
}

function fail(msg, code = 1) {
  console.error(`[antigravity-kit] ERROR: ${msg}`);
  process.exit(code);
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function writeJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  const data = fs.readFileSync(filePath);
  hash.update(data);
  return hash.digest('hex').toLowerCase();
}

function checkNodeVersion() {
  const [major, minor] = process.versions.node.split('.').map(Number);
  const ok = major > 22 || (major === 22 && minor >= 13);
  return { version: process.versions.node, ok };
}

function loadProfile() {
  if (!fs.existsSync(PROFILE_PATH)) {
    fail(`Missing profile config: ${PROFILE_PATH}`);
  }
  return readJson(PROFILE_PATH);
}

function envWithLocalhostNoProxy() {
  const existing = process.env.NO_PROXY || process.env.no_proxy || '';
  const parts = existing
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  for (const host of ['127.0.0.1', 'localhost', '::1']) {
    if (!parts.includes(host)) parts.push(host);
  }
  const merged = parts.join(',');
  return {
    ...process.env,
    NO_PROXY: merged,
    no_proxy: merged
  };
}

function runCommand(bin, cmdArgs, options = {}) {
  return spawnSync(bin, cmdArgs, {
    encoding: 'utf8',
    windowsHide: true,
    ...options
  });
}

function detectWindowsAntigravity(customPaths = []) {
  const psScript = `
$custom = @(${customPaths.map((p) => `'${String(p).replace(/'/g, "''")}'`).join(',')})
$candidates = @()
$candidates += $custom
$candidates += "$env:LOCALAPPDATA\\Programs\\Antigravity"
$candidates += "$env:ProgramFiles\\Antigravity"
$candidates += "\${env:ProgramFiles(x86)}\\Antigravity"

$procs = Get-Process -Name 'Antigravity' -ErrorAction SilentlyContinue
foreach ($pr in $procs) {
  if ($pr.Path) { $candidates += (Split-Path $pr.Path -Parent) }
}

$regKeys = @(
  'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
  'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
  'HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'
)
$regItem = Get-ItemProperty $regKeys -ErrorAction SilentlyContinue |
  Where-Object { $_.DisplayName -match '^Antigravity' } |
  Select-Object -First 1
if ($regItem -and $regItem.InstallLocation) { $candidates += $regItem.InstallLocation }

$found = $null
foreach ($dir in ($candidates | Where-Object { $_ } | Select-Object -Unique)) {
  $exe = Join-Path $dir 'Antigravity.exe'
  $asar = Join-Path $dir 'resources\\app.asar'
  if ((Test-Path -LiteralPath $exe) -and (Test-Path -LiteralPath $asar)) {
    $ver = (Get-Item -LiteralPath $exe).VersionInfo.FileVersion
    $found = @{
      installDir = $dir
      exePath = $exe
      asarPath = $asar
      backupPath = (Join-Path $dir 'resources\\app.asar.bak')
      version = $ver
      registryVersion = if ($regItem) { $regItem.DisplayVersion } else { $null }
      runningCount = ($procs | Measure-Object).Count
    }
    break
  }
}
if ($found) { $found | ConvertTo-Json -Compress } else { '{}' }
`;
  const res = runCommand('powershell.exe', ['-NoProfile', '-Command', psScript]);
  if (res.status !== 0) {
    return { found: false, error: (res.stderr || res.stdout || '').trim() };
  }
  try {
    const parsed = JSON.parse((res.stdout || '{}').trim() || '{}');
    if (!parsed.installDir) return { found: false };
    return { found: true, platform: 'win32', ...parsed };
  } catch (err) {
    return { found: false, error: err.message };
  }
}

function detectMacAntigravity(customPaths = []) {
  const candidates = [
    ...customPaths,
    '/Applications/Antigravity.app',
    path.join(os.homedir(), 'Applications', 'Antigravity.app')
  ];
  for (const appDir of candidates) {
    const plist = path.join(appDir, 'Contents', 'Info.plist');
    const asar = path.join(appDir, 'Contents', 'Resources', 'app.asar');
    if (fs.existsSync(plist) && fs.existsSync(asar)) {
      const verRes = runCommand('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleShortVersionString', plist]);
      const version = verRes.status === 0 ? verRes.stdout.trim() : null;
      return {
        found: true,
        platform: 'darwin',
        installDir: appDir,
        exePath: appDir,
        asarPath: asar,
        backupPath: path.join(appDir, 'Contents', 'Resources', 'app.asar.bak'),
        version
      };
    }
  }
  return { found: false, platform: 'darwin' };
}

function detectAntigravity(profile) {
  const customPaths = profile?.antigravity?.customInstallPaths || [];
  let info;
  if (process.platform === 'win32') {
    info = detectWindowsAntigravity(customPaths);
  } else if (process.platform === 'darwin') {
    info = detectMacAntigravity(customPaths);
  } else {
    info = { found: false, platform: process.platform, error: 'Unsupported platform for auto-detection' };
  }

  if (info.found) {
    const asarStat = fs.statSync(info.asarPath);
    info.asarSize = asarStat.size;
    info.asarSha256 = sha256File(info.asarPath);
    info.backupExists = fs.existsSync(info.backupPath);
    if (info.backupExists) {
      info.backupSize = fs.statSync(info.backupPath).size;
      info.backupSha256 = sha256File(info.backupPath);
    }
  }
  return info;
}

function githubHeaders() {
  const headers = {
    'User-Agent': 'antigravity-kit/1.0.0',
    Accept: 'application/vnd.github+json'
  };
  if (process.env.GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }
  return headers;
}

async function fetchMatchingLocalizationRelease(repo, clientVersion) {
  const url = `https://api.github.com/repos/${repo}/releases?per_page=15`;
  const resp = await fetch(url, { headers: githubHeaders() });
  if (!resp.ok) {
    throw new Error(`GitHub API HTTP ${resp.status} when querying ${repo} releases`);
  }
  const releases = await resp.json();
  const normalizedTarget = String(clientVersion || '').replace(/^v/i, '').trim();
  const latest = releases.find((r) => !r.draft && !r.prerelease) || null;
  const matched = releases.find((r) => {
    if (r.draft || r.prerelease) return false;
    const tag = String(r.tag_name || '').replace(/^v/i, '').trim();
    return tag === normalizedTarget;
  }) || null;

  const extractAsarAsset = (rel) => {
    if (!rel || !Array.isArray(rel.assets)) return null;
    const asset = rel.assets.find((a) => a.name === 'app.asar');
    if (!asset) return null;
    const digest = typeof asset.digest === 'string' && asset.digest.startsWith('sha256:')
      ? asset.digest.slice('sha256:'.length).toLowerCase()
      : null;
    return {
      name: asset.name,
      size: asset.size,
      sha256: digest,
      downloadUrl: asset.browser_download_url
    };
  };

  return {
    latestTag: latest?.tag_name || null,
    latestPublishedAt: latest?.published_at || null,
    matched: matched
      ? {
          tag: matched.tag_name,
          name: matched.name,
          publishedAt: matched.published_at,
          htmlUrl: matched.html_url,
          asar: extractAsarAsset(matched)
        }
      : null
  };
}

async function downloadFileWithVerify(url, destPath, expectedSize, expectedSha256) {
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  const tmpPath = `${destPath}.downloading`;
  const resp = await fetch(url, { headers: githubHeaders(), redirect: 'follow' });
  if (!resp.ok) {
    throw new Error(`Download failed (${resp.status}) from ${url}`);
  }
  const buf = Buffer.from(await resp.arrayBuffer());
  fs.writeFileSync(tmpPath, buf);

  const actualSize = buf.length;
  const actualSha256 = crypto.createHash('sha256').update(buf).digest('hex').toLowerCase();

  if (expectedSize && actualSize !== expectedSize) {
    fs.unlinkSync(tmpPath);
    throw new Error(`Downloaded size mismatch: expected ${expectedSize}, got ${actualSize}`);
  }
  if (expectedSha256 && actualSha256 !== expectedSha256.toLowerCase()) {
    fs.unlinkSync(tmpPath);
    throw new Error(`Downloaded SHA-256 mismatch: expected ${expectedSha256}, got ${actualSha256}`);
  }
  fs.renameSync(tmpPath, destPath);
  return { size: actualSize, sha256: actualSha256 };
}

function launchWindowsDetachedAsarTask(params) {
  const {
    mode,
    sourceAsar,
    targetAsar,
    backupAsar,
    appExe,
    expectedSize = 0,
    expectedSha256 = '',
    expectedVersion = '',
    delaySeconds = 2,
    withCdpFlag = true,
    logFile
  } = params;

  const taskName = 'AntigravityKitApplyAsar';
  const argParts = [
    '-NoProfile',
    '-ExecutionPolicy', 'Bypass',
    '-WindowStyle', 'Hidden',
    '-File', `"${WIN_APPLY_SCRIPT}"`,
    '-Mode', mode,
    '-SourceAsar', `"${sourceAsar}"`,
    '-TargetAsar', `"${targetAsar}"`,
    '-BackupAsar', `"${backupAsar}"`,
    '-AppExe', `"${appExe}"`,
    '-DelaySeconds', String(delaySeconds),
    '-TaskName', taskName,
    '-LogFile', `"${logFile}"`
  ];
  if (expectedSize > 0) argParts.push('-ExpectedSize', String(expectedSize));
  if (expectedSha256) argParts.push('-ExpectedSha256', expectedSha256);
  if (expectedVersion) argParts.push('-ExpectedVersion', expectedVersion);
  if (withCdpFlag) argParts.push('-WithCdpFlag');

  const argString = argParts.join(' ').replace(/'/g, "''");
  const psLaunch = `
$ErrorActionPreference = 'Stop'
Remove-Item -LiteralPath '${logFile.replace(/'/g, "''")}' -Force -ErrorAction SilentlyContinue
Unregister-ScheduledTask -TaskName '${taskName}' -Confirm:$false -ErrorAction SilentlyContinue
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument '${argString}'
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable
Register-ScheduledTask -TaskName '${taskName}' -Action $action -Settings $settings -Force | Out-Null
Start-ScheduledTask -TaskName '${taskName}'
Write-Output 'TASK_STARTED'
`;
  const res = runCommand('powershell.exe', ['-NoProfile', '-Command', psLaunch]);
  if (res.status !== 0) {
    throw new Error(`Failed to launch detached Windows patch task: ${(res.stderr || res.stdout || '').trim()}`);
  }
}

function launchMacDetachedAsarScript(params) {
  const { sourceAsar, targetAsar, backupAsar, appExe, expectedSha256, delaySeconds = 2, logFile } = params;
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  const shPath = path.join(CACHE_DIR, 'mac-apply-asar.sh');
  const script = `#!/usr/bin/env bash
set -euo pipefail
LOG=${JSON.stringify(logFile)}
exec >> "$LOG" 2>&1
echo "[$(date)] Starting macOS detached asar update..."
sleep ${Number(delaySeconds)}
osascript -e 'tell application "Antigravity" to quit' >/dev/null 2>&1 || true
sleep 1
pkill -f "Antigravity.app" >/dev/null 2>&1 || true
sleep 1
SRC=${JSON.stringify(sourceAsar)}
DST=${JSON.stringify(targetAsar)}
BAK=${JSON.stringify(backupAsar)}
EXPECTED=${JSON.stringify(expectedSha256 || '')}
if [[ -n "$EXPECTED" ]]; then
  ACTUAL=$(shasum -a 256 "$SRC" | awk '{print $1}')
  if [[ "$ACTUAL" != "$EXPECTED" ]]; then
    echo "SHA-256 mismatch: $ACTUAL != $EXPECTED"
    exit 1
  fi
fi
cp -f "$SRC" "$DST"
open -a ${JSON.stringify(appExe)} --args --remote-debugging-port=0
echo "[$(date)] Completed."
`;
  fs.writeFileSync(shPath, script, { mode: 0o755 });
  const child = spawn('/bin/bash', [shPath], { detached: true, stdio: 'ignore' });
  child.unref();
}

function ensureWindowsCodexDaemonRunning({ forceRestartDetached = false } = {}) {
  if (process.platform !== 'win32') return { skipped: true };
  const vbsPath = path.join(CODEX_DEPLOY_DIR, 'AntigravityCodexThemeDaemon.vbs');
  if (!fs.existsSync(vbsPath)) {
    return { started: false, reason: `Missing ${vbsPath}` };
  }
  const doctorBefore = runCodexDoctor();
  if (!forceRestartDetached && doctorBefore?.daemon?.runningCount >= 1) {
    return { started: false, alreadyRunning: true, pids: doctorBefore.daemon.pids };
  }

  const taskName = 'AntigravityCodexDaemonStarter';
  const stopExisting = forceRestartDetached
    ? `Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'antigravity-codex-daemon|codex-theme' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; Start-Sleep -Milliseconds 400;`
    : '';
  const ps = `
$ErrorActionPreference = 'Stop'
$curNoProxy = [Environment]::GetEnvironmentVariable('NO_PROXY', 'User')
$parts = @()
if ($curNoProxy) { $parts = $curNoProxy.Split(',') | ForEach-Object { $_.Trim() } | Where-Object { $_ } }
foreach ($h in @('127.0.0.1','localhost','::1')) { if ($parts -notcontains $h) { $parts += $h } }
[Environment]::SetEnvironmentVariable('NO_PROXY', ($parts -join ','), 'User')
${stopExisting}
$vbs = '${vbsPath.replace(/'/g, "''")}'
Unregister-ScheduledTask -TaskName '${taskName}' -Confirm:$false -ErrorAction SilentlyContinue
$action = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument "\`"$vbs\`""
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit ([TimeSpan]::Zero)
Register-ScheduledTask -TaskName '${taskName}' -Action $action -Settings $settings -Force | Out-Null
Start-ScheduledTask -TaskName '${taskName}'
Start-Sleep -Milliseconds 1800
Unregister-ScheduledTask -TaskName '${taskName}' -Confirm:$false -ErrorAction SilentlyContinue
`;
  const res = runCommand('powershell.exe', ['-NoProfile', '-Command', ps]);
  if (res.status !== 0) {
    return { started: false, error: (res.stderr || res.stdout || '').trim() };
  }
  const doctorAfter = runCodexDoctor();
  return {
    started: (doctorAfter?.daemon?.runningCount || 0) >= 1,
    pids: doctorAfter?.daemon?.pids || []
  };
}

function psQuote(str) {
  return `'${String(str).replace(/'/g, "''")}'`;
}

function installDesktopLauncher(profile) {
  if (process.platform !== 'win32') return { skipped: true, reason: 'windows-only' };
  const ag = detectAntigravity(profile);
  if (!ag.found) return { installed: false, reason: 'Antigravity installation not found' };
  if (!fs.existsSync(WIN_LAUNCHER_VBS)) return { installed: false, reason: `Missing ${WIN_LAUNCHER_VBS}` };

  const ps = `
$ErrorActionPreference = 'Stop'
$wsh = New-Object -ComObject WScript.Shell
$targets = @(
  (Join-Path ([Environment]::GetFolderPath('Desktop')) ${psQuote(DESKTOP_LAUNCHER_NAME)}),
  (Join-Path ([Environment]::GetFolderPath('Programs')) ${psQuote(DESKTOP_LAUNCHER_NAME)})
)
$done = @()
foreach ($lnkPath in $targets) {
  $isDesktop = $lnkPath -eq $targets[0]
  if (-not $isDesktop -and -not (Test-Path -LiteralPath $lnkPath)) { continue }
  $sc = $wsh.CreateShortcut($lnkPath)
  $sc.TargetPath = [IO.Path]::Combine($env:SystemRoot, 'System32', 'wscript.exe')
  $sc.Arguments = '//B //NoLogo "' + ${psQuote(WIN_LAUNCHER_VBS)} + '" "' + ${psQuote(ag.exePath)} + '"'
  $sc.WorkingDirectory = ${psQuote(ag.installDir)}
  $sc.IconLocation = ${psQuote(ag.exePath)} + ',0'
  $sc.Description = 'Antigravity (auto-start usage dashboard daemon)'
  $sc.Save()
  $done += $lnkPath
}
Write-Output ($done -join ';')
`;
  const res = runCommand('powershell.exe', ['-NoProfile', '-Command', ps]);
  if (res.status !== 0) {
    return { installed: false, error: (res.stderr || res.stdout || '').trim() };
  }
  return { installed: true, shortcut: (res.stdout || '').trim() };
}

function removeDesktopLauncher() {
  if (process.platform !== 'win32') return { skipped: true, reason: 'windows-only' };
  const ps = `
$wsh = New-Object -ComObject WScript.Shell
$desktopLnk = Join-Path ([Environment]::GetFolderPath('Desktop')) ${psQuote(DESKTOP_LAUNCHER_NAME)}
$startLnk = Join-Path ([Environment]::GetFolderPath('Programs')) ${psQuote(DESKTOP_LAUNCHER_NAME)}
$out = @()
if (Test-Path -LiteralPath $desktopLnk) {
  $sc = $wsh.CreateShortcut($desktopLnk)
  if ($sc.TargetPath -match 'wscript\.exe$' -and $sc.Arguments -match 'launch-antigravity\.vbs') {
    Remove-Item -LiteralPath $desktopLnk -Force
    $out += 'DESKTOP_REMOVED'
  } else { $out += 'DESKTOP_SKIPPED' }
}
if (Test-Path -LiteralPath $startLnk) {
  $sc = $wsh.CreateShortcut($startLnk)
  if ($sc.TargetPath -match 'wscript\.exe$' -and $sc.Arguments -match 'launch-antigravity\.vbs') {
    $exe = ${psQuote(path.join('D:', 'Antigravity', 'Antigravity.exe'))}
    if ($sc.Arguments -match '"([^"]*Antigravity\.exe)"\s*$') { $exe = $Matches[1] }
    $sc.TargetPath = $exe
    $sc.Arguments = ''
    $sc.WorkingDirectory = Split-Path $exe -Parent
    $sc.IconLocation = $exe + ',0'
    $sc.Save()
    $out += 'STARTMENU_RESTORED'
  } else { $out += 'STARTMENU_SKIPPED' }
}
Write-Output ($out -join ';')
`;
  const res = runCommand('powershell.exe', ['-NoProfile', '-Command', ps]);
  return { result: (res.stdout || '').trim(), error: (res.stderr || '').trim() || null };
}

function runCodexDoctor() {
  if (!fs.existsSync(CODEX_INSTALLER)) return null;
  const res = runCommand(process.execPath, ['--disable-warning=ExperimentalWarning', CODEX_INSTALLER, 'doctor'], {
    env: envWithLocalhostNoProxy()
  });
  const raw = (res.stdout || '').trim();
  const jsonStart = raw.indexOf('{');
  if (jsonStart === -1) return { rawOutput: raw, stderr: (res.stderr || '').trim() };
  try {
    return JSON.parse(raw.slice(jsonStart));
  } catch {
    return { rawOutput: raw, stderr: (res.stderr || '').trim() };
  }
}

function syncCodexConfig(profile, { allowDualI18n = false } = {}) {
  if (!fs.existsSync(CODEX_CONFIG_SRC)) {
    throw new Error(`Missing source config: ${CODEX_CONFIG_SRC}`);
  }
  const cfg = readJson(CODEX_CONFIG_SRC);
  if (profile.localization?.enabled && profile.dashboard?.enforceNoDualI18n && !allowDualI18n) {
    if (!cfg.modules) cfg.modules = {};
    if (cfg.modules.i18n) {
      warn('Conflict guard: forcing codex-theme modules.i18n = false because app.asar localization is enabled.');
    }
    cfg.modules.i18n = false;
  }
  fs.mkdirSync(CODEX_USER_DIR, { recursive: true });
  const targetConfig = path.join(CODEX_USER_DIR, 'config.json');
  writeJson(targetConfig, cfg);

  if (fs.existsSync(CUSTOM_CSS_SRC)) {
    fs.copyFileSync(CUSTOM_CSS_SRC, path.join(CODEX_USER_DIR, 'custom.css'));
  }
  if (fs.existsSync(CUSTOM_JS_SRC)) {
    fs.copyFileSync(CUSTOM_JS_SRC, path.join(CODEX_USER_DIR, 'custom.js'));
  }
  return { targetConfig, quotaStyle: cfg.quotaStyle, modules: cfg.modules };
}

function pullCodexConfig() {
  const deployedCfg = path.join(CODEX_USER_DIR, 'config.json');
  if (!fs.existsSync(deployedCfg)) {
    fail(`Deployed codex-theme config not found at ${deployedCfg}. Install dashboard first.`);
  }
  const cfg = readJson(deployedCfg);
  writeJson(CODEX_CONFIG_SRC, cfg);
  const deployedCss = path.join(CODEX_USER_DIR, 'custom.css');
  const deployedJs = path.join(CODEX_USER_DIR, 'custom.js');
  if (fs.existsSync(deployedCss)) fs.copyFileSync(deployedCss, CUSTOM_CSS_SRC);
  if (fs.existsSync(deployedJs)) fs.copyFileSync(deployedJs, CUSTOM_JS_SRC);
  log(`Pulled live config from ${CODEX_USER_DIR} -> ${CONFIG_DIR}`);
}

function installOrSyncDashboard(profile, { allowDualI18n = false } = {}) {
  const repo = profile.dashboard.repo;
  const ref = profile.dashboard.ref || 'main';
  const features = (profile.dashboard.features || ['metrics']).join(',');
  const cloneDir = path.join(CACHE_DIR, 'antigravity-codex-theme');

  fs.mkdirSync(CACHE_DIR, { recursive: true });
  if (fs.existsSync(cloneDir)) {
    fs.rmSync(cloneDir, { recursive: true, force: true });
  }

  log(`Sparse-cloning https://github.com/${repo}.git (ref=${ref})...`);
  const cloneArgs = ['clone', '--depth=1', '--filter=blob:none', '--sparse'];
  if (ref && ref !== 'main') {
    cloneArgs.push('--branch', ref);
  }
  cloneArgs.push(`https://github.com/${repo}.git`, cloneDir);
  const cloneRes = runCommand('git', cloneArgs);
  if (cloneRes.status !== 0) {
    throw new Error(`git clone failed: ${(cloneRes.stderr || cloneRes.stdout || '').trim()}`);
  }

  const sparseRes = runCommand('git', ['-C', cloneDir, 'sparse-checkout', 'set', 'core', 'user']);
  if (sparseRes.status !== 0) {
    throw new Error(`git sparse-checkout failed: ${(sparseRes.stderr || sparseRes.stdout || '').trim()}`);
  }

  const upstreamInstaller = path.join(cloneDir, 'install.mjs');
  log(`Running upstream installer (--only ${features})...`);
  const installRes = runCommand(process.execPath, [upstreamInstaller, 'install', '--only', features]);
  if (installRes.status !== 0) {
    throw new Error(`codex-theme install failed:\n${installRes.stdout}\n${installRes.stderr}`);
  }

  const synced = syncCodexConfig(profile, { allowDualI18n });
  log(`Synced personal config (quotaStyle=${synced.quotaStyle}, theme=${synced.modules?.theme}, i18n=${synced.modules?.i18n}, metrics=${synced.modules?.metrics}).`);

  const daemon = ensureWindowsCodexDaemonRunning({ forceRestartDetached: true });
  log(`Daemon status: ${JSON.stringify(daemon)}`);
  if (process.platform === 'win32') {
    log(`Desktop launcher: ${JSON.stringify(installDesktopLauncher(profile))}`);
  }
  return { synced, daemon };
}

async function applyLocalization(profile, agInfo, { dryRun = false, confirmMacosCodesign = false } = {}) {
  if (!agInfo.found || !agInfo.version) {
    warn('Cannot confirm local Antigravity installation or client version. Skipping localization without touching client.');
    return { status: 'skipped_unknown_local_version' };
  }

  log(`Checking ${profile.localization.repo} Releases for exact version ${agInfo.version}...`);
  const relInfo = await fetchMatchingLocalizationRelease(profile.localization.repo, agInfo.version);
  if (!relInfo.matched || !relInfo.matched.asar) {
    warn(
      `No exact matching localization Release for client v${agInfo.version} ` +
      `(latest upstream release: ${relInfo.latestTag || 'none'}). ` +
      'Stopping localization safely without closing client or overwriting files.'
    );
    return { status: 'skipped_version_mismatch', clientVersion: agInfo.version, latestTag: relInfo.latestTag };
  }

  const asset = relInfo.matched.asar;
  if (asset.sha256 && agInfo.asarSha256 === asset.sha256) {
    log(`Local app.asar already matches ${relInfo.matched.tag} (${asset.sha256}). Nothing to replace.`);
    return { status: 'already_up_to_date', tag: relInfo.matched.tag, sha256: asset.sha256 };
  }

  if (process.platform === 'darwin' && !confirmMacosCodesign) {
    warn(
      'macOS detected: replacing app.asar invalidates Google code signature and may cause macOS to report the app as damaged. ' +
      'To restore official signature later, reinstall the official Google Antigravity package. ' +
      'Re-run with --confirm-macos-codesign after confirming you understand this impact.'
    );
    return { status: 'awaiting_macos_confirmation', tag: relInfo.matched.tag };
  }

  if (dryRun) {
    log(`[dry-run] Would back up app.asar -> app.asar.bak, download ${relInfo.matched.tag}, verify SHA-256, and run detached patch script.`);
    return { status: 'dry_run_ready', tag: relInfo.matched.tag, asset };
  }

  // Ensure clean backup exists before patching
  if (!agInfo.backupExists) {
    fs.copyFileSync(agInfo.asarPath, agInfo.backupPath);
    log(`Created clean backup: ${agInfo.backupPath} (${agInfo.asarSize} bytes, sha256=${agInfo.asarSha256})`);
  } else {
    log(`Keeping existing clean backup: ${agInfo.backupPath} (${agInfo.backupSize} bytes)`);
  }

  const stagedPath = path.join(CACHE_DIR, `app.asar.${relInfo.matched.tag}`);
  log(`Downloading ${asset.downloadUrl} (${asset.size} bytes)...`);
  const dl = await downloadFileWithVerify(asset.downloadUrl, stagedPath, asset.size, asset.sha256);
  log(`Verified download: size=${dl.size}, sha256=${dl.sha256}`);

  const logFile = path.join(CACHE_DIR, 'apply-asar.log');
  const delaySeconds = profile.localization.restartDelaySeconds ?? 2;
  const withCdpFlag = Boolean(profile.dashboard?.enabled);

  if (process.platform === 'win32') {
    launchWindowsDetachedAsarTask({
      mode: 'patch',
      sourceAsar: stagedPath,
      targetAsar: agInfo.asarPath,
      backupAsar: agInfo.backupPath,
      appExe: agInfo.exePath,
      expectedSize: dl.size,
      expectedSha256: dl.sha256,
      expectedVersion: agInfo.version,
      delaySeconds,
      withCdpFlag,
      logFile
    });
  } else if (process.platform === 'darwin') {
    launchMacDetachedAsarScript({
      sourceAsar: stagedPath,
      targetAsar: agInfo.asarPath,
      backupAsar: agInfo.backupPath,
      appExe: agInfo.exePath,
      expectedSha256: dl.sha256,
      delaySeconds,
      logFile
    });
  }

  log(`Detached patch script launched (delay=${delaySeconds}s). Log: ${logFile}`);
  return { status: 'detached_patch_launched', tag: relInfo.matched.tag, logFile };
}

async function cmdDoctor() {
  const profile = loadProfile();
  const node = checkNodeVersion();
  const ag = detectAntigravity(profile);
  let localizationRelease = null;
  let localizationState = 'unknown';

  if (profile.localization?.enabled && ag.found && ag.version) {
    try {
      localizationRelease = await fetchMatchingLocalizationRelease(profile.localization.repo, ag.version);
      if (!localizationRelease.matched) {
        localizationState = 'no_matching_release';
      } else if (localizationRelease.matched.asar?.sha256 === ag.asarSha256) {
        localizationState = 'up_to_date';
      } else {
        localizationState = 'update_available';
      }
    } catch (err) {
      localizationRelease = { error: err.message };
      localizationState = 'check_failed';
    }
  }

  const codexDoctor = runCodexDoctor();
  const deployedCfgPath = path.join(CODEX_USER_DIR, 'config.json');
  const deployedCfg = fs.existsSync(deployedCfgPath) ? readJson(deployedCfgPath) : null;
  const dualI18nConflict = Boolean(
    profile.localization?.enabled &&
    localizationState === 'up_to_date' &&
    deployedCfg?.modules?.i18n === true
  );

  const report = {
    os: { platform: process.platform, release: os.release(), arch: os.arch() },
    node,
    antigravity: ag,
    localization: {
      enabled: Boolean(profile.localization?.enabled),
      repo: profile.localization?.repo,
      state: localizationState,
      latestTag: localizationRelease?.latestTag || null,
      matchedTag: localizationRelease?.matched?.tag || null,
      error: localizationRelease?.error || null
    },
    dashboard: {
      enabled: Boolean(profile.dashboard?.enabled),
      repo: profile.dashboard?.repo,
      installed: fs.existsSync(CODEX_INSTALLER),
      quotaStyle: deployedCfg?.quotaStyle || null,
      modules: deployedCfg?.modules || null,
      dualI18nConflict,
      codexDoctor: codexDoctor
        ? {
            ok: codexDoctor.ok,
            daemon: codexDoctor.daemon,
            coreIntegrity: codexDoctor.coreIntegrity,
            cdpStatus: codexDoctor.antigravity?.cdpStatus,
            liveWindow: codexDoctor.liveWindow
          }
        : null
    }
  };

  console.log(JSON.stringify(report, null, 2));
}

async function cmdInstall() {
  const profile = loadProfile();
  const node = checkNodeVersion();
  if (!node.ok) {
    fail(`Node.js >= 22.13.0 is required, found ${node.version}`);
  }

  const onlyCn = hasFlag('--only-cn');
  const onlyDashboard = hasFlag('--only-dashboard');
  const dryRun = hasFlag('--dry-run');
  const allowDualI18n = hasFlag('--allow-dual-i18n');
  const confirmMacosCodesign = hasFlag('--confirm-macos-codesign');

  const runDashboard = !onlyCn && Boolean(profile.dashboard?.enabled);
  const runLocalization = !onlyDashboard && Boolean(profile.localization?.enabled);

  // 1. Deploy dashboard first (non-disruptive, does not close Antigravity)
  if (runDashboard) {
    if (dryRun) {
      log(`[dry-run] Would sparse-clone ${profile.dashboard.repo} and install --only ${(profile.dashboard.features || ['metrics']).join(',')}`);
    } else {
      installOrSyncDashboard(profile, { allowDualI18n });
    }
  }

  // 2. Apply Chinese localization last (may detach-restart Antigravity with --remote-debugging-port=0)
  if (runLocalization) {
    const ag = detectAntigravity(profile);
    const res = await applyLocalization(profile, ag, { dryRun, confirmMacosCodesign });
    if (res.status === 'already_up_to_date' && runDashboard) {
      const doctor = runCodexDoctor();
      if (doctor?.antigravity?.cdpStatus === 'missing_opt_in_flag') {
        log('Note: Dashboard is deployed and daemon is running. Quit and reopen Antigravity once via shortcut to activate CDP.');
      }
    }
  }
}

async function cmdUpdate() {
  const profile = loadProfile();
  const onlyCn = hasFlag('--only-cn');
  const onlyDashboard = hasFlag('--only-dashboard');
  const checkOnly = hasFlag('--check');
  const allowDualI18n = hasFlag('--allow-dual-i18n');
  const confirmMacosCodesign = hasFlag('--confirm-macos-codesign');

  if (!onlyCn && profile.dashboard?.enabled) {
    if (!fs.existsSync(CODEX_INSTALLER)) {
      log('codex-theme not yet installed; run `node cli.mjs install --only-dashboard` first.');
    } else {
      const upArgs = [CODEX_INSTALLER, 'update'];
      if (checkOnly) upArgs.push('--check');
      log(`Running codex-theme ${checkOnly ? 'update --check' : 'update'}...`);
      const res = runCommand(process.execPath, upArgs);
      if (res.stdout) process.stdout.write(res.stdout);
      if (res.stderr) process.stderr.write(res.stderr);
      if (!checkOnly && res.status === 0) {
        syncCodexConfig(profile, { allowDualI18n });
        ensureWindowsCodexDaemonRunning({ forceRestartDetached: true });
        if (process.platform === 'win32') {
          log(`Desktop launcher: ${JSON.stringify(installDesktopLauncher(profile))}`);
        }
      }
    }
  }

  if (!onlyDashboard && profile.localization?.enabled) {
    const ag = detectAntigravity(profile);
    await applyLocalization(profile, ag, { dryRun: checkOnly, confirmMacosCodesign });
  }

  if (!checkOnly && process.platform === 'win32' && profile.dashboard?.enabled && fs.existsSync(CODEX_INSTALLER)) {
    log(`Launcher shortcuts: ${JSON.stringify(installDesktopLauncher(profile))}`);
  }
}

async function cmdRestore() {
  const profile = loadProfile();
  const onlyCn = hasFlag('--only-cn');
  const onlyDashboard = hasFlag('--only-dashboard');

  if (!onlyCn && process.platform === 'win32') {
    log(`Desktop launcher: ${JSON.stringify(removeDesktopLauncher())}`);
  }

  if (!onlyCn && fs.existsSync(CODEX_INSTALLER)) {
    log('Uninstalling antigravity-codex-theme...');
    const res = runCommand(process.execPath, [CODEX_INSTALLER, 'uninstall']);
    if (res.stdout) process.stdout.write(res.stdout);
    if (res.stderr) process.stderr.write(res.stderr);
  }

  if (!onlyDashboard) {
    const ag = detectAntigravity(profile);
    if (!ag.found) {
      fail('Antigravity installation not found.');
    }
    if (!ag.backupExists) {
      fail(`Clean backup not found at ${ag.backupPath}`);
    }
    const logFile = path.join(CACHE_DIR, 'restore-asar.log');
    if (process.platform === 'win32') {
      launchWindowsDetachedAsarTask({
        mode: 'restore',
        sourceAsar: ag.backupPath,
        targetAsar: ag.asarPath,
        backupAsar: ag.backupPath,
        appExe: ag.exePath,
        expectedSize: ag.backupSize,
        expectedSha256: ag.backupSha256,
        delaySeconds: 2,
        withCdpFlag: false,
        logFile
      });
    } else if (process.platform === 'darwin') {
      launchMacDetachedAsarScript({
        sourceAsar: ag.backupPath,
        targetAsar: ag.asarPath,
        backupAsar: ag.backupPath,
        appExe: ag.exePath,
        expectedSha256: ag.backupSha256,
        delaySeconds: 2,
        logFile
      });
    }
    log(`Detached restore script launched. Log: ${logFile}`);
  }
}

function showHelp() {
  console.log(`antigravity-kit - Personal orchestrator for Antigravity Chinese Localization + Codex Quota Dashboard

Usage:
  node cli.mjs doctor                         Inspect OS, client version, patch status, daemon & CDP
  node cli.mjs install [options]              Install both layers cleanly (skips localization if version mismatches)
  node cli.mjs update [--check] [options]     Check or update both upstreams independently
  node cli.mjs sync-config                    Push repo config/codex-theme.json to live user/ (hot-reload)
  node cli.mjs pull-config                    Pull live user/config.json back into repo config/
  node cli.mjs restore [options]              Restore original app.asar.bak and/or uninstall codex-theme
  node cli.mjs install-launcher               (Windows) Create Desktop shortcut that starts the dashboard daemon, then Antigravity
  node cli.mjs remove-launcher                (Windows) Remove that Desktop shortcut

Options:
  --only-cn                                   Operate on Antigravity-Chinese-Localization only
  --only-dashboard                            Operate on antigravity-codex-theme only
  --dry-run                                   Preview actions without modifying files
  --allow-dual-i18n                           Disable the conflict guard that forces codex-theme i18n=false
  --confirm-macos-codesign                    Required on macOS before replacing app.asar
`);
}

try {
  if (command === 'doctor' || command === 'status') {
    await cmdDoctor();
  } else if (command === 'install') {
    await cmdInstall();
  } else if (command === 'update') {
    await cmdUpdate();
  } else if (command === 'sync-config') {
    const profile = loadProfile();
    const res = syncCodexConfig(profile, { allowDualI18n: hasFlag('--allow-dual-i18n') });
    log(`Config synced -> ${res.targetConfig}`);
  } else if (command === 'pull-config') {
    pullCodexConfig();
  } else if (command === 'restore') {
    await cmdRestore();
  } else if (command === 'install-launcher') {
    const res = installDesktopLauncher(loadProfile());
    log(`Desktop launcher: ${JSON.stringify(res)}`);
    if (!res.installed) process.exitCode = 1;
  } else if (command === 'remove-launcher') {
    log(`Desktop launcher: ${JSON.stringify(removeDesktopLauncher())}`);
  } else {
    showHelp();
  }
} catch (err) {
  fail(err?.message || String(err));
}
