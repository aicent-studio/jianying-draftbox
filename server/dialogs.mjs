import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

let cachedIsDefaultDesktop = null;

/**
 * 检测当前进程是否运行在用户可见的真实 Windows 桌面 (WinSta0\Default)。
 * 在隔离任务桌面（如 exebox-*）下调用系统模态弹窗会不可见且永久阻塞，必须快速降级。
 */
export function isInteractiveDefaultDesktop() {
  if (cachedIsDefaultDesktop !== null) return cachedIsDefaultDesktop;
  if (process.platform !== 'win32') {
    cachedIsDefaultDesktop = false;
    return false;
  }
  try {
    const ps = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class JyDeskCheck {
    [DllImport("user32.dll")] public static extern IntPtr GetThreadDesktop(uint tid);
    [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    public static extern bool GetUserObjectInformation(IntPtr h, int idx, byte[] buf, int len, out int needed);
    public static string Name() {
        int n = 0; IntPtr h = GetThreadDesktop(GetCurrentThreadId());
        GetUserObjectInformation(h, 2, null, 0, out n);
        if (n <= 0) return "";
        byte[] b = new byte[n];
        GetUserObjectInformation(h, 2, b, b.Length, out n);
        return Encoding.Unicode.GetString(b).TrimEnd('\\0');
    }
}
"@
[JyDeskCheck]::Name()
`;
    const encoded = Buffer.from(ps, 'utf16le').toString('base64');
    const out = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
      { windowsHide: true, timeout: 4000, encoding: 'utf8' }
    ).trim();
    cachedIsDefaultDesktop = out.toLowerCase() === 'default';
  } catch {
    cachedIsDefaultDesktop = false;
  }
  return cachedIsDefaultDesktop;
}

function encodePsUtf8(str = '') {
  return Buffer.from(String(str), 'utf8').toString('base64');
}

function runPowerShell(script, { sta = false, timeoutMs = 300000 } = {}) {
  return new Promise((resolve, reject) => {
    const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass'];
    if (sta) args.push('-STA');
    const encodedCommand = Buffer.from(script, 'utf16le').toString('base64');
    args.push('-EncodedCommand', encodedCommand);

    const child = spawn('powershell.exe', args, {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try { child.kill(); } catch {}
        reject(new Error('PowerShell 操作超时'));
      }
    }, timeoutMs);

    child.stdout.on('data', (chunk) => { stdout += chunk.toString('utf8'); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8'); });

    child.on('error', (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(err);
      }
    });

    child.on('close', (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ code, stdout: stdout.trim(), stderr: stderr.trim() });
      }
    });
  });
}

function psDecodeHelper() {
  return `
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
function Decode-B64([string]$b64) {
  if ([string]::IsNullOrEmpty($b64)) { return "" }
  return [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($b64))
}
function Emit-Json($obj) {
  $json = $obj | ConvertTo-Json -Compress -Depth 6
  [Console]::Out.WriteLine([System.Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($json)))
}
`;
}

function parseEmittedJson(stdout) {
  const lines = stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) throw new Error('对话框未返回有效结果');
  const last = lines[lines.length - 1];
  const raw = Buffer.from(last, 'base64').toString('utf8');
  return JSON.parse(raw);
}

function createTopMostHelperPs() {
  return `
$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.StartPosition = [System.Windows.Forms.FormStartPosition]::Manual
$owner.Location = New-Object System.Drawing.Point(-32000, -32000)
$owner.ShowInTaskbar = $false
$owner.Size = New-Object System.Drawing.Size(1, 1)
$owner.Show()
$owner.Activate()
`;
}

/**
 * 原生 Windows 文件夹选择框（取消时严格返回 { cancelled: true, path: null }）
 */
export async function pickFolderDialog({ title = '选择文件夹', initialDir = '' } = {}) {
  if (!isInteractiveDefaultDesktop()) {
    return { cancelled: false, fallbackNeeded: true, path: null };
  }
  const safeInit = initialDir && fs.existsSync(initialDir) ? initialDir : '';
  const script = `
${psDecodeHelper()}
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Application]::EnableVisualStyles()
${createTopMostHelperPs()}

$dlg = New-Object System.Windows.Forms.FolderBrowserDialog
$dlg.Description = Decode-B64 "${encodePsUtf8(title)}"
$dlg.UseDescriptionForTitle = $true
$dlg.ShowNewFolderButton = $true
$init = Decode-B64 "${encodePsUtf8(safeInit)}"
if ($init -and (Test-Path -LiteralPath $init)) {
  $dlg.SelectedPath = $init
}
$res = $dlg.ShowDialog($owner)
$owner.Dispose()
if ($res -eq [System.Windows.Forms.DialogResult]::OK -and $dlg.SelectedPath) {
  Emit-Json @{ cancelled = $false; path = $dlg.SelectedPath }
} else {
  Emit-Json @{ cancelled = $true; path = $null }
}
`;
  const { stdout, stderr, code } = await runPowerShell(script, { sta: true });
  if (code !== 0 && !stdout) {
    throw new Error(stderr || '无法打开文件夹选择弹窗');
  }
  return parseEmittedJson(stdout);
}

/**
 * 原生 Windows「另存为」ZIP 弹窗（取消时严格返回 { cancelled: true, path: null }）
 */
export async function saveZipDialog({ title = '保存剪映工程包', defaultName = '剪映工程包.zip', initialDir = '' } = {}) {
  if (!isInteractiveDefaultDesktop()) {
    return { cancelled: false, fallbackNeeded: true, path: null };
  }
  const safeInit = initialDir && fs.existsSync(initialDir) ? initialDir : '';
  const script = `
${psDecodeHelper()}
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Application]::EnableVisualStyles()
${createTopMostHelperPs()}

$dlg = New-Object System.Windows.Forms.SaveFileDialog
$dlg.Title = Decode-B64 "${encodePsUtf8(title)}"
$dlg.Filter = "ZIP 工程包 (*.zip)|*.zip|所有文件 (*.*)|*.*"
$dlg.DefaultExt = "zip"
$dlg.AddExtension = $true
$dlg.OverwritePrompt = $true
$dlg.FileName = Decode-B64 "${encodePsUtf8(defaultName)}"
$init = Decode-B64 "${encodePsUtf8(safeInit)}"
if ($init -and (Test-Path -LiteralPath $init)) {
  $dlg.InitialDirectory = $init
}
$res = $dlg.ShowDialog($owner)
$owner.Dispose()
if ($res -eq [System.Windows.Forms.DialogResult]::OK -and $dlg.FileName) {
  Emit-Json @{ cancelled = $false; path = $dlg.FileName }
} else {
  Emit-Json @{ cancelled = $true; path = $null }
}
`;
  const { stdout, stderr, code } = await runPowerShell(script, { sta: true });
  if (code !== 0 && !stdout) {
    throw new Error(stderr || '无法打开另存为弹窗');
  }
  return parseEmittedJson(stdout);
}

/**
 * 原生 Windows 选择单个 ZIP 文件弹窗
 */
export async function openZipDialog({ title = '选择剪映工程包 (.zip)', initialDir = '' } = {}) {
  if (!isInteractiveDefaultDesktop()) {
    return { cancelled: false, fallbackNeeded: true, path: null };
  }
  const safeInit = initialDir && fs.existsSync(initialDir) ? initialDir : '';
  const script = `
${psDecodeHelper()}
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Application]::EnableVisualStyles()
${createTopMostHelperPs()}

$dlg = New-Object System.Windows.Forms.OpenFileDialog
$dlg.Title = Decode-B64 "${encodePsUtf8(title)}"
$dlg.Filter = "ZIP 工程包 (*.zip)|*.zip|所有文件 (*.*)|*.*"
$dlg.CheckFileExists = $true
$dlg.Multiselect = $false
$init = Decode-B64 "${encodePsUtf8(safeInit)}"
if ($init -and (Test-Path -LiteralPath $init)) {
  $dlg.InitialDirectory = $init
}
$res = $dlg.ShowDialog($owner)
$owner.Dispose()
if ($res -eq [System.Windows.Forms.DialogResult]::OK -and $dlg.FileName) {
  Emit-Json @{ cancelled = $false; path = $dlg.FileName }
} else {
  Emit-Json @{ cancelled = $true; path = $null }
}
`;
  const { stdout, stderr, code } = await runPowerShell(script, { sta: true });
  if (code !== 0 && !stdout) {
    throw new Error(stderr || '无法打开文件选择弹窗');
  }
  return parseEmittedJson(stdout);
}

/**
 * 原生 Windows 多选素材文件弹窗
 */
export async function openMediaFilesDialog({ title = '选择要补充的素材文件', initialDir = '' } = {}) {
  if (!isInteractiveDefaultDesktop()) {
    return { cancelled: false, fallbackNeeded: true, paths: [] };
  }
  const safeInit = initialDir && fs.existsSync(initialDir) ? initialDir : '';
  const script = `
${psDecodeHelper()}
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Application]::EnableVisualStyles()
${createTopMostHelperPs()}

$dlg = New-Object System.Windows.Forms.OpenFileDialog
$dlg.Title = Decode-B64 "${encodePsUtf8(title)}"
$dlg.Filter = "音视频与图片素材|*.mp4;*.mov;*.mkv;*.avi;*.webm;*.mp3;*.wav;*.m4a;*.aac;*.flac;*.ogg;*.png;*.jpg;*.jpeg;*.webp;*.gif;*.bmp;*.srt;*.ass;*.ttf;*.otf|所有文件 (*.*)|*.*"
$dlg.CheckFileExists = $true
$dlg.Multiselect = $true
$init = Decode-B64 "${encodePsUtf8(safeInit)}"
if ($init -and (Test-Path -LiteralPath $init)) {
  $dlg.InitialDirectory = $init
}
$res = $dlg.ShowDialog($owner)
$owner.Dispose()
if ($res -eq [System.Windows.Forms.DialogResult]::OK -and $dlg.FileNames.Length -gt 0) {
  Emit-Json @{ cancelled = $false; paths = @($dlg.FileNames) }
} else {
  Emit-Json @{ cancelled = $true; paths = @() }
}
`;
  const { stdout, stderr, code } = await runPowerShell(script, { sta: true });
  if (code !== 0 && !stdout) {
    throw new Error(stderr || '无法打开素材选择弹窗');
  }
  return parseEmittedJson(stdout);
}

/**
 * 在 Windows 资源管理器中打开文件夹或定位文件
 */
export function revealInExplorer(targetPath) {
  const resolved = path.resolve(targetPath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`路径不存在: ${resolved}`);
  }
  const stat = fs.statSync(resolved);
  if (stat.isDirectory()) {
    spawn('explorer.exe', [resolved], { detached: true, stdio: 'ignore', windowsHide: false }).unref();
  } else {
    spawn('explorer.exe', [`/select,${resolved}`], { detached: true, stdio: 'ignore', windowsHide: false }).unref();
  }
}

/**
 * 写入 Windows 系统剪贴板（UTF-8 无损）
 */
export async function writeClipboard(text) {
  const script = `
${psDecodeHelper()}
$val = Decode-B64 "${encodePsUtf8(text)}"
Set-Clipboard -Value $val
Emit-Json @{ ok = $true }
`;
  const { stdout, stderr, code } = await runPowerShell(script, { sta: true, timeoutMs: 10000 });
  if (code !== 0 && !stdout) {
    throw new Error(stderr || '写入系统剪贴板失败');
  }
  return parseEmittedJson(stdout);
}

/**
 * 安装用户级字体到当前 Windows 账户（无需管理员权限）
 */
export async function installUserFont(fontFilePath) {
  const resolved = path.resolve(fontFilePath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`字体文件不存在: ${resolved}`);
  }
  const script = `
${psDecodeHelper()}
$src = Decode-B64 "${encodePsUtf8(resolved)}"
$fontsDir = Join-Path $env:LOCALAPPDATA "Microsoft\\Windows\\Fonts"
if (-not (Test-Path -LiteralPath $fontsDir)) {
  New-Item -ItemType Directory -Path $fontsDir -Force | Out-Null
}
$fileName = [System.IO.Path]::GetFileName($src)
$dst = Join-Path $fontsDir $fileName
Copy-Item -LiteralPath $src -Destination $dst -Force
$baseName = [System.IO.Path]::GetFileNameWithoutExtension($fileName)
$ext = [System.IO.Path]::GetExtension($fileName).ToLowerInvariant()
$suffix = if ($ext -eq ".otf") { " (OpenType)" } else { " (TrueType)" }
$regPath = "HKCU:\\Software\\Microsoft\\Windows NT\\CurrentVersion\\Fonts"
if (-not (Test-Path $regPath)) {
  New-Item -Path $regPath -Force | Out-Null
}
Set-ItemProperty -Path $regPath -Name ($baseName + $suffix) -Value $dst
Emit-Json @{ ok = $true; installedPath = $dst }
`;
  const { stdout, stderr, code } = await runPowerShell(script, { timeoutMs: 15000 });
  if (code !== 0 && !stdout) {
    throw new Error(stderr || '字体安装失败');
  }
  return parseEmittedJson(stdout);
}
