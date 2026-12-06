import { execFile } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

/**
 * 跳过系统/程序/开发/AI模型缓存等几乎不可能存放剪辑个人素材的目录，大幅提速
 */
const SKIP_DIR_NAMES = new Set([
  '$recycle.bin',
  '$windows.~bt',
  '$windows.~ws',
  'system volume information',
  'windows',
  'windows.old',
  'program files',
  'program files (x86)',
  'programdata',
  'appdata',
  'recovery',
  'perflogs',
  'msocache',
  'config.msi',
  'node_modules',
  '.git',
  '.svn',
  '.hg',
  '.venv',
  'venv',
  '__pycache__',
  '.cache',
  '.npm',
  '.pnpm-store',
  '.cargo',
  '.rustup',
  '.vscode',
  '.gemini',
  'comfyui',
  '运行环境',
  'models',
  'checkpoints',
  'loras',
  'clip',
  'vae',
  'controlnet',
  'steamlibrary',
  'epic games',
  'riot games',
  'tencent games',
  'wegameapps',
]);

let cachedFixedDrives = null;
let cachedDrivesAt = 0;

// 内存命中缓存：filenameLower -> { path, verifiedAt }
const hitCache = new Map();

function runPowerShellSyncFree(args, timeoutMs = 8000) {
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', ...args], {
      windowsHide: true,
      timeout: timeoutMs,
      maxBuffer: 4 * 1024 * 1024,
    }, (err, stdout) => {
      if (err) return resolve('');
      resolve(String(stdout || '').trim());
    });
  });
}

/**
 * 获取本机所有固定本地磁盘（DriveType=3，排除网络盘/光驱防卡顿）
 */
export async function getFixedLocalDrives() {
  const now = Date.now();
  if (cachedFixedDrives && now - cachedDrivesAt < 60_000) {
    return cachedFixedDrives;
  }

  const out = await runPowerShellSyncFree([
    '-Command',
    'Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3" | Select-Object -ExpandProperty DeviceID',
  ], 4000);

  let drives = out
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => /^[A-Za-z]:$/.test(s))
    .map((s) => `${s.toUpperCase()}\\`);

  if (!drives.length) {
    // 兜底探测常见盘符
    drives = ['C', 'D', 'E', 'F', 'G', 'H']
      .map((l) => `${l}:\\`)
      .filter((d) => {
        try { return fs.existsSync(d); } catch { return false; }
      });
  }

  cachedFixedDrives = drives;
  cachedDrivesAt = now;
  return drives;
}

/**
 * 同步获取盘符列表（已缓存则 0ms；未缓存快速探测常见本地盘）
 */
export function getFixedLocalDrivesFastSync() {
  if (cachedFixedDrives) return cachedFixedDrives;
  const fallback = [];
  for (const l of ['C', 'D', 'E', 'F', 'G', 'H']) {
    const root = `${l}:\\`;
    try {
      if (fs.existsSync(root)) fallback.push(root);
    } catch {
      // ignore
    }
  }
  return fallback;
}

function shouldSkipDir(dirName) {
  const lower = dirName.toLowerCase();
  return SKIP_DIR_NAMES.has(lower) || lower.startsWith('.') || lower.startsWith('$');
}

/**
 * Tier 2A：如果本机安装了 Everything 的命令行客户端 es.exe，直接毫秒级查全盘
 */
async function queryEverythingCli(fileNames) {
  const results = new Map();
  if (!fileNames.length) return results;

  const esCandidates = [
    'C:\\Program Files\\Everything\\es.exe',
    'C:\\Program Files (x86)\\Everything\\es.exe',
    'es.exe',
  ];
  let esBin = '';
  for (const c of esCandidates) {
    if (c === 'es.exe' || fs.existsSync(c)) {
      esBin = c;
      break;
    }
  }
  if (!esBin) return results;

  await Promise.all(
    fileNames.map(
      (fn) =>
        new Promise((resolve) => {
          execFile(
            esBin,
            ['-n', '5', `exact:"${fn}"`],
            { windowsHide: true, timeout: 2500 },
            (err, stdout) => {
              if (!err && stdout) {
                const lines = stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
                const hit = lines.find((p) => {
                  try { return fs.existsSync(p) && fs.statSync(p).isFile(); } catch { return false; }
                });
                if (hit) results.set(fn.toLowerCase(), { path: hit, label: 'Everything 秒搜' });
              }
              resolve();
            }
          );
        })
    )
  );
  return results;
}

/**
 * Tier 2B：通过 Voidtools 官方 Everything WM_COPYDATA IPC 查询（无需 es.exe）
 * 注：在桌面交互会话运行（及未来 Tauri 桌面版）时生效；若 Everything 未运行或权限隔离则静默跳过
 */
async function queryEverythingIpc(fileNames) {
  const results = new Map();
  if (!fileNames.length) return results;

  const encodedList = Buffer.from(JSON.stringify(fileNames), 'utf8').toString('base64');
  const psScript = `
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$names = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String("${encodedList}")) | ConvertFrom-Json
$code = @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;
public class JyEvIpc : NativeWindow {
    const int WM_COPYDATA = 0x004A;
    [StructLayout(LayoutKind.Sequential)] struct COPYDATASTRUCT { public IntPtr dwData; public int cbData; public IntPtr lpData; }
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindow(string cls, string title);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr hWnd, uint Msg, IntPtr wParam, ref COPYDATASTRUCT lParam);
    public List<string> Hits = new List<string>();
    public bool Done = false;
    protected override void WndProc(ref Message m) {
        if (m.Msg == WM_COPYDATA) {
            var cds = (COPYDATASTRUCT)Marshal.PtrToStructure(m.LParam, typeof(COPYDATASTRUCT));
            if (cds.cbData >= 20) {
                int num = Marshal.ReadInt32(cds.lpData, 4);
                for (int i = 0; i < num && i < 10; i++) {
                    int off = Marshal.ReadInt32(cds.lpData, 20 + i * 8 + 4);
                    if (off > 0 && off + 4 < cds.cbData) {
                        int len = Marshal.ReadInt32(cds.lpData, off);
                        if (len > 0 && off + 4 + len * 2 <= cds.cbData) {
                            Hits.Add(Marshal.PtrToStringUni(new IntPtr(cds.lpData.ToInt64() + off + 4), len));
                        }
                    }
                }
            }
            Done = true;
            m.Result = (IntPtr)1;
            return;
        }
        base.WndProc(ref m);
    }
    public static string[] Search(string q) {
        IntPtr h = FindWindow("EVERYTHING_TASKBAR_NOTIFICATION", null);
        if (h == IntPtr.Zero) h = FindWindow("EVERYTHING_TASKBAR_NOTIFICATION_(1.5a)", null);
        if (h == IntPtr.Zero) return new string[0];
        var w = new JyEvIpc();
        w.CreateHandle(new CreateParams());
        try {
            byte[] sb = Encoding.Unicode.GetBytes(q + "\0");
            byte[] buf = new byte[28 + sb.Length];
            BitConverter.GetBytes((uint)w.Handle.ToInt64()).CopyTo(buf, 0);
            BitConverter.GetBytes((uint)1).CopyTo(buf, 4);
            BitConverter.GetBytes((uint)0).CopyTo(buf, 8);
            BitConverter.GetBytes((uint)0).CopyTo(buf, 12);
            BitConverter.GetBytes((uint)5).CopyTo(buf, 16);
            BitConverter.GetBytes((uint)4).CopyTo(buf, 20);
            BitConverter.GetBytes((uint)1).CopyTo(buf, 24);
            sb.CopyTo(buf, 28);
            IntPtr p = Marshal.AllocHGlobal(buf.Length);
            try {
                Marshal.Copy(buf, 0, p, buf.Length);
                var cds = new COPYDATASTRUCT { dwData = (IntPtr)18, cbData = buf.Length, lpData = p };
                SendMessage(h, WM_COPYDATA, w.Handle, ref cds);
                for (int i = 0; i < 30 && !w.Done; i++) { Application.DoEvents(); System.Threading.Thread.Sleep(5); }
            } finally { Marshal.FreeHGlobal(p); }
            return w.Hits.ToArray();
        } finally { w.DestroyHandle(); }
    }
}
"@
Add-Type -TypeDefinition $code -ReferencedAssemblies System.Windows.Forms
$out = @{}
foreach ($n in $names) {
    $hits = [JyEvIpc]::Search('exact:"' + $n + '"')
    if ($hits.Length -gt 0) { $out[$n] = $hits[0] }
}
$json = $out | ConvertTo-Json -Compress
[Console]::Out.WriteLine([System.Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($json)))
`;

  const encodedCmd = Buffer.from(psScript, 'utf16le').toString('base64');
  const out = await runPowerShellSyncFree(['-STA', '-EncodedCommand', encodedCmd], 5000);
  if (!out) return results;
  try {
    const last = out.split(/\r?\n/).filter(Boolean).pop();
    const parsed = JSON.parse(Buffer.from(last, 'base64').toString('utf8'));
    if (parsed && typeof parsed === 'object') {
      for (const [name, fullPath] of Object.entries(parsed)) {
        if (fullPath && fs.existsSync(fullPath)) {
          results.set(name.toLowerCase(), { path: fullPath, label: 'Everything 秒搜' });
        }
      }
    }
  } catch {
    // ignore IPC errors silently
  }
  return results;
}

/**
 * Tier 2C：Windows 自带 SystemIndex 索引查询（免装第三方软件，毫秒级查已索引目录）
 */
async function queryWindowsSearchIndex(fileNames) {
  const results = new Map();
  if (!fileNames.length) return results;

  const encodedList = Buffer.from(JSON.stringify(fileNames), 'utf8').toString('base64');
  const psScript = `
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$names = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String("${encodedList}")) | ConvertFrom-Json
$out = @{}
try {
    $conn = New-Object -ComObject ADODB.Connection
    $conn.Open("Provider=Search.CollatorDSO;Extended Properties='Application=Windows';")
    foreach ($n in $names) {
        $safe = $n.Replace("'", "''")
        $rs = $conn.Execute("SELECT TOP 5 System.ItemPathDisplay FROM SystemIndex WHERE System.FileName = '$safe'")
        while (-not $rs.EOF) {
            $p = [string]$rs.Fields.Item(0).Value
            if ($p -and (Test-Path -LiteralPath $p -PathType Leaf)) {
                $out[$n] = $p
                break
            }
            $rs.MoveNext()
        }
        $rs.Close()
    }
    $conn.Close()
} catch {}
$json = $out | ConvertTo-Json -Compress
[Console]::Out.WriteLine([System.Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($json)))
`;

  const encodedCmd = Buffer.from(psScript, 'utf16le').toString('base64');
  const out = await runPowerShellSyncFree(['-EncodedCommand', encodedCmd], 5000);
  if (!out) return results;
  try {
    const last = out.split(/\r?\n/).filter(Boolean).pop();
    const parsed = JSON.parse(Buffer.from(last, 'base64').toString('utf8'));
    if (parsed && typeof parsed === 'object') {
      for (const [name, fullPath] of Object.entries(parsed)) {
        if (fullPath && fs.existsSync(fullPath)) {
          results.set(name.toLowerCase(), { path: fullPath, label: '系统索引命中' });
        }
      }
    }
  } catch {
    // ignore WSearch errors silently
  }
  return results;
}

/**
 * 异步并发有限深度目录搜索（支持一次搜多个目标文件名，全部命中立即提前结束！）
 */
async function scanDirsForTargets(rootSpecs, targetSetLower, { maxDirs = 4000, concurrency = 12, timeoutMs = 1500 } = {}) {
  const hits = new Map();
  if (!targetSetLower.size) return hits;

  const remaining = new Set(targetSetLower);
  const visited = new Set();
  const queue = [];

  for (const spec of rootSpecs) {
    if (!spec?.dir) continue;
    const norm = path.resolve(spec.dir);
    const key = norm.toLowerCase();
    if (visited.has(key)) continue;
    visited.add(key);
    queue.push({ dir: norm, depth: 0, maxDepth: spec.maxDepth ?? 2, label: spec.label || '全盘自动匹配' });
  }

  let dirsScanned = 0;
  const deadline = Date.now() + timeoutMs;

  async function worker() {
    while (queue.length > 0 && remaining.size > 0 && dirsScanned < maxDirs && Date.now() < deadline) {
      const item = queue.shift();
      if (!item) break;
      dirsScanned += 1;

      let entries;
      try {
        entries = await fsp.readdir(item.dir, { withFileTypes: true });
      } catch {
        continue;
      }

      for (const entry of entries) {
        if (entry.isFile()) {
          const lower = entry.name.toLowerCase();
          if (remaining.has(lower)) {
            const fullPath = path.join(item.dir, entry.name);
            hits.set(lower, { path: fullPath, label: item.label });
            hitCache.set(lower, { path: fullPath, verifiedAt: Date.now() });
            remaining.delete(lower);
            if (remaining.size === 0) return;
          }
        } else if (entry.isDirectory() && item.depth < item.maxDepth) {
          if (shouldSkipDir(entry.name)) continue;
          const nextDir = path.join(item.dir, entry.name);
          const key = nextDir.toLowerCase();
          if (!visited.has(key)) {
            visited.add(key);
            queue.push({ dir: nextDir, depth: item.depth + 1, maxDepth: item.maxDepth, label: item.label });
          }
        }
      }
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, Math.max(1, queue.length)) }, () => worker());
  await Promise.all(workers);
  return hits;
}

/**
 * 快速自动定位（打开草稿时自动触发，总耗时控制在 ~200–400ms 内）：
 * 命中优先级：内存缓存 -> 草稿邻近/父级目录 -> 常用用户目录 -> 全盘固定盘符浅层(depth 2) -> Everything / Windows 索引
 */
export async function fastLocateMediaFiles(missingFileNames, { discoveredDirs = [], extraSearchDirs = [] } = {}) {
  const hits = new Map();
  const remaining = new Set(missingFileNames.map((n) => n.toLowerCase()));
  const origByLower = new Map(missingFileNames.map((n) => [n.toLowerCase(), n]));

  // 0. Check in-memory verified cache
  for (const lower of Array.from(remaining)) {
    const cached = hitCache.get(lower);
    if (cached && fs.existsSync(cached.path)) {
      hits.set(lower, { path: cached.path, label: '全盘自动匹配' });
      remaining.delete(lower);
    }
  }
  if (!remaining.size) return hits;

  // 1. Build priority shallow scan roots (user added + discovered dirs + parent dirs + standard user dirs + ALL fixed drives!)
  const rootSpecs = [];
  for (const d of extraSearchDirs) {
    rootSpecs.push({ dir: d, maxDepth: 3, label: '指定目录匹配' });
  }
  for (const d of discoveredDirs) {
    rootSpecs.push({ dir: d, maxDepth: 2, label: '同目录自动匹配' });
    const parent = path.dirname(d);
    if (parent && parent !== d && parent.length > 3) {
      rootSpecs.push({ dir: parent, maxDepth: 2, label: '上级目录匹配' });
    }
  }

  const home = os.homedir();
  for (const sub of ['Videos', 'Music', 'Downloads', 'Desktop', 'Documents', 'Pictures']) {
    rootSpecs.push({ dir: path.join(home, sub), maxDepth: 2, label: '常用目录匹配' });
  }

  const drives = await getFixedLocalDrives();
  for (const drv of drives) {
    // 非 C 盘根目录及常见二级目录（实测 5 块硬盘仅 ~150ms，立刻命中 D:\Warm Lounge Groove.mp3）
    const isSystemDrive = drv.toUpperCase() === 'C:\\';
    rootSpecs.push({
      dir: drv,
      maxDepth: isSystemDrive ? 1 : 2,
      label: `本地磁盘(${drv.slice(0, 2)})匹配`,
    });
  }

  const shallowHits = await scanDirsForTargets(rootSpecs, remaining, {
    maxDirs: 1800,
    concurrency: 16,
    timeoutMs: 900,
  });

  for (const [k, v] of shallowHits.entries()) {
    hits.set(k, v);
    remaining.delete(k);
  }
  if (!remaining.size) return hits;

  // 2. If anything still missing, query Everything (CLI/IPC) + Windows Search Index in parallel
  const stillMissingNames = Array.from(remaining).map((l) => origByLower.get(l) || l);
  const [esHits, ipcHits, wsHits] = await Promise.all([
    queryEverythingCli(stillMissingNames),
    queryEverythingIpc(stillMissingNames),
    queryWindowsSearchIndex(stillMissingNames),
  ]);

  for (const map of [esHits, ipcHits, wsHits]) {
    for (const [k, v] of map.entries()) {
      if (remaining.has(k)) {
        hits.set(k, v);
        hitCache.set(k, { path: v.path, verifiedAt: Date.now() });
        remaining.delete(k);
      }
    }
  }

  return hits;
}

/**
 * 一键全盘深度查找（用户点击「全盘搜一搜」时触发）：
 * 依次尝试 Everything + Windows 索引 + 全本地固定磁盘深度并发遍历（最多 7 层、跳过系统/模型/开发目录）
 */
export async function deepSearchLocalPC(missingFileNames) {
  const startedAt = Date.now();
  const hits = new Map();
  const remaining = new Set(missingFileNames.map((n) => n.toLowerCase()));
  const origByLower = new Map(missingFileNames.map((n) => [n.toLowerCase(), n]));

  if (!remaining.size) {
    return { hits, elapsedMs: 0, drivesScanned: [] };
  }

  // First try Everything CLI/IPC + Windows Search Index
  const queryList = Array.from(remaining).map((l) => origByLower.get(l) || l);
  const [esHits, ipcHits, wsHits] = await Promise.all([
    queryEverythingCli(queryList),
    queryEverythingIpc(queryList),
    queryWindowsSearchIndex(queryList),
  ]);

  for (const map of [esHits, ipcHits, wsHits]) {
    for (const [k, v] of map.entries()) {
      if (remaining.has(k)) {
        hits.set(k, v);
        hitCache.set(k, { path: v.path, verifiedAt: Date.now() });
        remaining.delete(k);
      }
    }
  }

  const drives = await getFixedLocalDrives();
  if (remaining.size > 0) {
    const home = os.homedir();
    const specs = [
      { dir: path.join(home, 'Desktop'), maxDepth: 6, label: '全盘深搜命中' },
      { dir: path.join(home, 'Documents'), maxDepth: 6, label: '全盘深搜命中' },
      { dir: path.join(home, 'Downloads'), maxDepth: 6, label: '全盘深搜命中' },
      { dir: path.join(home, 'Videos'), maxDepth: 6, label: '全盘深搜命中' },
      { dir: path.join(home, 'Music'), maxDepth: 6, label: '全盘深搜命中' },
      { dir: path.join(home, 'Pictures'), maxDepth: 6, label: '全盘深搜命中' },
    ];
    for (const drv of drives) {
      specs.push({
        dir: drv,
        maxDepth: drv.toUpperCase() === 'C:\\' ? 4 : 7,
        label: `全盘深搜(${drv.slice(0, 2)})`,
      });
    }

    const deepHits = await scanDirsForTargets(specs, remaining, {
      maxDirs: 35000,
      concurrency: 24,
      timeoutMs: 12000,
    });
    for (const [k, v] of deepHits.entries()) {
      hits.set(k, v);
      remaining.delete(k);
    }
  }

  return {
    hits,
    elapsedMs: Date.now() - startedAt,
    drivesScanned: drives,
  };
}
