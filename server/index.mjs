import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  isInteractiveDefaultDesktop,
  openMediaFilesDialog,
  openZipDialog,
  pickFolderDialog,
  revealInExplorer,
  saveZipDialog,
  writeClipboard,
} from './dialogs.mjs';
import {
  detectEnvironment,
  inspectDraft,
  listDrafts,
  MEDIA_EXTENSIONS,
  scanMediaFolder,
} from './jianying.mjs';
import {
  getJob,
  inspectPackageZip,
  resolveUniquePath,
  startImportJob,
  startPackJob,
} from './packager.mjs';
import { deepSearchLocalPC, getFixedLocalDrives } from './search.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const WEB_DIR = path.join(PROJECT_ROOT, 'web');
const DATA_DIR = path.join(PROJECT_ROOT, 'data');
const SETTINGS_PATH = path.join(DATA_DIR, 'settings.json');

const PORT = Number(process.env.PORT || 4319);
const HOST = '127.0.0.1';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
};

function getDefaultSettings() {
  const home = os.homedir();
  const desktopExport = path.join(home, 'Desktop', '剪映工程包');
  const mediaRoot = fs.existsSync('D:\\')
    ? path.join('D:\\', '剪映导入素材')
    : path.join(home, 'Videos', '剪映导入素材');

  return {
    useDefaultExportDir: false,
    defaultExportDir: desktopExport,
    defaultImportMediaRoot: mediaRoot,
    customDraftRoot: '',
  };
}

function loadSettings() {
  const defaults = getDefaultSettings();
  try {
    if (fs.existsSync(SETTINGS_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf8'));
      return { ...defaults, ...parsed };
    }
  } catch {
    // ignore corrupt settings
  }
  return defaults;
}

function saveSettings(partial) {
  const merged = { ...loadSettings(), ...partial };
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(SETTINGS_PATH, JSON.stringify(merged, null, 2), 'utf8');
  return merged;
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > 5 * 1024 * 1024) {
        reject(new Error('请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('无效的 JSON 请求体'));
      }
    });
    req.on('error', reject);
  });
}

async function handleApi(req, res, urlObj) {
  const pathname = urlObj.pathname;
  const method = req.method || 'GET';

  try {
    if (method === 'GET' && pathname === '/api/health') {
      return sendJson(res, 200, { ok: true, mode: 'web-local', port: PORT });
    }

    if (method === 'GET' && pathname === '/api/env') {
      const settings = loadSettings();
      const env = await detectEnvironment(settings.customDraftRoot);
      env.nativeDialogsAvailable = isInteractiveDefaultDesktop();
      return sendJson(res, 200, { ok: true, env, settings });
    }

    if (method === 'POST' && pathname === '/api/fs/mkdir') {
      const body = await readJsonBody(req);
      const parent = body.parentDir ? path.resolve(body.parentDir) : '';
      const name = String(body.name || '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim();
      if (!parent || !fs.existsSync(parent) || !name) {
        return sendJson(res, 400, { ok: false, error: '无效的文件夹名称' });
      }
      const created = path.join(parent, name);
      fs.mkdirSync(created, { recursive: true });
      return sendJson(res, 200, { ok: true, path: created });
    }

    if (method === 'POST' && pathname === '/api/fs/browse') {
      const body = await readJsonBody(req);
      const mode = body.mode || 'folder'; // folder | save-zip | open-zip | open-media
      const drives = await getFixedLocalDrives();
      const home = os.homedir();
      const quickDirs = [
        { label: '桌面', path: path.join(home, 'Desktop') },
        { label: '视频', path: path.join(home, 'Videos') },
        { label: '下载', path: path.join(home, 'Downloads') },
        { label: '文档', path: path.join(home, 'Documents') },
      ].filter((q) => fs.existsSync(q.path));

      let currentDir = body.dir ? path.resolve(body.dir) : '';
      if (!currentDir || !fs.existsSync(currentDir) || !fs.statSync(currentDir).isDirectory()) {
        currentDir = path.join(home, 'Desktop');
        if (!fs.existsSync(currentDir)) currentDir = drives[0] || home;
      }

      const parentDir = path.dirname(currentDir) !== currentDir ? path.dirname(currentDir) : '';
      const dirs = [];
      const files = [];

      try {
        const entries = fs.readdirSync(currentDir, { withFileTypes: true });
        for (const entry of entries) {
          if (entry.name.startsWith('$') || entry.name === 'System Volume Information') continue;
          const full = path.join(currentDir, entry.name);
          if (entry.isDirectory()) {
            dirs.push({ name: entry.name, path: full });
          } else if (entry.isFile() && mode !== 'folder') {
            const ext = path.extname(entry.name).toLowerCase();
            if (mode === 'open-zip' || mode === 'save-zip') {
              if (ext !== '.zip') continue;
            } else if (mode === 'open-media') {
              if (!MEDIA_EXTENSIONS.has(ext)) continue;
            }
            try {
              const st = fs.statSync(full);
              files.push({ name: entry.name, path: full, sizeBytes: st.size });
            } catch {
              // skip unreadable
            }
          }
        }
      } catch {
        // permission denied directory -> empty list
      }

      dirs.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
      files.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));

      return sendJson(res, 200, {
        ok: true,
        currentDir,
        parentDir,
        drives,
        quickDirs,
        dirs,
        files,
      });
    }

    if (method === 'POST' && pathname === '/api/settings') {
      const body = await readJsonBody(req);
      const allowed = {};
      if (typeof body.useDefaultExportDir === 'boolean') allowed.useDefaultExportDir = body.useDefaultExportDir;
      if (typeof body.defaultExportDir === 'string') allowed.defaultExportDir = body.defaultExportDir.trim();
      if (typeof body.defaultImportMediaRoot === 'string') allowed.defaultImportMediaRoot = body.defaultImportMediaRoot.trim();
      if (typeof body.customDraftRoot === 'string') allowed.customDraftRoot = body.customDraftRoot.trim();
      const settings = saveSettings(allowed);
      const env = await detectEnvironment(settings.customDraftRoot);
      return sendJson(res, 200, { ok: true, settings, env });
    }

    if (method === 'GET' && pathname === '/api/drafts') {
      const settings = loadSettings();
      const env = await detectEnvironment(settings.customDraftRoot);
      const rootOverride = urlObj.searchParams.get('root') || env.activeDraftRoot;
      const drafts = listDrafts(rootOverride);
      return sendJson(res, 200, { ok: true, draftRoot: rootOverride, drafts, jianyingRunning: env.jianyingRunning });
    }

    if (method === 'GET' && pathname === '/api/draft-cover') {
      const folderPath = urlObj.searchParams.get('path') || '';
      const coverPath = path.join(path.resolve(folderPath), 'draft_cover.jpg');
      if (!folderPath || !fs.existsSync(coverPath)) {
        res.writeHead(404);
        res.end();
        return;
      }
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=60' });
      fs.createReadStream(coverPath).pipe(res);
      return;
    }

    if (method === 'POST' && pathname === '/api/draft/inspect') {
      const body = await readJsonBody(req);
      const detail = await inspectDraft(body.draftPath, {
        extraSearchDirs: Array.isArray(body.extraSearchDirs) ? body.extraSearchDirs : [],
      });
      return sendJson(res, 200, { ok: true, detail });
    }

    if (method === 'POST' && pathname === '/api/draft/deep-search') {
      const body = await readJsonBody(req);
      const fileNames = Array.isArray(body.fileNames) ? body.fileNames.filter(Boolean) : [];
      const { hits, elapsedMs, drivesScanned } = await deepSearchLocalPC(fileNames);
      const matched = [];
      for (const fn of fileNames) {
        const h = hits.get(String(fn).toLowerCase());
        if (h && h.path && fs.existsSync(h.path)) {
          matched.push({
            fileName: path.basename(h.path),
            requestedName: fn,
            path: h.path,
            sizeBytes: fs.statSync(h.path).size,
            label: h.label,
          });
        }
      }
      return sendJson(res, 200, { ok: true, matched, elapsedMs, drivesScanned });
    }

    if (method === 'POST' && pathname === '/api/draft/scan-folder') {
      const body = await readJsonBody(req);
      const files = scanMediaFolder(body.folderPath, { recursive: body.recursive !== false });
      return sendJson(res, 200, { ok: true, folderPath: body.folderPath, files });
    }

    // Native Windows Dialogs
    if (method === 'POST' && pathname === '/api/dialog/folder') {
      const body = await readJsonBody(req);
      const result = await pickFolderDialog({
        title: body.title || '选择文件夹',
        initialDir: body.initialDir || '',
      });
      return sendJson(res, 200, { ok: true, ...result });
    }

    if (method === 'POST' && pathname === '/api/dialog/save-zip') {
      const body = await readJsonBody(req);
      const result = await saveZipDialog({
        title: body.title || '保存剪映工程包 (.zip)',
        defaultName: body.defaultName || '剪映工程包.zip',
        initialDir: body.initialDir || '',
      });
      return sendJson(res, 200, { ok: true, ...result });
    }

    if (method === 'POST' && pathname === '/api/dialog/open-zip') {
      const body = await readJsonBody(req);
      const result = await openZipDialog({
        title: body.title || '选择剪映工程包 (.zip)',
        initialDir: body.initialDir || '',
      });
      return sendJson(res, 200, { ok: true, ...result });
    }

    if (method === 'POST' && pathname === '/api/dialog/open-media') {
      const body = await readJsonBody(req);
      const result = await openMediaFilesDialog({
        title: body.title || '选择要补充的素材文件',
        initialDir: body.initialDir || '',
      });
      if (!result.cancelled && Array.isArray(result.paths)) {
        const items = result.paths.filter((p) => fs.existsSync(p)).map((p) => ({
          fileName: path.basename(p),
          path: p,
          sizeBytes: fs.statSync(p).size,
        }));
        return sendJson(res, 200, { ok: true, cancelled: false, items });
      }
      return sendJson(res, 200, { ok: true, cancelled: true, items: [] });
    }

    // Packing & Importing
    if (method === 'POST' && pathname === '/api/pack/start') {
      const body = await readJsonBody(req);
      const settings = loadSettings();
      let outputZipPath = body.outputZipPath || '';

      if (!outputZipPath) {
        if (!settings.useDefaultExportDir) {
          return sendJson(res, 400, { ok: false, error: '请先选择保存位置或开启默认导出目录' });
        }
        const safeName = String(body.draftName || path.basename(body.draftPath || '剪映工程'))
          .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
          .trim() || '剪映工程';
        fs.mkdirSync(settings.defaultExportDir, { recursive: true });
        outputZipPath = resolveUniquePath(path.join(settings.defaultExportDir, `${safeName}_工程包.zip`));
      }

      const job = startPackJob({
        draftPath: body.draftPath,
        draftName: body.draftName,
        sourceVersion: body.sourceVersion || '6.0.1',
        rootMetaEntry: body.rootMetaEntry || null,
        embeddedItems: Array.isArray(body.embeddedItems) ? body.embeddedItems : [],
        mediaFiles: Array.isArray(body.mediaFiles) ? body.mediaFiles : [],
        fontFiles: Array.isArray(body.fontFiles) ? body.fontFiles : [],
        excludeBackup: body.excludeBackup !== false,
        excludeMatting: Boolean(body.excludeMatting),
        outputZipPath,
        packageNote: body.packageNote || '',
      });

      return sendJson(res, 200, { ok: true, job });
    }

    if (method === 'POST' && pathname === '/api/package/inspect') {
      const body = await readJsonBody(req);
      const info = await inspectPackageZip(body.zipPath);
      return sendJson(res, 200, { ok: true, info });
    }

    if (method === 'POST' && pathname === '/api/package/upload-drop') {
      const rawName = decodeURIComponent(String(req.headers['x-file-name'] || 'dropped.zip'));
      const safeName = rawName.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim() || 'dropped.zip';
      const finalName = safeName.toLowerCase().endsWith('.zip') ? safeName : `${safeName}.zip`;
      const dropDir = path.join(os.tmpdir(), 'jypacker_drops');
      fs.mkdirSync(dropDir, { recursive: true });
      const tmpZipPath = path.join(dropDir, `${Date.now()}_${finalName}`);
      await new Promise((resolve, reject) => {
        const ws = fs.createWriteStream(tmpZipPath);
        req.on('error', reject);
        ws.on('error', reject);
        ws.on('finish', resolve);
        req.pipe(ws);
      });
      return sendJson(res, 200, { ok: true, zipPath: tmpZipPath });
    }

    if (method === 'POST' && pathname === '/api/import/check-target') {
      const body = await readJsonBody(req);
      const root = body.targetDraftRoot || '';
      const name = String(body.targetDraftName || '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim();
      const targetPath = root && name ? path.join(root, name) : '';
      const exists = Boolean(targetPath && fs.existsSync(targetPath));
      return sendJson(res, 200, { ok: true, exists, targetPath });
    }

    if (method === 'POST' && pathname === '/api/import/start') {
      const body = await readJsonBody(req);
      const job = startImportJob({
        zipPath: body.zipPath,
        targetDraftRoot: body.targetDraftRoot,
        targetDraftName: body.targetDraftName,
        conflictMode: body.conflictMode || 'rename',
        targetMediaDir: body.targetMediaDir || '',
        importMedia: body.importMedia !== false,
        installFonts: Boolean(body.installFonts),
      });
      return sendJson(res, 200, { ok: true, job });
    }

    if (method === 'GET' && pathname.startsWith('/api/jobs/')) {
      const jobId = pathname.slice('/api/jobs/'.length);
      const job = getJob(jobId);
      if (!job) return sendJson(res, 404, { ok: false, error: '未找到任务' });
      return sendJson(res, 200, { ok: true, job });
    }

    if (method === 'POST' && pathname === '/api/system/reveal') {
      const body = await readJsonBody(req);
      revealInExplorer(body.path);
      return sendJson(res, 200, { ok: true });
    }

    if (method === 'POST' && pathname === '/api/system/clipboard') {
      const body = await readJsonBody(req);
      await writeClipboard(body.text || '');
      return sendJson(res, 200, { ok: true });
    }

    return sendJson(res, 404, { ok: false, error: '接口不存在' });
  } catch (err) {
    return sendJson(res, 500, { ok: false, error: err?.message || String(err) });
  }
}

function serveStatic(req, res, urlObj) {
  let reqPath = decodeURIComponent(urlObj.pathname);
  if (reqPath === '/') reqPath = '/index.html';
  const safePath = path.resolve(WEB_DIR, '.' + reqPath);
  if (!safePath.startsWith(WEB_DIR) || !fs.existsSync(safePath) || fs.statSync(safePath).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }
  const ext = path.extname(safePath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Cache-Control': 'no-store',
  });
  fs.createReadStream(safePath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url || '/', `http://${HOST}:${PORT}`);
  if (urlObj.pathname.startsWith('/api/')) {
    await handleApi(req, res, urlObj);
  } else {
    serveStatic(req, res, urlObj);
  }
});

server.listen(PORT, HOST, () => {
  console.log(`[JianyingPacker] Local web server listening at http://${HOST}:${PORT}`);
});
