import { bridge } from './bridge.js';
import { STEP1_REAL_HTML, STEP2_SVG, STEP3_SVG } from './guide-svgs.js';

const PAGE_META = {
  pack: {
    title: '打包给别人',
    subtitle: '将本机剪映草稿与素材打包成单个压缩包，换电脑打开即剪',
  },
  import: {
    title: '导入到剪映',
    subtitle: '把收到的压缩包一键放进新电脑的剪映草稿箱，打开即剪',
  },
  guide: {
    title: '使用教程',
    subtitle: '只需 3 步，100% 保留全部素材和剪辑轨道，换电脑打开直接剪',
  },
  settings: {
    title: '设置',
    subtitle: '查看本机剪映自动识别情况与作者开源信息',
  },
};

// 作者 GitHub 开源仓库链接
const AUTHOR_GITHUB_URL = 'https://github.com/aicent-studio/jianying-draftbox';

const state = {
  activeTab: 'pack',
  env: null,
  settings: null,
  drafts: [],
  filteredDrafts: [],
  selectedDraftPath: '',
  currentDetail: null,
  assetFilter: 'all',
  selectedFonts: new Set(),
  lastPackResult: null,
  importZipInfo: null,
  importDraftRootManual: false,
  lastImportResult: null,
  isPacking: false,
  isImporting: false,
};

const $ = (id) => document.getElementById(id);

function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatCompactDate(msOrIso) {
  if (!msOrIso) return '';
  const d = new Date(msOrIso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showToast(message, type = 'info', durationMs = 2800) {
  const container = $('toast-container');
  const el = document.createElement('div');
  el.className = `toast is-${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.18s ease';
    setTimeout(() => el.remove(), 200);
  }, durationMs);
}

function compareVersion(a, b) {
  const pa = String(a || '').split('.').map((x) => parseInt(x, 10) || 0);
  const pb = String(b || '').split('.').map((x) => parseInt(x, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va !== vb) return va > vb ? 1 : -1;
  }
  return 0;
}

function joinWinPath(base, leaf) {
  const cleanBase = String(base || '').replace(/[\\/]+$/, '');
  const cleanLeaf = String(leaf || '').replace(/^[\\/]+/, '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
  if (!cleanBase) return cleanLeaf;
  return `${cleanBase}\\${cleanLeaf}`;
}

async function pollJob(jobId, onProgress) {
  while (true) {
    const { job } = await bridge.getJob(jobId);
    onProgress(job);
    if (job.status === 'completed') return job;
    if (job.status === 'failed') throw new Error(job.error || '处理失败');
    await new Promise((r) => setTimeout(r, 220));
  }
}

/* ==================== 渲染静态手绘教程 SVG ==================== */
function mountTutorialSvgs() {
  $('inline-step1-svg-slot').innerHTML = STEP1_REAL_HTML;
  $('guide-step1-svg').innerHTML = STEP1_REAL_HTML;
  $('guide-step2-svg').innerHTML = STEP2_SVG;
  $('guide-step3-svg').innerHTML = STEP3_SVG;
}

/* ==================== 导航切换（统一容器 0 抖动） ==================== */
function switchTab(tabName) {
  if (!PAGE_META[tabName]) return;
  state.activeTab = tabName;

  document.querySelectorAll('[data-tab]').forEach((btn) => {
    const active = btn.dataset.tab === tabName;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', String(active));
  });

  document.querySelectorAll('.page-view').forEach((panel) => {
    panel.classList.toggle('is-active', panel.id === `view-${tabName}`);
  });

  $('stage-title').textContent = PAGE_META[tabName].title;
  $('stage-subtitle').textContent = PAGE_META[tabName].subtitle;
  renderDraftList();

  // 切到「导入到剪映」或「设置」时实时向剪映 globalSetting 同步最新草稿目录与运行状态
  if (tabName === 'import' || tabName === 'settings') {
    syncLiveJianyingEnv();
  }
}

async function syncLiveJianyingEnv() {
  try {
    const { env, settings } = await bridge.getEnv();
    state.env = env;
    state.settings = settings;
    renderEnvStatus();
    renderSettingsPanel();
    if (!state.importDraftRootManual && env.activeDraftRoot) {
      $('imp-draft-root').value = env.activeDraftRoot;
      if (state.importZipInfo) scheduleConflictCheck();
    }
  } catch {
    // 静默忽略瞬时刷新异常
  }
}

/* ==================== 环境与设置 ==================== */
async function loadEnvAndDrafts({ notify = false } = {}) {
  const btn = $('btn-refresh-env');
  btn.disabled = true;
  btn.classList.add('is-spinning');
  if (!state.drafts.length) {
    $('draft-list').innerHTML =
      '<div class="rail-empty loading-inline"><span class="loading-spinner" aria-hidden="true"></span><span>正在读取草稿…</span></div>';
  }
  try {
    const { env, settings } = await bridge.getEnv();
    state.env = env;
    state.settings = settings;
    renderEnvStatus();
    renderSettingsPanel();
    syncExportModeHint();

    if (!state.importDraftRootManual && env.activeDraftRoot) {
      $('imp-draft-root').value = env.activeDraftRoot;
    }

    await refreshDraftList();
    if (notify) showToast('已刷新草稿列表', 'success');
  } catch (err) {
    showToast(`读取剪映信息失败：${err.message}`, 'error', 3600);
  } finally {
    btn.disabled = false;
    btn.classList.remove('is-spinning');
  }
}

function renderEnvStatus() {
  const env = state.env;
  if (!env) return;
  $('import-running-warn').classList.toggle('is-hidden', !env.jianyingRunning);
}

function renderSettingsPanel() {
  const env = state.env;
  if (!env) return;

  const rootEl = $('settings-draft-root-path');
  rootEl.textContent = env.activeDraftRoot || '未检测到剪映草稿目录';
  rootEl.title = env.activeDraftRoot || '';

  const listEl = $('env-installs-list');
  if (!env.installations.length) {
    listEl.innerHTML = '<div class="empty-inline">暂未检测到剪映专业版安装目录，请确认已安装剪映。</div>';
    return;
  }

  listEl.innerHTML = env.installations
    .map((inst, idx) => {
      const tag = inst.isRunning
        ? '<span class="tag tag-green">正在使用</span>'
        : idx === 0
          ? '<span class="tag tag-blue">默认使用</span>'
          : '<span class="tag tag-neutral">其他版本</span>';
      return `
        <div class="env-row">
          <div style="min-width:0;flex:1;">
            <div class="env-row-title">剪映专业版 v${escapeHtml(inst.version)}</div>
            <div class="path-text" title="${escapeHtml(inst.exePath)}">${escapeHtml(inst.exePath)}</div>
          </div>
          ${tag}
        </div>
      `;
    })
    .join('');
}

function syncExportModeHint() {
  const d = state.currentDetail;
  if (d && !d.readyToPack) {
    $('export-mode-desc').textContent = '请先按上方图示在剪映中开启「复制至草稿」并重新检测，通过后即可打包。';
    return;
  }
  $('export-mode-desc').textContent = '点击后会弹出窗口让你自由选择保存位置，点取消不会保存任何文件。';
}

/* ==================== 左侧草稿列表与详情 ==================== */
async function refreshDraftList() {
  const { drafts } = await bridge.listDrafts(state.env?.activeDraftRoot || '');
  state.drafts = drafts || [];
  applyDraftFilter();

  if (state.drafts.length > 0 && !state.selectedDraftPath) {
    // 默认优先选中第一个已开启「复制至草稿」的草稿，其次选最新草稿
    const firstReady = state.drafts.find((d) => d.isSelfContained) || state.drafts[0];
    await selectDraft(firstReady.folderPath, { switchToPack: false });
  } else if (state.selectedDraftPath) {
    const stillExists = state.drafts.some((d) => d.folderPath === state.selectedDraftPath);
    if (stillExists) {
      await selectDraft(state.selectedDraftPath, { switchToPack: false, keepResult: true });
    } else if (state.drafts.length > 0) {
      await selectDraft(state.drafts[0].folderPath, { switchToPack: false });
    }
  }
}

function applyDraftFilter() {
  const kw = $('draft-search-input').value.trim().toLowerCase();
  state.filteredDrafts = kw
    ? state.drafts.filter((d) =>
        d.displayName.toLowerCase().includes(kw) || d.folderName.toLowerCase().includes(kw)
      )
    : state.drafts;

  $('draft-count-text').textContent = String(state.filteredDrafts.length);
  renderDraftList();
}

function renderDraftList() {
  const el = $('draft-list');
  if (!state.filteredDrafts.length) {
    el.innerHTML = '<div class="rail-empty">未找到草稿</div>';
    return;
  }

  el.innerHTML = state.filteredDrafts
    .map((d) => {
      const selected = state.activeTab === 'pack' && d.folderPath === state.selectedDraftPath;
      const thumb = d.hasCover
        ? `<img class="draft-mini-thumb" src="${bridge.getDraftCoverUrl(d.folderPath)}" alt="" loading="lazy" onerror="this.style.display='none'" />`
        : '<span class="draft-mini-dot">✦</span>';
      const dateStr = formatCompactDate(d.lastModifiedMs);
      const readyDot = d.isSelfContained ? '<span class="ready-dot" title="已开启复制至草稿，可直接打包"></span>' : '';
      return `
        <button class="draft-item ${selected ? 'is-selected' : ''}" data-path="${escapeHtml(d.folderPath)}" type="button" title="${escapeHtml(d.displayName)}">
          <span class="draft-item-left">
            ${thumb}
            <span class="draft-item-name">${escapeHtml(d.displayName)}</span>
          </span>
          <span class="draft-item-right">
            ${readyDot}
            <span class="draft-item-date">${escapeHtml(dateStr)}</span>
          </span>
        </button>
      `;
    })
    .join('');

  el.querySelectorAll('.draft-item').forEach((btn) => {
    btn.addEventListener('click', () => selectDraft(btn.dataset.path, { switchToPack: true }));
  });
}

async function selectDraft(folderPath, { switchToPack = true, keepResult = false } = {}) {
  state.selectedDraftPath = folderPath;
  if (switchToPack && state.activeTab !== 'pack') {
    switchTab('pack');
  }
  if (!keepResult) {
    state.lastPackResult = null;
    $('pack-result-box').classList.add('is-hidden');
    $('pack-progress-box').classList.add('is-hidden');
  }
  renderDraftList();

  try {
    const { detail } = await bridge.inspectDraft(folderPath);
    state.currentDetail = detail;
    state.assetFilter = 'all';
    state.selectedFonts = new Set(
      (detail.userFonts || []).filter((f) => f.exists).map((f) => f.path)
    );
    renderPackWorkspace();
  } catch (err) {
    showToast(`读取草稿失败：${err.message}`, 'error', 3600);
  }
}

function updateEstimatedStats() {
  const d = state.currentDetail;
  if (!d) return;

  const excludeMatting = $('opt-exclude-matting').checked;
  const fontsBytes = (d.userFonts || [])
    .filter((f) => f.exists && state.selectedFonts.has(f.path))
    .reduce((s, f) => s + (f.sizeBytes || 0), 0);
  const estBytes = Math.max(0, d.coreSizeBytes - (excludeMatting ? d.mattingSizeBytes : 0)) + fontsBytes;

  $('ready-stat-local').textContent = d.embeddedLocalFiles > 0
    ? `${d.embeddedLocalFiles} 个（${formatBytes(d.embeddedLocalBytes)}）`
    : '无外部音视频';
  $('ready-stat-size').textContent = `约 ${formatBytes(estBytes)}`;
  $('ready-stat-fonts').textContent = state.selectedFonts.size > 0 ? `${state.selectedFonts.size} 个` : '无';

  const parts = [];
  if ($('opt-exclude-backup').checked) parts.push('自动清理备份');
  if (state.selectedFonts.size > 0) parts.push(`带走 ${state.selectedFonts.size} 个字体`);
  $('fold-summary-tag').textContent = parts.length ? parts.join(' · ') : '已按默认设置';
}

function renderPackWorkspace() {
  const d = state.currentDetail;
  if (!d) {
    $('pack-empty-placeholder').classList.remove('is-hidden');
    $('pack-workspace').classList.add('is-hidden');
    return;
  }

  $('pack-empty-placeholder').classList.add('is-hidden');
  $('pack-workspace').classList.remove('is-hidden');

  const coverImg = $('detail-cover');
  const coverFb = $('detail-cover-fallback');
  if (d.hasCover) {
    coverImg.src = bridge.getDraftCoverUrl(d.folderPath);
    coverImg.classList.remove('is-hidden');
    coverFb.classList.add('is-hidden');
  } else {
    coverImg.classList.add('is-hidden');
    coverFb.classList.remove('is-hidden');
  }

  $('detail-name').textContent = d.displayName;
  $('detail-ready-badge').classList.toggle('is-hidden', !d.readyToPack);
  $('detail-unready-badge').classList.toggle('is-hidden', d.readyToPack);
  $('detail-lock-badge').classList.toggle('is-hidden', !d.isLocked);

  if (d.isSelfContained) {
    $('detail-friendly-meta').textContent =
      `草稿总大小 ${formatBytes(d.coreSizeBytes)} · 已内置 ${d.embeddedLocalFiles} 个完整素材，换电脑打开免重链`;
  } else if (d.hasUncopiedExternalMedia) {
    $('detail-friendly-meta').textContent =
      `检测到 ${d.externalMediaRefCount} 个未内置素材，请先在剪映里开启「复制至草稿」`;
    $('unready-card-desc').textContent =
      `检测到 ${d.externalMediaRefCount} 个音视频素材仍在原硬盘上，请按图示在剪映里勾选「复制至草稿」并保存，换电脑打开不丢素材。`;
  } else {
    $('detail-friendly-meta').textContent = `草稿大小 ${formatBytes(d.coreSizeBytes)} · 可直接打包`;
  }

  $('pack-ready-card').classList.toggle('is-hidden', !d.readyToPack);
  $('pack-unready-card').classList.toggle('is-hidden', d.readyToPack);
  $('pack-locked-tip').classList.toggle('is-hidden', !d.isLocked);
  $('pack-fold-card').classList.toggle('is-hidden', !d.readyToPack);

  $('btn-start-pack').disabled = !d.readyToPack || state.isPacking;
  syncExportModeHint();

  $('hint-backup-save').textContent = d.backupSizeBytes > 0
    ? `可省下 ${formatBytes(d.backupSizeBytes)} 空间，不影响正常剪辑`
    : '当前草稿没有多余的备份文件';
  $('hint-matting-save').textContent = d.mattingSizeBytes > 0
    ? `当前包含 ${formatBytes(d.mattingSizeBytes)} 抠像数据，默认保留以免换电脑重算`
    : '当前草稿没有抠像缓存';

  renderFontsSection();
  renderAssetInventory();
  updateEstimatedStats();
}

const ASSET_CAT_ORDER = { video: 1, audio: 2, image: 3, subtitle: 4, font: 5, other: 6 };

function sortAssetItems(list) {
  return [...list].sort((a, b) => {
    const ca = ASSET_CAT_ORDER[a.category] || 9;
    const cb = ASSET_CAT_ORDER[b.category] || 9;
    if (ca !== cb) return ca - cb;
    return String(a.displayName || '').localeCompare(String(b.displayName || ''), 'zh-CN');
  });
}

function getUnifiedInventoryItems() {
  const d = state.currentDetail;
  if (!d) return [];
  const items = [];
  for (const it of d.embeddedItems || []) {
    items.push({
      category: it.category || 'other',
      categoryLabel: it.categoryLabel || '其他',
      displayName: it.displayName,
      sizeBytes: it.sizeBytes || 0,
      statusText: '已在草稿内',
      statusClass: 'tag-green',
    });
  }
  for (const f of d.userFonts || []) {
    if (!f.exists || !state.selectedFonts.has(f.path)) continue;
    items.push({
      category: 'font',
      categoryLabel: '字体',
      displayName: f.name,
      sizeBytes: f.sizeBytes || 0,
      statusText: '随包带走',
      statusClass: 'tag-blue',
    });
  }
  return sortAssetItems(items);
}

function renderAssetInventory() {
  const sec = $('asset-inventory-section');
  const filtersEl = $('asset-cat-filters');
  const listEl = $('asset-inventory-list');
  const allItems = getUnifiedInventoryItems();

  if (!allItems.length) {
    sec.classList.add('is-hidden');
    return;
  }
  sec.classList.remove('is-hidden');

  const counts = { all: allItems.length, video: 0, audio: 0, image: 0, subtitle: 0, font: 0, other: 0 };
  for (const it of allItems) {
    counts[it.category] = (counts[it.category] || 0) + 1;
  }

  const filterDefs = [
    { key: 'all', label: '全部' },
    { key: 'video', label: '视频' },
    { key: 'audio', label: '音频' },
    { key: 'image', label: '图片' },
    { key: 'subtitle', label: '字幕' },
    { key: 'font', label: '字体' },
    { key: 'other', label: '其他' },
  ].filter((f) => f.key === 'all' || counts[f.key] > 0);

  if (state.assetFilter !== 'all' && !counts[state.assetFilter]) {
    state.assetFilter = 'all';
  }

  filtersEl.innerHTML = filterDefs
    .map((f) => `
      <button class="cat-filter-btn ${state.assetFilter === f.key ? 'is-active' : ''}" data-cat="${f.key}" type="button">
        ${f.label} (${counts[f.key]})
      </button>
    `)
    .join('');

  filtersEl.querySelectorAll('.cat-filter-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.assetFilter = btn.dataset.cat;
      renderAssetInventory();
    });
  });

  const visible = state.assetFilter === 'all'
    ? allItems
    : allItems.filter((it) => it.category === state.assetFilter);

  listEl.innerHTML = visible
    .map((it) => `
      <div class="asset-row">
        <span class="asset-cat-pill cat-${escapeHtml(it.category)}">${escapeHtml(it.categoryLabel)}</span>
        <span class="asset-name" title="${escapeHtml(it.displayName)}">${escapeHtml(it.displayName)}</span>
        <span class="tag ${it.statusClass}">${it.statusText}</span>
        <span class="asset-size">${formatBytes(it.sizeBytes)}</span>
      </div>
    `)
    .join('');
}

function renderFontsSection() {
  const fonts = (state.currentDetail?.userFonts || []).filter((f) => f.exists);
  const sec = $('fonts-section');
  if (!fonts.length) {
    sec.classList.add('is-hidden');
    return;
  }
  sec.classList.remove('is-hidden');
  $('fonts-count-text').textContent = `已选 ${state.selectedFonts.size} / ${fonts.length} 个`;

  const container = $('fonts-chip-list');
  container.innerHTML = fonts
    .map((f) => {
      const checked = state.selectedFonts.has(f.path);
      return `
        <label class="font-chip" title="${escapeHtml(f.path)}">
          <input type="checkbox" data-font-path="${escapeHtml(f.path)}" ${checked ? 'checked' : ''} />
          <span>${escapeHtml(f.name)}</span>
          <span class="muted-num">${formatBytes(f.sizeBytes)}</span>
        </label>
      `;
    })
    .join('');

  container.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
    cb.addEventListener('change', () => {
      const p = cb.dataset.fontPath;
      if (cb.checked) state.selectedFonts.add(p);
      else state.selectedFonts.delete(p);
      $('fonts-count-text').textContent = `已选 ${state.selectedFonts.size} / ${fonts.length} 个`;
      renderAssetInventory();
      updateEstimatedStats();
    });
  });
}

async function handleRecheckCurrentDraft(btn) {
  if (!state.selectedDraftPath) return;
  const orig = btn.textContent;
  btn.disabled = true;
  btn.textContent = '检测中…';
  try {
    await refreshDraftList();
    const d = state.currentDetail;
    if (d?.isSelfContained) {
      showToast(`检测通过！已识别到 ${d.embeddedLocalFiles} 个内置素材，现在可以直接打包`, 'success', 3400);
    } else if (d?.hasUncopiedExternalMedia) {
      showToast('暂未检测到内置素材，请确认在剪映里已点「保存」并等待复制完成', 'warn', 3800);
    } else {
      showToast('草稿状态已刷新', 'info');
    }
  } finally {
    btn.disabled = false;
    btn.textContent = orig;
  }
}

/* ==================== 打包执行（每次手动选位置，取消绝不落盘） ==================== */
async function handleStartPack() {
  if (state.isPacking || !state.currentDetail || !state.currentDetail.readyToPack) return;

  const btn = $('btn-start-pack');
  let chosenZipPath = '';

  state.isPacking = true;
  btn.disabled = true;

  try {
    btn.textContent = '选择位置…';
    const defaultName = `${state.currentDetail.displayName}_剪映草稿包.zip`;
    const dlg = await bridge.saveZipDialog(
      '选择压缩包保存位置',
      defaultName,
      ''
    );
    if (dlg.cancelled || !dlg.path) {
      showToast('已取消保存，没有生成任何文件', 'info');
      return;
    }
    chosenZipPath = dlg.path;

    btn.textContent = '打包中…';
    $('pack-result-box').classList.add('is-hidden');
    $('pack-progress-box').classList.remove('is-hidden');
    $('pack-progress-bar').style.width = '3%';
    $('pack-progress-pct').textContent = '0%';
    $('pack-progress-phase').textContent = '正在准备草稿文件…';
    $('pack-progress-file').textContent = '';

    const selectedFonts = (state.currentDetail.userFonts || [])
      .filter((f) => f.exists && state.selectedFonts.has(f.path))
      .map((f) => ({ name: f.name, path: f.path }));

    const { job } = await bridge.startPack({
      draftPath: state.currentDetail.folderPath,
      draftName: state.currentDetail.displayName,
      sourceVersion: state.env?.activeVersion || '6.0.1',
      rootMetaEntry: state.currentDetail.rootMetaEntry,
      embeddedItems: state.currentDetail.embeddedItems || [],
      mediaFiles: [],
      fontFiles: selectedFonts,
      excludeBackup: $('opt-exclude-backup').checked,
      excludeMatting: $('opt-exclude-matting').checked,
      outputZipPath: chosenZipPath,
    });

    const finalJob = await pollJob(job.id, (j) => {
      $('pack-progress-phase').textContent = j.phase || '正在打包…';
      $('pack-progress-pct').textContent = `${j.progress}%`;
      $('pack-progress-bar').style.width = `${j.progress}%`;
      $('pack-progress-file').textContent = j.currentFile ? `正在处理：${j.currentFile}` : '';
    });

    const res = finalJob.result;
    state.lastPackResult = res;
    const localCount = state.currentDetail.embeddedLocalFiles || 0;
    const fontPart = res.fontCount > 0 ? ` · ${res.fontCount} 个字体` : '';
    $('pack-result-summary').textContent =
      `共 ${formatBytes(res.zipSizeBytes)}（含 ${localCount} 个内置素材${fontPart}），耗时 ${(res.elapsedMs / 1000).toFixed(1)} 秒`;
    $('pack-result-path').textContent = res.outputZipPath;
    $('pack-result-path').title = res.outputZipPath;
    $('pack-result-box').classList.remove('is-hidden');

    showToast(`打包完成（${formatBytes(res.zipSizeBytes)}），可直接发给新电脑`, 'success', 3600);
  } catch (err) {
    showToast(`打包失败：${err.message}`, 'error', 4200);
  } finally {
    state.isPacking = false;
    btn.disabled = !state.currentDetail?.readyToPack;
    btn.textContent = '打包成压缩包';
  }
}

/* ==================== 导入到剪映 ==================== */
let conflictTimer = null;

async function loadImportZipByPath(zipPath, { autoSwitchTab = false } = {}) {
  const cleanPath = String(zipPath || '').trim();
  if (!cleanPath) return;
  if (!cleanPath.toLowerCase().endsWith('.zip')) {
    showToast('请拖入或选择 .zip 格式的剪映草稿压缩包', 'warn', 3200);
    return;
  }
  if (autoSwitchTab && state.activeTab !== 'import') {
    switchTab('import');
  }

  const btn = $('btn-pick-import-zip');
  btn.disabled = true;
  btn.textContent = '读取中…';
  try {
    // 每次选包/拖包前实时同步一次剪映当前草稿目录，确保绝非缓存旧路径
    await syncLiveJianyingEnv();

    const { info } = await bridge.inspectPackageZip(cleanPath);
    state.importZipInfo = info;
    state.lastImportResult = null;
    $('import-result-box').classList.add('is-hidden');
    $('import-progress-box').classList.add('is-hidden');
    renderImportPackageInfo();
    showToast(`已读取草稿包：${info.draftName}`, 'success');
  } catch (err) {
    showToast(`无法读取该压缩包：${err.message}`, 'error', 4000);
  } finally {
    btn.disabled = false;
    btn.textContent = state.importZipInfo ? '换一个包' : '选择压缩包';
  }
}

async function handlePickImportZip() {
  const btn = $('btn-pick-import-zip');
  btn.disabled = true;
  btn.textContent = '读取中…';
  try {
    const dlg = await bridge.openZipDialog(
      '选择收到的剪映草稿压缩包 (.zip)',
      state.settings?.defaultExportDir || ''
    );
    if (dlg.cancelled || !dlg.path) {
      showToast('已取消选择', 'info');
      return;
    }
    await loadImportZipByPath(dlg.path);
  } catch (err) {
    showToast(`无法读取该压缩包：${err.message}`, 'error', 4000);
  } finally {
    btn.disabled = false;
    btn.textContent = state.importZipInfo ? '换一个包' : '选择压缩包';
  }
}

function setDropVisualState(active) {
  const overlay = $('drop-overlay');
  const zone = $('import-zip-empty');
  if (overlay) overlay.classList.toggle('is-hidden', !active);
  if (zone) zone.classList.toggle('is-dragover', Boolean(active));
}

function bindDragAndDropImport() {
  // 1. Tauri 桌面端原生系统级拖拽（零拷贝直读本机真实完整路径）
  if (bridge.getRuntimeMode() === 'tauri') {
    bridge.onNativeFileDrop({
      onEnter() {
        setDropVisualState(true);
      },
      onLeave() {
        setDropVisualState(false);
      },
      async onDrop(paths) {
        setDropVisualState(false);
        if (!Array.isArray(paths) || paths.length === 0) return;
        const zipPath = paths.find((p) => String(p).toLowerCase().endsWith('.zip')) || paths[0];
        await loadImportZipByPath(zipPath, { autoSwitchTab: true });
      },
    });
  }

  // 2. 网页预览 / 演示模式 HTML5 拖拽（全窗口支持，阻止浏览器默认下载行为）
  let dragDepth = 0;
  const hasFiles = (e) => {
    const types = e.dataTransfer?.types;
    return Boolean(types && Array.from(types).includes('Files'));
  };

  window.addEventListener('dragenter', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth += 1;
    setDropVisualState(true);
  });

  window.addEventListener('dragover', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  });

  window.addEventListener('dragleave', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) {
      setDropVisualState(false);
    }
  });

  window.addEventListener('drop', async (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth = 0;
    setDropVisualState(false);

    // Tauri 模式下已由 onNativeFileDrop 零拷贝处理，避免重复触发
    if (bridge.getRuntimeMode() === 'tauri') return;

    const files = Array.from(e.dataTransfer?.files || []);
    if (!files.length) return;
    const zipFile = files.find((f) => String(f.name || '').toLowerCase().endsWith('.zip')) || files[0];
    if (!String(zipFile.name || '').toLowerCase().endsWith('.zip')) {
      showToast('请拖入 .zip 格式的剪映草稿压缩包', 'warn', 3200);
      return;
    }

    if (state.activeTab !== 'import') {
      switchTab('import');
    }
    const btn = $('btn-pick-import-zip');
    btn.disabled = true;
    btn.textContent = '读取中…';
    try {
      const { zipPath } = await bridge.uploadDroppedZip(zipFile);
      await loadImportZipByPath(zipPath, { autoSwitchTab: true });
    } catch (err) {
      showToast(`无法读取拖入的压缩包：${err.message}`, 'error', 4000);
    } finally {
      btn.disabled = false;
      btn.textContent = state.importZipInfo ? '换一个包' : '选择压缩包';
    }
  });
}

function renderImportPackageInfo() {
  const info = state.importZipInfo;
  if (!info) return;

  const hasLegacyMedia = (info.mediaEntries || []).length > 0;
  const embeddedCount = info.embeddedLocalCount || info.manifest?.stats?.embeddedLocalCount || 0;

  $('import-zip-empty').classList.add('is-hidden');
  $('import-zip-info').classList.remove('is-hidden');
  $('import-config-card').classList.remove('is-muted-card');
  $('btn-start-import').disabled = false;

  $('pkg-draft-name').textContent = info.draftName;
  $('pkg-zip-path').textContent = info.zipPath;
  $('pkg-zip-path').title = info.zipPath;
  $('pkg-selfcontained-badge').classList.toggle('is-hidden', embeddedCount === 0);

  $('pkg-draft-stats').textContent = formatBytes(info.draftBytes);
  if (embeddedCount > 0) {
    $('pkg-media-stats').textContent = `已内置 ${embeddedCount} 个（免重链）`;
  } else if (hasLegacyMedia) {
    $('pkg-media-stats').textContent = `含 ${info.mediaEntries.length} 个独立素材`;
  } else {
    $('pkg-media-stats').textContent = '纯草稿文件';
  }
  $('pkg-font-stats').textContent = info.fontEntries.length > 0 ? `${info.fontEntries.length} 个` : '无';

  const pkgPreview = $('pkg-asset-preview');
  const pkgAssetList = $('pkg-asset-list');
  const fontManifestByFile = new Map(
    (info.manifest?.fontManifest || []).map((fm) => [String(fm.fileName || '').toLowerCase(), fm.name])
  );
  const pkgAssets = sortAssetItems([
    ...(info.embeddedManifest || []).map((it) => ({
      category: it.category || 'other',
      categoryLabel: it.categoryLabel || '其他',
      displayName: it.displayName,
      sizeBytes: it.sizeBytes || 0,
      statusText: '内置素材',
      statusClass: 'tag-green',
    })),
    ...(info.fontEntries || []).map((f) => ({
      category: 'font',
      categoryLabel: '字体',
      displayName: fontManifestByFile.get(String(f.fileName || '').toLowerCase()) || f.fileName.replace(/\.(ttf|otf|ttc)$/i, ''),
      sizeBytes: f.sizeBytes || 0,
      statusText: '附带字体',
      statusClass: 'tag-blue',
    })),
  ]);
  if (pkgAssets.length > 0) {
    pkgPreview.classList.remove('is-hidden');
    pkgPreview.classList.remove('is-open');
    const trig = pkgPreview.querySelector('.accordion-trigger');
    if (trig) trig.setAttribute('aria-expanded', 'false');
    $('pkg-asset-preview-summary').textContent = `查看包内包含的素材与字体清单（共 ${pkgAssets.length} 项）`;
    pkgAssetList.innerHTML = pkgAssets
      .map((it) => `
        <div class="asset-row">
          <span class="asset-cat-pill cat-${escapeHtml(it.category)}">${escapeHtml(it.categoryLabel)}</span>
          <span class="asset-name" title="${escapeHtml(it.displayName)}">${escapeHtml(it.displayName)}</span>
          <span class="tag ${it.statusClass}">${it.statusText}</span>
          <span class="asset-size">${formatBytes(it.sizeBytes)}</span>
        </div>
      `)
      .join('');
  } else {
    pkgPreview.classList.add('is-hidden');
  }

  const verBadge = $('pkg-ver-badge');
  const localVer = state.env?.activeVersion || '';
  if (localVer && localVer !== '未检测到' && info.sourceVersion && info.sourceVersion !== '未知') {
    const cmp = compareVersion(localVer, info.sourceVersion);
    if (cmp >= 0) {
      verBadge.className = 'tag tag-green';
      verBadge.textContent = '剪映版本兼容';
    } else {
      verBadge.className = 'tag tag-amber';
      verBadge.textContent = '建议升级本机剪映后再打开';
    }
  } else {
    verBadge.className = 'tag tag-blue';
    verBadge.textContent = '可导入';
  }

  if (!state.importDraftRootManual && state.env?.activeDraftRoot) {
    $('imp-draft-root').value = state.env.activeDraftRoot;
  } else if (!$('imp-draft-root').value && state.env?.activeDraftRoot) {
    $('imp-draft-root').value = state.env.activeDraftRoot;
  }
  $('imp-draft-name').value = info.draftName;
  $('imp-legacy-media-group').classList.toggle('is-hidden', !hasLegacyMedia);
  $('imp-copy-media-wrap').classList.toggle('is-hidden', !hasLegacyMedia);
  $('imp-copy-media').checked = hasLegacyMedia;
  if (hasLegacyMedia) {
    const mediaRoot = state.settings?.defaultImportMediaRoot || '';
    $('imp-media-dir').value = joinWinPath(mediaRoot, info.draftName);
  }
  $('imp-fonts-option').classList.toggle('is-hidden', info.fontEntries.length === 0);

  scheduleConflictCheck();
}

function scheduleConflictCheck() {
  clearTimeout(conflictTimer);
  conflictTimer = setTimeout(async () => {
    const root = $('imp-draft-root').value.trim();
    const name = $('imp-draft-name').value.trim();
    const badge = $('imp-conflict-badge');
    if (!root || !name) {
      badge.className = 'tag tag-neutral conflict-pill';
      badge.textContent = '待填写';
      return;
    }
    try {
      const { exists } = await bridge.checkImportTarget(root, name);
      if (exists) {
        badge.className = 'tag tag-blue conflict-pill';
        badge.textContent = '将存为新副本';
      } else {
        badge.className = 'tag tag-green conflict-pill';
        badge.textContent = '名称可用';
      }
    } catch {
      badge.className = 'tag tag-neutral conflict-pill';
      badge.textContent = '待检测';
    }
  }, 180);
}

async function handleStartImport() {
  if (state.isImporting || !state.importZipInfo) return;

  const targetDraftRoot = $('imp-draft-root').value.trim();
  const targetDraftName = $('imp-draft-name').value.trim() || state.importZipInfo.draftName;
  const hasLegacyMedia = (state.importZipInfo.mediaEntries || []).length > 0;
  const importMedia = hasLegacyMedia && $('imp-copy-media').checked;
  const targetMediaDir = importMedia ? $('imp-media-dir').value.trim() : '';
  const installFonts = !$('imp-fonts-option').classList.contains('is-hidden') && $('imp-install-fonts').checked;
  // 始终采用最安全的自动保留新副本策略，绝不覆盖用户原有草稿
  const conflictMode = 'rename';

  if (!targetDraftRoot) {
    showToast('未找到剪映草稿文件夹，请在高级位置设置里手动选择', 'warn');
    return;
  }
  if (importMedia && !targetMediaDir) {
    showToast('请先选择素材要放到哪个文件夹', 'warn');
    return;
  }

  const btn = $('btn-start-import');
  state.isImporting = true;
  btn.disabled = true;
  btn.textContent = '导入中…';

  $('import-result-box').classList.add('is-hidden');
  $('import-progress-box').classList.remove('is-hidden');
  $('import-progress-bar').style.width = '3%';
  $('import-progress-pct').textContent = '0%';
  $('import-progress-phase').textContent = '正在准备导入…';
  $('import-progress-file').textContent = '';

  try {
    const { job } = await bridge.startImport({
      zipPath: state.importZipInfo.zipPath,
      targetDraftRoot,
      targetDraftName,
      conflictMode,
      targetMediaDir,
      importMedia,
      installFonts,
    });

    const finalJob = await pollJob(job.id, (j) => {
      $('import-progress-phase').textContent = j.phase || '正在导入…';
      $('import-progress-pct').textContent = `${j.progress}%`;
      $('import-progress-bar').style.width = `${j.progress}%`;
      $('import-progress-file').textContent = j.currentFile ? `正在写入：${j.currentFile}` : '';
    });

    const res = finalJob.result;
    state.lastImportResult = res;

    const fontPart = res.installedFonts?.length ? `，同时装好了 ${res.installedFonts.length} 个字体` : '';
    $('import-result-summary').textContent = `草稿「${res.finalDraftName}」已放进剪映${fontPart}`;

    const isLegacyRelink = res.extractedMediaFiles > 0 && res.targetMediaDir;
    $('imp-direct-guide').classList.toggle('is-hidden', Boolean(isLegacyRelink));
    $('imp-res-media-row').classList.toggle('is-hidden', !isLegacyRelink);
    $('imp-relink-guide').classList.toggle('is-hidden', !isLegacyRelink);
    if (isLegacyRelink) {
      $('imp-res-media-path').textContent = res.targetMediaDir;
      $('imp-res-media-path').title = res.targetMediaDir;
    }

    $('import-result-box').classList.remove('is-hidden');
    scheduleConflictCheck();
    await refreshDraftList();
    showToast(`「${res.finalDraftName}」已导入剪映，重启剪映即可打开`, 'success', 3800);
  } catch (err) {
    showToast(`导入失败：${err.message}`, 'error', 4200);
  } finally {
    state.isImporting = false;
    btn.disabled = false;
    btn.textContent = '一键导入到剪映';
  }
}

/* ==================== 通用操作 ==================== */
async function copyTextWithButtonFeedback(btn, text, successMsg) {
  if (!text) return;
  const orig = btn.textContent;
  try {
    await bridge.copyToClipboard(text);
    btn.textContent = '已复制';
    showToast(successMsg || '已复制到剪贴板', 'success');
    setTimeout(() => { btn.textContent = orig; }, 1400);
  } catch (err) {
    showToast(`复制失败：${err.message}`, 'error');
  }
}

/* ==================== 反重力风格内嵌目录/文件/另存为选择器 ==================== */
function initFallbackPicker() {
  const backdrop = $('picker-backdrop');
  const titleEl = $('picker-title');
  const hintEl = $('picker-hint');
  const quickEl = $('picker-quick-pills');
  const driveEl = $('picker-drive-pills');
  const btnUp = $('picker-btn-up');
  const pathInput = $('picker-path-input');
  const btnMkdir = $('picker-btn-mkdir');
  const entriesEl = $('picker-entries');
  const fnRow = $('picker-filename-row');
  const fnInput = $('picker-filename-input');
  const noteEl = $('picker-selection-note');
  const btnCancel = $('picker-btn-cancel');
  const btnCloseX = $('picker-close-x');
  const btnConfirm = $('picker-btn-confirm');

  let activeSession = null;

  function closeWith(result) {
    if (!activeSession) return;
    const resolve = activeSession.resolve;
    activeSession = null;
    backdrop.classList.add('is-hidden');
    resolve(result);
  }

  function updateFooterState() {
    if (!activeSession) return;
    const { mode, currentDir, selectedFiles } = activeSession;
    if (mode === 'folder') {
      noteEl.textContent = `当前目录：${currentDir}`;
      btnConfirm.disabled = !currentDir;
      btnConfirm.textContent = '选择此文件夹';
    } else if (mode === 'save-zip') {
      const fn = fnInput.value.trim();
      noteEl.textContent = fn ? '将保存至当前目录' : '请输入压缩包文件名';
      btnConfirm.disabled = !currentDir || !fn;
      btnConfirm.textContent = '保存到这里';
    } else if (mode === 'open-zip') {
      const chosen = selectedFiles[0];
      noteEl.textContent = chosen ? `已选：${chosen.name}` : '请点选一个 .zip 压缩包';
      btnConfirm.disabled = !chosen;
      btnConfirm.textContent = '选择此压缩包';
    }
  }

  async function navigateTo(targetDir) {
    if (!activeSession) return;
    const { mode } = activeSession;
    entriesEl.innerHTML =
      '<div class="empty-inline loading-inline"><span class="loading-spinner" aria-hidden="true"></span><span>正在读取目录…</span></div>';
    try {
      const data = await bridge.browseFs(targetDir, mode);
      if (!activeSession) return;
      activeSession.currentDir = data.currentDir;
      activeSession.parentDir = data.parentDir;
      activeSession.selectedFiles = [];
      pathInput.value = data.currentDir;
      btnUp.disabled = !data.parentDir;

      quickEl.innerHTML = (data.quickDirs || [])
        .map((q) => `<button class="picker-pill" data-go="${escapeHtml(q.path)}" type="button">${escapeHtml(q.label)}</button>`)
        .join('');
      driveEl.innerHTML = (data.drives || [])
        .map((d) => `<button class="picker-pill" data-go="${escapeHtml(d)}" type="button">${escapeHtml(d)}</button>`)
        .join('');

      [quickEl, driveEl].forEach((wrap) => {
        wrap.querySelectorAll('button[data-go]').forEach((b) => {
          b.addEventListener('click', () => navigateTo(b.dataset.go));
        });
      });

      const rows = [];
      for (const dir of data.dirs || []) {
        rows.push(`
          <button class="picker-row" data-type="dir" data-path="${escapeHtml(dir.path)}" type="button">
            <span class="picker-row-left">
              <span>📁</span>
              <span class="picker-row-name">${escapeHtml(dir.name)}</span>
            </span>
            <span class="muted-num">进入</span>
          </button>
        `);
      }
      for (const file of data.files || []) {
        rows.push(`
          <button class="picker-row" data-type="file" data-path="${escapeHtml(file.path)}" data-name="${escapeHtml(file.name)}" data-size="${file.sizeBytes}" type="button">
            <span class="picker-row-left">
              <span>📦</span>
              <span class="picker-row-name">${escapeHtml(file.name)}</span>
            </span>
            <span class="muted-num">${formatBytes(file.sizeBytes)}</span>
          </button>
        `);
      }

      entriesEl.innerHTML = rows.length
        ? rows.join('')
        : '<div class="empty-inline">这个文件夹下没有子文件夹或 .zip 压缩包</div>';

      entriesEl.querySelectorAll('.picker-row').forEach((row) => {
        row.addEventListener('click', () => {
          if (!activeSession) return;
          if (row.dataset.type === 'dir') {
            navigateTo(row.dataset.path);
            return;
          }
          if (mode === 'save-zip') {
            fnInput.value = row.dataset.name;
            updateFooterState();
            return;
          }
          if (mode === 'open-zip') {
            entriesEl.querySelectorAll('.picker-row.is-selected').forEach((r) => r.classList.remove('is-selected'));
            row.classList.add('is-selected');
            activeSession.selectedFiles = [{ name: row.dataset.name, path: row.dataset.path }];
            updateFooterState();
          }
        });

        row.addEventListener('dblclick', () => {
          if (activeSession?.mode === 'open-zip' && row.dataset.type === 'file') {
            closeWith({ cancelled: false, path: row.dataset.path });
          }
        });
      });

      updateFooterState();
    } catch (err) {
      entriesEl.innerHTML = `<div class="empty-inline">读取目录失败：${escapeHtml(err.message)}</div>`;
    }
  }

  btnUp.addEventListener('click', () => {
    if (activeSession?.parentDir) navigateTo(activeSession.parentDir);
  });

  pathInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && pathInput.value.trim()) navigateTo(pathInput.value.trim());
  });

  btnMkdir.addEventListener('click', async () => {
    if (!activeSession?.currentDir) return;
    const folderName = window.prompt('请输入新建文件夹名称：', '剪映草稿包');
    if (!folderName || !folderName.trim()) return;
    try {
      const res = await bridge.createDir(activeSession.currentDir, folderName.trim());
      await navigateTo(res.path);
    } catch (err) {
      showToast(`新建文件夹失败：${err.message}`, 'error');
    }
  });

  fnInput.addEventListener('input', updateFooterState);
  btnCancel.addEventListener('click', () => closeWith({ cancelled: true, path: null, items: [] }));
  btnCloseX.addEventListener('click', () => closeWith({ cancelled: true, path: null, items: [] }));
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) closeWith({ cancelled: true, path: null, items: [] });
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && activeSession) closeWith({ cancelled: true, path: null, items: [] });
  });

  btnConfirm.addEventListener('click', () => {
    if (!activeSession) return;
    const { mode, currentDir, selectedFiles } = activeSession;
    if (mode === 'folder') {
      closeWith({ cancelled: false, path: currentDir });
    } else if (mode === 'save-zip') {
      let fn = fnInput.value.trim();
      if (!fn) return;
      if (!fn.toLowerCase().endsWith('.zip')) fn += '.zip';
      closeWith({ cancelled: false, path: joinWinPath(currentDir, fn) });
    } else if (mode === 'open-zip') {
      if (!selectedFiles[0]) return;
      closeWith({ cancelled: false, path: selectedFiles[0].path });
    }
  });

  bridge.setFallbackPicker(({ mode, title, defaultName, initialDir }) => {
    return new Promise((resolve) => {
      activeSession = { mode, currentDir: '', parentDir: '', selectedFiles: [], resolve };
      titleEl.textContent = title || '选择位置';
      if (mode === 'save-zip') {
        hintEl.textContent = '选择保存文件夹并确认压缩包文件名，点「取消」不会生成任何文件';
        fnRow.classList.remove('is-hidden');
        fnInput.value = defaultName || '剪映草稿包.zip';
      } else if (mode === 'open-zip') {
        hintEl.textContent = '进入压缩包所在文件夹，点选或双击对应的 .zip 文件';
        fnRow.classList.add('is-hidden');
      } else {
        hintEl.textContent = '点击文件夹进入目标目录，然后点击右下角「选择此文件夹」';
        fnRow.classList.add('is-hidden');
      }
      backdrop.classList.remove('is-hidden');
      navigateTo(initialDir || '');
    });
  });
}

function initAccordions() {
  document.querySelectorAll('.accordion > .accordion-trigger').forEach((trigger) => {
    trigger.addEventListener('click', () => {
      const box = trigger.closest('.accordion');
      if (!box) return;
      const opening = !box.classList.contains('is-open');
      box.classList.toggle('is-open', opening);
      trigger.setAttribute('aria-expanded', String(opening));
    });
  });
}

function bindEvents() {
  mountTutorialSvgs();
  initAccordions();
  initFallbackPicker();

  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  $('btn-refresh-env').addEventListener('click', () => loadEnvAndDrafts({ notify: true }));
  $('draft-search-input').addEventListener('input', applyDraftFilter);

  $('btn-recheck-draft').addEventListener('click', () => handleRecheckCurrentDraft($('btn-recheck-draft')));
  $('btn-recheck-after-copy').addEventListener('click', () => handleRecheckCurrentDraft($('btn-recheck-after-copy')));
  $('btn-jump-full-guide').addEventListener('click', () => switchTab('guide'));

  $('btn-open-draft-dir').addEventListener('click', async () => {
    if (!state.currentDetail) return;
    try {
      await bridge.revealInExplorer(state.currentDetail.folderPath);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  $('opt-exclude-backup').addEventListener('change', updateEstimatedStats);
  $('opt-exclude-matting').addEventListener('change', updateEstimatedStats);
  $('btn-start-pack').addEventListener('click', handleStartPack);

  $('btn-copy-pack-path').addEventListener('click', () => {
    copyTextWithButtonFeedback($('btn-copy-pack-path'), state.lastPackResult?.outputZipPath, '已复制压缩包路径');
  });

  $('btn-reveal-pack-zip').addEventListener('click', async () => {
    if (!state.lastPackResult?.outputZipPath) return;
    try {
      await bridge.revealInExplorer(state.lastPackResult.outputZipPath);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // 导入页
  $('btn-pick-import-zip').addEventListener('click', handlePickImportZip);
  $('import-zip-empty').addEventListener('click', handlePickImportZip);
  $('imp-draft-root').addEventListener('input', () => {
    state.importDraftRootManual = Boolean($('imp-draft-root').value.trim());
    scheduleConflictCheck();
  });
  $('imp-draft-name').addEventListener('input', scheduleConflictCheck);

  $('btn-pick-imp-draft-root').addEventListener('click', async () => {
    const dlg = await bridge.pickFolder('选择剪映草稿文件夹', $('imp-draft-root').value.trim());
    if (dlg.cancelled || !dlg.path) return;
    state.importDraftRootManual = true;
    $('imp-draft-root').value = dlg.path;
    scheduleConflictCheck();
  });

  $('btn-pick-imp-media-dir').addEventListener('click', async () => {
    const dlg = await bridge.pickFolder('选择新电脑存放素材的文件夹', $('imp-media-dir').value.trim());
    if (dlg.cancelled || !dlg.path) return;
    $('imp-media-dir').value = dlg.path;
  });

  $('btn-start-import').addEventListener('click', handleStartImport);

  $('btn-open-imp-draft').addEventListener('click', async () => {
    if (!state.lastImportResult?.targetDraftPath) return;
    try {
      await bridge.revealInExplorer(state.lastImportResult.targetDraftPath);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  $('btn-copy-imp-media').addEventListener('click', () => {
    copyTextWithButtonFeedback($('btn-copy-imp-media'), state.lastImportResult?.targetMediaDir, '已复制素材路径');
  });

  $('btn-open-imp-media').addEventListener('click', async () => {
    if (!state.lastImportResult?.targetMediaDir) return;
    try {
      await bridge.revealInExplorer(state.lastImportResult.targetMediaDir);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // 教程页快捷跳转
  $('btn-guide-to-pack').addEventListener('click', () => switchTab('pack'));
  $('btn-guide-to-import').addEventListener('click', () => switchTab('import'));

  // 本机环境页
  $('btn-settings-redetect').addEventListener('click', async () => {
    const btn = $('btn-settings-redetect');
    btn.disabled = true;
    btn.textContent = '检测中…';
    try {
      await loadEnvAndDrafts({ notify: true });
    } finally {
      btn.disabled = false;
      btn.textContent = '重新检测';
    }
  });

  $('btn-settings-open-draft-root').addEventListener('click', async () => {
    if (!state.env?.activeDraftRoot) return;
    try {
      await bridge.revealInExplorer(state.env.activeDraftRoot);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  const ghLink = $('author-github-link');
  if (ghLink) {
    if (AUTHOR_GITHUB_URL) {
      ghLink.setAttribute('href', AUTHOR_GITHUB_URL);
    } else {
      ghLink.removeAttribute('href');
    }
    ghLink.addEventListener('click', async (e) => {
      const url = AUTHOR_GITHUB_URL.trim();
      if (!url) {
        e.preventDefault();
        showToast('开源仓库链接暂未配置，后续填入后点击即可跳转', 'info');
        return;
      }
      if (bridge.getRuntimeMode() === 'tauri') {
        e.preventDefault();
        try {
          await bridge.openExternalUrl(url);
        } catch (err) {
          showToast(err.message, 'error');
        }
      }
    });
  }
}

bindEvents();
bindDragAndDropImport();
loadEnvAndDrafts();
