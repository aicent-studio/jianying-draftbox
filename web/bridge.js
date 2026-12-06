/**
 * PlatformAdapter — 统一前端与底层宿主的通信契约
 * - 桌面端（Tauri v2）：自动检测到 window.__TAURI__ / __TAURI_INTERNALS__，调用原生 Rust 命令
 * - 网页端（本地预览）：无缝回退到本地 Node 服务 /api/*
 */

const isTauriRuntime = () => Boolean(window.__TAURI_INTERNALS__ || window.__TAURI__);

async function tauriInvoke(cmd, args = {}) {
  const fn = window.__TAURI__?.core?.invoke || window.__TAURI_INTERNALS__?.invoke;
  if (!fn) {
    throw new Error('Tauri 运行时未就绪');
  }
  try {
    const data = await fn(cmd, args);
    if (data && data.ok === false) {
      throw new Error(data.error || '操作失败');
    }
    return data;
  } catch (err) {
    if (err instanceof Error) throw err;
    throw new Error(String(err || '操作失败'));
  }
}

async function apiRequest(url, { method = 'GET', body } = {}) {
  const opts = {
    method,
    headers: {},
  };
  if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const resp = await fetch(url, opts);
  const data = await resp.json().catch(() => ({ ok: false, error: `HTTP ${resp.status}` }));
  if (!resp.ok || data.ok === false) {
    throw new Error(data.error || `请求失败 (${resp.status})`);
  }
  return data;
}

let fallbackPickerHandler = null;

export const bridge = {
  setFallbackPicker(handler) {
    fallbackPickerHandler = handler;
  },

  getRuntimeMode() {
    return isTauriRuntime() ? 'tauri' : 'web-local';
  },

  async browseFs(dir = '', mode = 'folder') {
    if (isTauriRuntime()) {
      return tauriInvoke('cmd_browse_fs', { dir, mode });
    }
    return apiRequest('/api/fs/browse', { method: 'POST', body: { dir, mode } });
  },

  async createDir(parentDir, name) {
    if (isTauriRuntime()) {
      return tauriInvoke('cmd_create_dir', { parentDir, name });
    }
    return apiRequest('/api/fs/mkdir', { method: 'POST', body: { parentDir, name } });
  },

  async getEnv() {
    if (isTauriRuntime()) {
      return tauriInvoke('cmd_get_env');
    }
    return apiRequest('/api/env');
  },

  async saveSettings(settings) {
    if (isTauriRuntime()) {
      return tauriInvoke('cmd_save_settings', { settings });
    }
    return apiRequest('/api/settings', { method: 'POST', body: settings });
  },

  async listDrafts(root = '') {
    if (isTauriRuntime()) {
      return tauriInvoke('cmd_list_drafts', { root: root || null });
    }
    const q = root ? `?root=${encodeURIComponent(root)}` : '';
    return apiRequest(`/api/drafts${q}`);
  },

  getDraftCoverUrl(folderPath) {
    if (isTauriRuntime()) {
      return `http://jycover.localhost/cover?path=${encodeURIComponent(folderPath)}`;
    }
    return `/api/draft-cover?path=${encodeURIComponent(folderPath)}`;
  },

  async inspectDraft(draftPath, extraSearchDirs = []) {
    if (isTauriRuntime()) {
      return tauriInvoke('cmd_inspect_draft', { draftPath, extraSearchDirs });
    }
    return apiRequest('/api/draft/inspect', {
      method: 'POST',
      body: { draftPath, extraSearchDirs },
    });
  },

  async deepSearchFiles(fileNames = []) {
    if (isTauriRuntime()) {
      return tauriInvoke('cmd_deep_search', { fileNames });
    }
    return apiRequest('/api/draft/deep-search', {
      method: 'POST',
      body: { fileNames },
    });
  },

  async scanFolder(folderPath, recursive = true) {
    if (isTauriRuntime()) {
      return tauriInvoke('cmd_scan_folder', { folderPath, recursive });
    }
    return apiRequest('/api/draft/scan-folder', {
      method: 'POST',
      body: { folderPath, recursive },
    });
  },

  async pickFolder(title, initialDir = '') {
    const res = isTauriRuntime()
      ? await tauriInvoke('cmd_pick_folder', { title, initialDir })
      : await apiRequest('/api/dialog/folder', { method: 'POST', body: { title, initialDir } });
    if (res.fallbackNeeded && fallbackPickerHandler) {
      return fallbackPickerHandler({ mode: 'folder', title, initialDir });
    }
    return res;
  },

  async saveZipDialog(title, defaultName, initialDir = '') {
    const res = isTauriRuntime()
      ? await tauriInvoke('cmd_save_zip_dialog', { title, defaultName, initialDir })
      : await apiRequest('/api/dialog/save-zip', {
          method: 'POST',
          body: { title, defaultName, initialDir },
        });
    if (res.fallbackNeeded && fallbackPickerHandler) {
      return fallbackPickerHandler({ mode: 'save-zip', title, defaultName, initialDir });
    }
    return res;
  },

  async openZipDialog(title, initialDir = '') {
    const res = isTauriRuntime()
      ? await tauriInvoke('cmd_open_zip_dialog', { title, initialDir })
      : await apiRequest('/api/dialog/open-zip', { method: 'POST', body: { title, initialDir } });
    if (res.fallbackNeeded && fallbackPickerHandler) {
      return fallbackPickerHandler({ mode: 'open-zip', title, initialDir });
    }
    return res;
  },

  async openMediaFilesDialog(title, initialDir = '') {
    const res = isTauriRuntime()
      ? await tauriInvoke('cmd_open_media_dialog', { title, initialDir })
      : await apiRequest('/api/dialog/open-media', { method: 'POST', body: { title, initialDir } });
    if (res.fallbackNeeded && fallbackPickerHandler) {
      return fallbackPickerHandler({ mode: 'open-media', title, initialDir });
    }
    return res;
  },

  async startPack(payload) {
    if (isTauriRuntime()) {
      return tauriInvoke('cmd_start_pack', { payload });
    }
    return apiRequest('/api/pack/start', {
      method: 'POST',
      body: payload,
    });
  },

  async inspectPackageZip(zipPath) {
    if (isTauriRuntime()) {
      return tauriInvoke('cmd_inspect_package_zip', { zipPath });
    }
    return apiRequest('/api/package/inspect', {
      method: 'POST',
      body: { zipPath },
    });
  },

  async checkImportTarget(targetDraftRoot, targetDraftName) {
    if (isTauriRuntime()) {
      return tauriInvoke('cmd_check_import_target', { targetDraftRoot, targetDraftName });
    }
    return apiRequest('/api/import/check-target', {
      method: 'POST',
      body: { targetDraftRoot, targetDraftName },
    });
  },

  async startImport(payload) {
    if (isTauriRuntime()) {
      return tauriInvoke('cmd_start_import', { payload });
    }
    return apiRequest('/api/import/start', {
      method: 'POST',
      body: payload,
    });
  },

  async getJob(jobId) {
    if (isTauriRuntime()) {
      return tauriInvoke('cmd_get_job', { jobId });
    }
    return apiRequest(`/api/jobs/${encodeURIComponent(jobId)}`);
  },

  async revealInExplorer(targetPath) {
    if (isTauriRuntime()) {
      return tauriInvoke('cmd_reveal_in_explorer', { path: targetPath });
    }
    return apiRequest('/api/system/reveal', {
      method: 'POST',
      body: { path: targetPath },
    });
  },

  async uploadDroppedZip(file) {
    const resp = await fetch('/api/package/upload-drop', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-File-Name': encodeURIComponent(file?.name || 'dropped.zip'),
      },
      body: file,
    });
    const data = await resp.json().catch(() => ({ ok: false, error: `HTTP ${resp.status}` }));
    if (!resp.ok || data.ok === false) {
      throw new Error(data.error || `上传拖拽文件失败 (${resp.status})`);
    }
    return data;
  },

  async onNativeFileDrop({ onEnter, onLeave, onDrop }) {
    if (!isTauriRuntime()) return null;
    const listen = window.__TAURI__?.event?.listen;
    if (typeof listen !== 'function') return null;
    const unlisteners = await Promise.all([
      listen('jy-file-drag-enter', (ev) => onEnter?.(ev?.payload?.paths || [])),
      listen('jy-file-drag-leave', () => onLeave?.()),
      listen('jy-file-drop', (ev) => onDrop?.(ev?.payload?.paths || [])),
    ]);
    return () => unlisteners.forEach((fn) => { try { fn(); } catch {} });
  },

  async openExternalUrl(url) {
    if (isTauriRuntime()) {
      return tauriInvoke('cmd_open_external_url', { url });
    }
    window.open(url, '_blank', 'noopener,noreferrer');
    return { ok: true };
  },

  async copyToClipboard(text) {
    try {
      if (isTauriRuntime()) {
        await tauriInvoke('cmd_copy_clipboard', { text });
        return true;
      }
      await apiRequest('/api/system/clipboard', {
        method: 'POST',
        body: { text },
      });
      return true;
    } catch {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
      throw new Error('写入系统剪贴板失败');
    }
  },
};
