import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fastLocateMediaFiles } from './search.mjs';

const VIDEO_EXTS = new Set(['.mp4', '.mov', '.mkv', '.avi', '.wmv', '.flv', '.m4v', '.webm', '.ts', '.mts']);
const AUDIO_EXTS = new Set(['.mp3', '.wav', '.m4a', '.aac', '.flac', '.ogg', '.wma', '.opus']);
const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.tif', '.tiff', '.heic', '.svg']);
const SUBTITLE_EXTS = new Set(['.srt', '.ass', '.vtt', '.lrc']);

export function classifyMediaExt(ext) {
  const e = String(ext || '').toLowerCase();
  if (VIDEO_EXTS.has(e)) return { category: 'video', categoryLabel: '视频' };
  if (AUDIO_EXTS.has(e)) return { category: 'audio', categoryLabel: '音频' };
  if (IMAGE_EXTS.has(e)) return { category: 'image', categoryLabel: '图片' };
  if (SUBTITLE_EXTS.has(e)) return { category: 'subtitle', categoryLabel: '字幕' };
  return { category: 'other', categoryLabel: '其他' };
}

export const MEDIA_EXTENSIONS = new Set([
  '.mp4', '.mov', '.mkv', '.avi', '.wmv', '.flv', '.m4v', '.webm', '.ts', '.mts',
  '.mp3', '.wav', '.m4a', '.aac', '.flac', '.ogg', '.wma', '.opus',
  '.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.tif', '.tiff', '.heic', '.svg',
  '.srt', '.ass', '.lrc', '.cube', '.3dl',
]);

export const STORE_ONLY_EXTENSIONS = new Set([
  '.mp4', '.mov', '.mkv', '.avi', '.m4v', '.webm', '.ts', '.mts',
  '.mp3', '.m4a', '.aac', '.flac', '.ogg', '.opus',
  '.jpg', '.jpeg', '.png', '.webp', '.gif', '.heic',
  '.zip', '.7z', '.rar',
]);

export function getJianyingUserDataDir() {
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  return path.join(localAppData, 'JianyingPro', 'User Data');
}

export function decodeQtIniKey(rawKey) {
  let out = rawKey.replace(/%U([0-9A-Fa-f]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
  try {
    out = decodeURIComponent(out);
  } catch {
    out = out.replace(/%20/g, ' ');
  }
  return out;
}

function parseSimpleIni(content) {
  const result = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('[') || line.startsWith(';') || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    const val = line.slice(eqIdx + 1).trim();
    result[key] = val;
  }
  return result;
}

export function readCustomDraftPath() {
  const userData = getJianyingUserDataDir();
  const fallback = path.join(userData, 'Projects', 'com.lveditor.draft');
  const globalSettingPath = path.join(userData, 'Config', 'globalSetting');
  try {
    if (fs.existsSync(globalSettingPath)) {
      const content = fs.readFileSync(globalSettingPath, 'utf8');
      const ini = parseSimpleIni(content);
      if (ini.currentCustomDraftPath) {
        const unescaped = ini.currentCustomDraftPath.replace(/\\\\/g, '\\');
        if (fs.existsSync(unescaped)) return unescaped;
        return unescaped;
      }
    }
  } catch {
    // ignore
  }
  return fallback;
}

export function readUserFonts() {
  const fontDataPath = path.join(getJianyingUserDataDir(), 'Config', 'userFontData');
  const fonts = [];
  if (!fs.existsSync(fontDataPath)) return fonts;
  try {
    const content = fs.readFileSync(fontDataPath, 'utf8');
    const ini = parseSimpleIni(content);
    for (const [rawKey, rawVal] of Object.entries(ini)) {
      if (rawKey === 'Order' || !rawVal) continue;
      const name = decodeQtIniKey(rawKey);
      const fontPath = path.normalize(rawVal);
      const exists = fs.existsSync(fontPath);
      const sizeBytes = exists ? fs.statSync(fontPath).size : 0;
      fonts.push({ name, path: fontPath, exists, sizeBytes });
    }
  } catch {
    // ignore
  }
  return fonts;
}

function getRunningJianyingProcesses() {
  return new Promise((resolve) => {
    const cmd = `Get-Process -Name "JianyingPro" -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Path -Unique | ForEach-Object { $_ }`;
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', cmd],
      { windowsHide: true, timeout: 5000 },
      (err, stdout) => {
        if (err || !stdout) return resolve([]);
        const paths = stdout
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean);
        resolve(paths);
      }
    );
  });
}

function scanInstallRoots() {
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const candidates = [
    { label: 'Program Files', dir: 'C:\\Program Files\\Jianying_Pro', priority: 2 },
    { label: 'Program Files (x86)', dir: 'C:\\Program Files (x86)\\Jianying_Pro', priority: 3 },
    { label: 'AppData 默认目录', dir: path.join(localAppData, 'JianyingPro', 'Apps'), priority: 4 },
  ];

  const found = [];
  const versionPattern = /^\d+\.\d+\.\d+(\.\d+)?$/;

  for (const cand of candidates) {
    if (!fs.existsSync(cand.dir)) continue;
    try {
      const entries = fs.readdirSync(cand.dir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory() || !versionPattern.test(entry.name)) continue;
        const exePath = path.join(cand.dir, entry.name, 'JianyingPro.exe');
        if (fs.existsSync(exePath)) {
          found.push({
            version: entry.name,
            exePath,
            source: cand.label,
            priority: cand.priority,
            isRunning: false,
          });
        }
      }
    } catch {
      // ignore permission errors
    }
  }
  return found;
}

function extractVersionFromExePath(exePath) {
  const parts = path.normalize(exePath).split(path.sep);
  for (let i = parts.length - 2; i >= 0; i--) {
    if (/^\d+\.\d+\.\d+(\.\d+)?$/.test(parts[i])) return parts[i];
  }
  return 'unknown';
}

export async function detectEnvironment(customDraftRootOverride = '') {
  const [runningPaths] = await Promise.all([getRunningJianyingProcesses()]);
  const installations = scanInstallRoots();

  for (const runPath of runningPaths) {
    const norm = path.normalize(runPath).toLowerCase();
    const match = installations.find((inst) => path.normalize(inst.exePath).toLowerCase() === norm);
    if (match) {
      match.isRunning = true;
      match.priority = 1;
    } else {
      installations.push({
        version: extractVersionFromExePath(runPath),
        exePath: runPath,
        source: '当前运行进程',
        priority: 1,
        isRunning: true,
      });
    }
  }

  installations.sort((a, b) => a.priority - b.priority);

  const detectedDraftRoot = readCustomDraftPath();
  const activeDraftRoot = customDraftRootOverride && fs.existsSync(customDraftRootOverride)
    ? customDraftRootOverride
    : detectedDraftRoot;

  const activeInstall = installations[0] || null;
  const userFonts = readUserFonts();

  return {
    osPlatform: process.platform,
    hostname: os.hostname(),
    username: os.userInfo().username,
    jianyingRunning: runningPaths.length > 0,
    activeVersion: activeInstall ? activeInstall.version : '未检测到',
    activeExePath: activeInstall ? activeInstall.exePath : '',
    installations,
    detectedDraftRoot,
    activeDraftRoot,
    draftRootExists: fs.existsSync(activeDraftRoot),
    userFonts,
  };
}

function getDirStats(dirPath, { excludeNames = new Set() } = {}) {
  let bytes = 0;
  let files = 0;
  if (!fs.existsSync(dirPath)) return { bytes, files };

  const stack = [dirPath];
  while (stack.length) {
    const current = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (excludeNames.has(entry.name)) continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        try {
          const st = fs.statSync(full);
          bytes += st.size;
          files += 1;
        } catch {
          // ignore locked/unreadable files
        }
      }
    }
  }
  return { bytes, files };
}

function isFileActivelyLocked(filePath) {
  if (!fs.existsSync(filePath)) return false;
  try {
    const fd = fs.openSync(filePath, 'r+');
    fs.closeSync(fd);
    return false;
  } catch (err) {
    return err && (err.code === 'EBUSY' || err.code === 'EPERM' || err.code === 'EACCES');
  }
}

function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function checkDraftEncrypted(draftPath) {
  const dcPath = path.join(draftPath, 'draft_content.json');
  if (!fs.existsSync(dcPath)) return false;
  try {
    const fd = fs.openSync(dcPath, 'r');
    const buf = Buffer.alloc(16);
    const bytesRead = fs.readSync(fd, buf, 0, 16, 0);
    fs.closeSync(fd);
    const head = buf.slice(0, bytesRead).toString('utf8').trimStart();
    return head.length > 0 && !head.startsWith('{') && !head.startsWith('[');
  } catch {
    return false;
  }
}

export function readRootMetaInfo(draftRoot) {
  const rmiPath = path.join(draftRoot, 'root_meta_info.json');
  return readJsonSafe(rmiPath);
}

export function listDrafts(draftRoot) {
  if (!draftRoot || !fs.existsSync(draftRoot)) return [];

  const rmi = readRootMetaInfo(draftRoot);
  const metaByFolderName = new Map();
  if (rmi && Array.isArray(rmi.all_draft_store)) {
    for (const item of rmi.all_draft_store) {
      if (item.draft_fold_path) {
        const base = path.basename(item.draft_fold_path.replace(/\//g, path.sep));
        metaByFolderName.set(base.toLowerCase(), item);
      }
      if (item.draft_name) {
        metaByFolderName.set(item.draft_name.toLowerCase(), item);
      }
    }
  }

  let entries = [];
  try {
    entries = fs.readdirSync(draftRoot, { withFileTypes: true });
  } catch {
    return [];
  }

  const drafts = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const folderPath = path.join(draftRoot, entry.name);
    const dcPath = path.join(folderPath, 'draft_content.json');
    if (!fs.existsSync(dcPath)) continue;

    const meta = metaByFolderName.get(entry.name.toLowerCase()) || null;
    const lockedPath = path.join(folderPath, '.locked');
    const isLocked = isFileActivelyLocked(lockedPath);
    const isEncrypted = checkDraftEncrypted(folderPath);
    const hasCover = fs.existsSync(path.join(folderPath, 'draft_cover.jpg'));

    const backupStats = getDirStats(path.join(folderPath, '.backup'));
    const mattingStats = getDirStats(path.join(folderPath, 'matting'));
    const coreStats = getDirStats(folderPath, { excludeNames: new Set(['.backup', '.locked']) });

    const agency = readJsonSafe(path.join(folderPath, 'draft_agency_config.json'));
    const agencyCount = Array.isArray(agency?.marterials) ? agency.marterials.length : 0;

    let lastModifiedMs = 0;
    try {
      lastModifiedMs = fs.statSync(dcPath).mtimeMs;
    } catch {
      lastModifiedMs = Date.now();
    }
    if (meta?.tm_draft_modified) {
      const fromMeta = Math.floor(meta.tm_draft_modified / 1000);
      if (fromMeta > lastModifiedMs) lastModifiedMs = fromMeta;
    }

    const materialsDir = path.join(folderPath, 'materials');
    const resourcesLocalDir = path.join(folderPath, 'Resources', 'local');
    const embeddedLocalStats = getDirStats(resourcesLocalDir);
    const embeddedStats = {
      bytes: getDirStats(materialsDir).bytes + embeddedLocalStats.bytes,
      files: getDirStats(materialsDir).files + embeddedLocalStats.files,
    };

    const kv = readJsonSafe(path.join(folderPath, 'key_value.json'));
    let localMediaRefCount = 0;
    if (kv && typeof kv === 'object') {
      const seen = new Set();
      for (const val of Object.values(kv)) {
        if (val?.materialSubcategory === 'local' && val?.materialName) {
          seen.add(String(val.materialName).toLowerCase());
        }
      }
      localMediaRefCount = seen.size;
    }

    const isSelfContained = embeddedLocalStats.files > 0;
    const hasUncopiedExternalMedia = !isSelfContained && (agencyCount > 0 || localMediaRefCount > 0);

    drafts.push({
      folderName: entry.name,
      displayName: meta?.draft_name || entry.name,
      folderPath,
      draftId: meta?.draft_id || '',
      hasCover,
      isLocked,
      isEncrypted,
      isSelfContained,
      hasUncopiedExternalMedia,
      embeddedLocalFiles: embeddedLocalStats.files,
      embeddedLocalBytes: embeddedLocalStats.bytes,
      lastModifiedMs,
      durationUs: meta?.tm_duration || 0,
      timelineMaterialsSize: meta?.draft_timeline_materials_size || 0,
      coreSizeBytes: coreStats.bytes,
      coreFileCount: coreStats.files,
      backupSizeBytes: backupStats.bytes,
      mattingSizeBytes: mattingStats.bytes,
      agencyCount,
      embeddedFiles: embeddedStats.files,
      embeddedBytes: embeddedStats.bytes,
      modeHint: isSelfContained ? 'embedded' : 'separate',
    });
  }

  drafts.sort((a, b) => b.lastModifiedMs - a.lastModifiedMs);
  return drafts;
}

function searchFileInDir(dirPath, targetFileNameLower, maxDepth = 1) {
  if (!dirPath || !fs.existsSync(dirPath)) return null;
  const queue = [{ dir: dirPath, depth: 0 }];
  while (queue.length) {
    const { dir, depth } = queue.shift();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.isFile() && entry.name.toLowerCase() === targetFileNameLower) {
        return path.join(dir, entry.name);
      }
      if (entry.isDirectory() && depth < maxDepth) {
        queue.push({ dir: path.join(dir, entry.name), depth: depth + 1 });
      }
    }
  }
  return null;
}

export function scanMediaFolder(folderPath, { recursive = true, maxDepth = 3 } = {}) {
  const results = [];
  if (!folderPath || !fs.existsSync(folderPath)) return results;
  const queue = [{ dir: folderPath, depth: 0 }];
  while (queue.length) {
    const { dir, depth } = queue.shift();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory() && recursive && depth < maxDepth) {
        if (!entry.name.startsWith('.')) {
          queue.push({ dir: full, depth: depth + 1 });
        }
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (MEDIA_EXTENSIONS.has(ext)) {
          try {
            const st = fs.statSync(full);
            results.push({
              fileName: entry.name,
              path: full,
              sizeBytes: st.size,
              ext,
            });
          } catch {
            // ignore
          }
        }
      }
    }
  }
  results.sort((a, b) => a.fileName.localeCompare(b.fileName, 'zh-CN'));
  return results;
}

export async function inspectDraft(draftPath, { extraSearchDirs = [] } = {}) {
  if (!draftPath || !fs.existsSync(draftPath)) {
    throw new Error('选中的草稿目录不存在');
  }
  const dcPath = path.join(draftPath, 'draft_content.json');
  if (!fs.existsSync(dcPath)) {
    throw new Error('目录中未找到 draft_content.json，不是有效的剪映草稿');
  }

  const draftRoot = path.dirname(draftPath);
  const folderName = path.basename(draftPath);
  const rmi = readRootMetaInfo(draftRoot);
  let rootMetaEntry = null;
  if (rmi && Array.isArray(rmi.all_draft_store)) {
    rootMetaEntry = rmi.all_draft_store.find((item) => {
      if (!item.draft_fold_path) return false;
      return path.basename(item.draft_fold_path.replace(/\//g, path.sep)).toLowerCase() === folderName.toLowerCase();
    }) || null;
  }

  const isLocked = isFileActivelyLocked(path.join(draftPath, '.locked'));
  const isEncrypted = checkDraftEncrypted(draftPath);
  const hasCryptoKeyStore = fs.existsSync(path.join(draftPath, 'crypto_key_store.dat'));
  const backupStats = getDirStats(path.join(draftPath, '.backup'));
  const mattingStats = getDirStats(path.join(draftPath, 'matting'));
  const coreStats = getDirStats(draftPath, { excludeNames: new Set(['.backup', '.locked']) });

  // 检测剪映「复制到草稿」生成的 Resources\local 内嵌素材
  const localResDir = path.join(draftPath, 'Resources', 'local');
  const embeddedLocalStats = getDirStats(localResDir);
  const rawLocalFiles = [];
  if (fs.existsSync(localResDir)) {
    try {
      for (const entry of fs.readdirSync(localResDir, { withFileTypes: true })) {
        if (!entry.isFile()) continue;
        const abs = path.join(localResDir, entry.name);
        try {
          const st = fs.statSync(abs);
          const ext = path.extname(entry.name).toLowerCase();
          rawLocalFiles.push({ storedName: entry.name, ext, sizeBytes: st.size });
        } catch {
          // ignore
        }
      }
    } catch {
      // ignore
    }
  }
  const isSelfContained = rawLocalFiles.length > 0;

  const mediaByKey = new Map();
  const discoveredDirs = new Set();

  // 1. Exact paths from draft_agency_config.json
  const agency = readJsonSafe(path.join(draftPath, 'draft_agency_config.json'));
  if (Array.isArray(agency?.marterials)) {
    for (const item of agency.marterials) {
      if (!item?.source_path) continue;
      const normPath = path.normalize(item.source_path);
      const fileName = path.basename(normPath);
      const exists = fs.existsSync(normPath);
      const parentDir = path.dirname(normPath);
      if (fs.existsSync(parentDir)) discoveredDirs.add(parentDir);

      const key = normPath.toLowerCase();
      if (!mediaByKey.has(key)) {
        mediaByKey.set(key, {
          id: crypto.createHash('md5').update(key).digest('hex').slice(0, 12),
          fileName,
          path: normPath,
          status: exists ? 'found' : 'missing',
          sizeBytes: exists ? fs.statSync(normPath).size : 0,
          source: 'agency_config',
          sourceLabel: '草稿配置直读',
          selected: exists,
        });
      }
    }
  }

  // 2. Collect unknown local filenames from key_value.json
  const kv = readJsonSafe(path.join(draftPath, 'key_value.json'));
  const seenFileNamesLower = new Set(
    Array.from(mediaByKey.values()).map((m) => m.fileName.toLowerCase())
  );
  const pendingFileNames = [];

  if (kv && typeof kv === 'object') {
    for (const val of Object.values(kv)) {
      if (!val || typeof val !== 'object') continue;
      if (val.materialSubcategory !== 'local' || !val.materialName) continue;
      const fileName = String(val.materialName).trim();
      if (!fileName) continue;
      const fnLower = fileName.toLowerCase();
      if (seenFileNamesLower.has(fnLower)) continue;
      seenFileNamesLower.add(fnLower);
      pendingFileNames.push(fileName);
    }
  }

  // 3. 若已开启「复制至草稿」，为 Resources\local 里的每个内置素材自动还原原文件名并分类展示
  const externalMediaRefCount = seenFileNamesLower.size;
  const hasUncopiedExternalMedia = !isSelfContained && externalMediaRefCount > 0;
  const readyToPack = isSelfContained || !hasUncopiedExternalMedia;

  const embeddedItems = [];
  if (isSelfContained) {
    // 收集候选「扩展名+精确字节大小 -> 原文件名」映射表（仅用于把哈希名还原成用户看得懂的原名）
    const nameMapBySizeKey = new Map();
    const pushCandidate = (filePath) => {
      if (!filePath || !fs.existsSync(filePath)) return;
      try {
        const st = fs.statSync(filePath);
        if (!st.isFile()) return;
        const ext = path.extname(filePath).toLowerCase();
        const key = `${ext}:${st.size}`;
        const list = nameMapBySizeKey.get(key) || [];
        const base = path.basename(filePath);
        if (!list.includes(base)) {
          list.push(base);
          nameMapBySizeKey.set(key, list);
        }
      } catch {
        // ignore
      }
    };

    // 来源 A：draft_agency_config.json 里直接记录的原文件
    for (const m of mediaByKey.values()) {
      if (m.status === 'found' && m.path) pushCandidate(m.path);
    }

    // 来源 B：已知素材所在目录的同级文件（如 .srt 字幕与同目录录屏视频，毫秒级）
    for (const dir of discoveredDirs) {
      try {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          if (entry.isFile()) pushCandidate(path.join(dir, entry.name));
        }
      } catch {
        // ignore
      }
    }

    // 来源 C：还有未匹配到原名的内置文件时，用快速多盘定位查一下 key_value.json 里的本地文件名
    const unresolvedLocalCount = rawLocalFiles.filter((f) => !nameMapBySizeKey.has(`${f.ext}:${f.sizeBytes}`)).length;
    if (unresolvedLocalCount > 0 && pendingFileNames.length > 0) {
      const locatedMap = await fastLocateMediaFiles(pendingFileNames, {
        discoveredDirs: Array.from(discoveredDirs),
        extraSearchDirs,
      });
      for (const hit of locatedMap.values()) {
        if (hit?.path) pushCandidate(hit.path);
      }
    }

    const catOrder = { video: 1, audio: 2, image: 3, subtitle: 4, other: 5 };
    let fallbackIdx = 1;
    for (const f of rawLocalFiles) {
      const { category, categoryLabel } = classifyMediaExt(f.ext);
      const key = `${f.ext}:${f.sizeBytes}`;
      const candidates = nameMapBySizeKey.get(key);
      let displayName = '';
      let originalMatched = false;
      if (candidates && candidates.length > 0) {
        displayName = candidates.shift();
        originalMatched = true;
      } else {
        const shortHash = f.storedName.slice(0, 8);
        displayName = `内置${categoryLabel} #${fallbackIdx}（${shortHash}${f.ext}）`;
        fallbackIdx += 1;
      }
      embeddedItems.push({
        storedName: f.storedName,
        displayName,
        originalMatched,
        ext: f.ext,
        category,
        categoryLabel,
        sizeBytes: f.sizeBytes,
      });
    }

    embeddedItems.sort((a, b) => {
      const ca = catOrder[a.category] || 9;
      const cb = catOrder[b.category] || 9;
      if (ca !== cb) return ca - cb;
      return a.displayName.localeCompare(b.displayName, 'zh-CN');
    });
  }

  const userFonts = readUserFonts();

  return {
    folderName,
    displayName: rootMetaEntry?.draft_name || folderName,
    folderPath: draftPath,
    hasCover: fs.existsSync(path.join(draftPath, 'draft_cover.jpg')),
    isLocked,
    isEncrypted,
    hasCryptoKeyStore,
    isSelfContained,
    hasUncopiedExternalMedia,
    readyToPack,
    externalMediaRefCount,
    embeddedLocalFiles: embeddedLocalStats.files,
    embeddedLocalBytes: embeddedLocalStats.bytes,
    embeddedItems,
    coreSizeBytes: coreStats.bytes,
    coreFileCount: coreStats.files,
    backupSizeBytes: backupStats.bytes,
    backupFileCount: backupStats.files,
    mattingSizeBytes: mattingStats.bytes,
    mattingFileCount: mattingStats.files,
    timelineMaterialsSize: rootMetaEntry?.draft_timeline_materials_size || 0,
    durationUs: rootMetaEntry?.tm_duration || 0,
    rootMetaEntry,
    mediaItems: [],
    discoveredDirs: Array.from(discoveredDirs),
    userFonts,
  };
}

/**
 * 安全合并并写入目标电脑的 root_meta_info.json
 */
export function mergeRootMetaInfo(targetDraftRoot, finalDraftName, sourceRootEntry, { overwrite = false } = {}) {
  fs.mkdirSync(targetDraftRoot, { recursive: true });
  const rmiPath = path.join(targetDraftRoot, 'root_meta_info.json');
  const normRootFwd = path.resolve(targetDraftRoot).replace(/\\/g, '/');
  const draftFoldFwd = `${normRootFwd}/${finalDraftName}`;

  let rmi = readJsonSafe(rmiPath);
  if (rmi && fs.existsSync(rmiPath)) {
    const bakPath = path.join(targetDraftRoot, 'root_meta_info.json.jypacker.bak');
    try {
      fs.copyFileSync(rmiPath, bakPath);
    } catch {
      // ignore backup error
    }
  }

  if (!rmi || typeof rmi !== 'object' || !Array.isArray(rmi.all_draft_store)) {
    rmi = {
      all_draft_store: [],
      draft_ids: 1,
      root_path: normRootFwd,
    };
  }

  const nowUs = Date.now() * 1000;
  const existingIdx = rmi.all_draft_store.findIndex((item) => {
    if (!item?.draft_fold_path) return false;
    return path.basename(item.draft_fold_path.replace(/\//g, path.sep)).toLowerCase() === finalDraftName.toLowerCase();
  });

  const baseEntry = sourceRootEntry && typeof sourceRootEntry === 'object'
    ? { ...sourceRootEntry }
    : {
        draft_cloud_last_action_download: false,
        draft_cloud_purchase_info: '',
        draft_cloud_template_id: '',
        draft_cloud_tutorial_info: '',
        draft_cloud_videocut_purchase_info: '',
        draft_is_ai_shorts: false,
        draft_is_invisible: false,
        draft_new_version: '',
        draft_timeline_materials_size: 0,
        draft_type: '',
        tm_draft_cloud_completed: '',
        tm_draft_cloud_modified: 0,
        tm_draft_create: nowUs,
        tm_draft_removed: 0,
        tm_duration: 0,
      };

  const hasCover = fs.existsSync(path.join(targetDraftRoot, finalDraftName, 'draft_cover.jpg'));

  const newEntry = {
    ...baseEntry,
    draft_cover: hasCover ? `${draftFoldFwd}\\draft_cover.jpg` : '',
    draft_fold_path: draftFoldFwd,
    draft_id: overwrite && existingIdx !== -1 && rmi.all_draft_store[existingIdx].draft_id
      ? rmi.all_draft_store[existingIdx].draft_id
      : crypto.randomUUID().toUpperCase(),
    draft_json_file: `${draftFoldFwd}\\draft_content.json`,
    draft_name: finalDraftName,
    draft_root_path: normRootFwd,
    tm_draft_modified: nowUs,
  };

  if (existingIdx !== -1) {
    rmi.all_draft_store.splice(existingIdx, 1);
  }
  rmi.all_draft_store.unshift(newEntry);
  rmi.draft_ids = Math.max(Number(rmi.draft_ids) || 0, rmi.all_draft_store.length) + 1;
  rmi.root_path = normRootFwd;

  const tmpPath = `${rmiPath}.tmp_${Date.now()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(rmi), 'utf8');
  fs.renameSync(tmpPath, rmiPath);

  return { rmiPath, entry: newEntry };
}
