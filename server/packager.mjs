import archiver from 'archiver';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import yauzl from 'yauzl';
import { installUserFont } from './dialogs.mjs';
import { classifyMediaExt, mergeRootMetaInfo, STORE_ONLY_EXTENSIONS } from './jianying.mjs';

const jobs = new Map();

export function getJob(jobId) {
  return jobs.get(jobId) || null;
}

function createJob(type) {
  const id = crypto.randomUUID().slice(0, 12);
  const job = {
    id,
    type,
    status: 'running', // running | completed | failed
    phase: '准备中…',
    progress: 0,
    currentFile: '',
    processedBytes: 0,
    totalBytes: 0,
    startedAt: Date.now(),
    finishedAt: null,
    result: null,
    error: null,
  };
  jobs.set(id, job);
  // Keep recent 50 jobs max
  if (jobs.size > 50) {
    const oldestKey = jobs.keys().next().value;
    jobs.delete(oldestKey);
  }
  return job;
}

function collectDraftFiles(draftPath, { excludeBackup = true, excludeMatting = false } = {}) {
  const files = [];
  const stack = [{ dir: draftPath, rel: '' }];
  while (stack.length) {
    const { dir, rel } = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.name === '.locked') continue;
      if (excludeBackup && rel === '' && entry.name === '.backup') continue;
      if (excludeMatting && rel === '' && entry.name === 'matting') continue;

      const abs = path.join(dir, entry.name);
      const nextRel = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        stack.push({ dir: abs, rel: nextRel });
      } else if (entry.isFile()) {
        try {
          const st = fs.statSync(abs);
          files.push({ abs, zipPath: `draft/${nextRel}`, sizeBytes: st.size });
        } catch {
          // skip unreadable locked file
        }
      }
    }
  }
  return files;
}

function sanitizeZipFilename(name) {
  return String(name || '剪映工程包')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .trim() || '剪映工程包';
}

export function resolveUniquePath(targetPath) {
  if (!fs.existsSync(targetPath)) return targetPath;
  const dir = path.dirname(targetPath);
  const ext = path.extname(targetPath);
  const base = path.basename(targetPath, ext);
  let i = 2;
  while (i < 1000) {
    const cand = path.join(dir, `${base}_${i}${ext}`);
    if (!fs.existsSync(cand)) return cand;
    i += 1;
  }
  return path.join(dir, `${base}_${Date.now()}${ext}`);
}

export function resolveUniqueDirName(parentDir, baseName) {
  const safeBase = sanitizeZipFilename(baseName);
  if (!fs.existsSync(path.join(parentDir, safeBase))) return safeBase;
  let i = 1;
  while (i < 1000) {
    const cand = i === 1 ? `${safeBase}_导入` : `${safeBase}_导入${i}`;
    if (!fs.existsSync(path.join(parentDir, cand))) return cand;
    i += 1;
  }
  return `${safeBase}_${Date.now()}`;
}

/**
 * 启动异步流式 ZIP64 打包任务
 */
export function startPackJob(options) {
  const {
    draftPath,
    draftName,
    sourceVersion = '6.0.1',
    rootMetaEntry = null,
    embeddedItems = [],
    mediaFiles = [],
    fontFiles = [],
    excludeBackup = true,
    excludeMatting = false,
    outputZipPath,
    packageNote = '',
  } = options;

  if (!draftPath || !fs.existsSync(draftPath)) {
    throw new Error('草稿文件夹不存在');
  }
  if (!outputZipPath) {
    throw new Error('未指定导出 ZIP 路径');
  }

  const job = createJob('pack');

  setImmediate(async () => {
    const finalZipPath = path.resolve(outputZipPath);
    const tmpZipPath = `${finalZipPath}.jypacker_tmp_${Date.now()}`;

    try {
      fs.mkdirSync(path.dirname(finalZipPath), { recursive: true });

      job.phase = '正在扫描草稿与素材文件…';
      const draftFiles = collectDraftFiles(draftPath, { excludeBackup, excludeMatting });

      // Validate and deduplicate media files (keeping original filenames flat inside media/)
      const validMedia = [];
      const usedMediaNames = new Set();
      const collisionRenames = [];
      for (const m of mediaFiles) {
        if (!m?.path || !fs.existsSync(m.path)) continue;
        const abs = path.resolve(m.path);
        const origName = path.basename(abs);
        let zipName = origName;
        if (usedMediaNames.has(zipName.toLowerCase())) {
          const ext = path.extname(origName);
          const base = path.basename(origName, ext);
          let n = 2;
          while (usedMediaNames.has(`${base}_${n}${ext}`.toLowerCase())) n++;
          zipName = `${base}_${n}${ext}`;
          collisionRenames.push({ original: origName, renamedTo: zipName, sourcePath: abs });
        }
        usedMediaNames.add(zipName.toLowerCase());
        const st = fs.statSync(abs);
        validMedia.push({
          abs,
          origName,
          zipName,
          zipPath: `media/${zipName}`,
          sizeBytes: st.size,
        });
      }

      // Validate font files
      const validFonts = [];
      const usedFontNames = new Set();
      for (const f of fontFiles) {
        if (!f?.path || !fs.existsSync(f.path)) continue;
        const abs = path.resolve(f.path);
        const fileName = path.basename(abs);
        if (usedFontNames.has(fileName.toLowerCase())) continue;
        usedFontNames.add(fileName.toLowerCase());
        const st = fs.statSync(abs);
        validFonts.push({
          name: f.name || path.basename(fileName, path.extname(fileName)),
          abs,
          fileName,
          zipPath: `fonts/${fileName}`,
          sizeBytes: st.size,
        });
      }

      const draftBytes = draftFiles.reduce((s, f) => s + f.sizeBytes, 0);
      const embeddedLocalFiles = draftFiles.filter((f) => f.zipPath.startsWith('draft/Resources/local/'));
      const embeddedLocalBytes = embeddedLocalFiles.reduce((s, f) => s + f.sizeBytes, 0);
      const mediaBytes = validMedia.reduce((s, f) => s + f.sizeBytes, 0);
      const fontBytes = validFonts.reduce((s, f) => s + f.sizeBytes, 0);
      const totalBytes = Math.max(1, draftBytes + mediaBytes + fontBytes);
      job.totalBytes = totalBytes;

      const manifest = {
        format: 'jianying-packer-bundle',
        schemaVersion: 1,
        createdAt: new Date().toISOString(),
        sourcePlatform: process.platform,
        sourceJianyingVersion: sourceVersion,
        draftFolderName: path.basename(draftPath),
        draftDisplayName: draftName || path.basename(draftPath),
        excludeBackup,
        excludeMatting,
        packageNote,
        stats: {
          draftFileCount: draftFiles.length,
          draftBytes,
          embeddedLocalCount: embeddedLocalFiles.length,
          embeddedLocalBytes,
          mediaCount: validMedia.length,
          mediaBytes,
          fontCount: validFonts.length,
          fontBytes,
        },
        embeddedManifest: Array.isArray(embeddedItems) ? embeddedItems : [],
        mediaManifest: validMedia.map((m) => ({
          fileName: m.zipName,
          originalName: m.origName,
          sizeBytes: m.sizeBytes,
          originalSourcePath: m.abs,
        })),
        fontManifest: validFonts.map((f) => ({
          name: f.name,
          fileName: f.fileName,
          sizeBytes: f.sizeBytes,
        })),
        collisionRenames,
        rootMetaEntry: rootMetaEntry || null,
      };

      job.phase = '正在打包写入 ZIP 工程包…';

      await new Promise((resolve, reject) => {
        const output = fs.createWriteStream(tmpZipPath);
        const archive = archiver('zip', {
          forceZip64: true,
          zlib: { level: 1 },
        });

        output.on('close', resolve);
        output.on('error', reject);
        archive.on('error', reject);
        archive.on('warning', (err) => {
          if (err.code !== 'ENOENT') reject(err);
        });

        archive.on('progress', (data) => {
          const processed = data.fs.processedBytes || 0;
          job.processedBytes = processed;
          job.progress = Math.min(99, Math.round((processed / totalBytes) * 100));
        });

        archive.on('entry', (entry) => {
          job.currentFile = entry.name;
        });

        archive.pipe(output);

        archive.append(JSON.stringify(manifest, null, 2), { name: 'manifest.json' });

        for (const f of draftFiles) {
          const ext = path.extname(f.abs).toLowerCase();
          archive.file(f.abs, { name: f.zipPath, store: STORE_ONLY_EXTENSIONS.has(ext) });
        }

        for (const m of validMedia) {
          const ext = path.extname(m.abs).toLowerCase();
          archive.file(m.abs, { name: m.zipPath, store: STORE_ONLY_EXTENSIONS.has(ext) });
        }

        for (const f of validFonts) {
          archive.file(f.abs, { name: f.zipPath, store: false });
        }

        archive.finalize();
      });

      // Atomic replace target file
      if (fs.existsSync(finalZipPath)) {
        fs.unlinkSync(finalZipPath);
      }
      fs.renameSync(tmpZipPath, finalZipPath);

      const finalStat = fs.statSync(finalZipPath);
      if (finalStat.size <= 0) {
        throw new Error('生成的 ZIP 文件为空');
      }

      job.progress = 100;
      job.processedBytes = totalBytes;
      job.phase = '打包完成';
      job.status = 'completed';
      job.finishedAt = Date.now();
      job.result = {
        outputZipPath: finalZipPath,
        zipSizeBytes: finalStat.size,
        draftFileCount: draftFiles.length,
        mediaCount: validMedia.length,
        fontCount: validFonts.length,
        collisionRenames,
        elapsedMs: job.finishedAt - job.startedAt,
      };
    } catch (err) {
      try {
        if (fs.existsSync(tmpZipPath)) fs.unlinkSync(tmpZipPath);
      } catch {
        // ignore cleanup error
      }
      job.status = 'failed';
      job.phase = '打包失败';
      job.error = err?.message || String(err);
      job.finishedAt = Date.now();
    }
  });

  return job;
}

/**
 * 毫秒级解析 ZIP 工程包清单（不解压大视频文件）
 */
export function inspectPackageZip(zipPath) {
  return new Promise((resolve, reject) => {
    const resolved = path.resolve(zipPath);
    if (!fs.existsSync(resolved)) {
      return reject(new Error('ZIP 文件不存在'));
    }
    const zipStat = fs.statSync(resolved);

    yauzl.open(resolved, { lazyEntries: true, decodeStrings: true }, (err, zipfile) => {
      if (err) return reject(new Error(`无法读取 ZIP 文件: ${err.message}`));

      let manifest = null;
      let draftFileCount = 0;
      let draftBytes = 0;
      let embeddedLocalCount = 0;
      let embeddedLocalBytes = 0;
      const embeddedZipEntries = [];
      let hasDraftContent = false;
      const mediaEntries = [];
      const fontEntries = [];

      zipfile.on('error', (e) => reject(new Error(`ZIP 结构损坏: ${e.message}`)));

      zipfile.on('entry', (entry) => {
        const name = entry.fileName.replace(/\\/g, '/');
        if (name.endsWith('/')) {
          zipfile.readEntry();
          return;
        }

        if (name === 'manifest.json') {
          zipfile.openReadStream(entry, (sErr, stream) => {
            if (sErr) {
              zipfile.readEntry();
              return;
            }
            const chunks = [];
            stream.on('data', (c) => chunks.push(c));
            stream.on('end', () => {
              try {
                manifest = JSON.parse(Buffer.concat(chunks).toString('utf8'));
              } catch {
                manifest = null;
              }
              zipfile.readEntry();
            });
            stream.on('error', () => zipfile.readEntry());
          });
          return;
        }

        if (name.startsWith('draft/')) {
          draftFileCount += 1;
          draftBytes += entry.uncompressedSize;
          if (name.startsWith('draft/Resources/local/')) {
            embeddedLocalCount += 1;
            embeddedLocalBytes += entry.uncompressedSize;
            const storedName = name.slice('draft/Resources/local/'.length);
            const ext = path.extname(storedName).toLowerCase();
            const { category, categoryLabel } = classifyMediaExt(ext);
            embeddedZipEntries.push({
              storedName,
              displayName: `内置${categoryLabel}（${storedName.slice(0, 8)}${ext}）`,
              ext,
              category,
              categoryLabel,
              sizeBytes: entry.uncompressedSize,
            });
          }
          if (name === 'draft/draft_content.json') hasDraftContent = true;
        } else if (name.startsWith('media/')) {
          mediaEntries.push({
            fileName: name.slice('media/'.length),
            sizeBytes: entry.uncompressedSize,
          });
        } else if (name.startsWith('fonts/')) {
          fontEntries.push({
            fileName: name.slice('fonts/'.length),
            sizeBytes: entry.uncompressedSize,
          });
        }

        zipfile.readEntry();
      });

      zipfile.on('end', () => {
        if (!hasDraftContent) {
          return reject(new Error('该压缩包内未找到 draft/draft_content.json，不是有效的剪映工程包'));
        }
        const catOrder = { video: 1, audio: 2, image: 3, subtitle: 4, font: 5, other: 6 };
        const sortByCategory = (arr) =>
          arr.sort((a, b) => {
            const ca = catOrder[a.category] || 9;
            const cb = catOrder[b.category] || 9;
            if (ca !== cb) return ca - cb;
            return String(a.displayName || '').localeCompare(String(b.displayName || ''), 'zh-CN');
          });

        const resolvedEmbeddedManifest = sortByCategory(
          Array.isArray(manifest?.embeddedManifest) && manifest.embeddedManifest.length > 0
            ? [...manifest.embeddedManifest]
            : [...embeddedZipEntries]
        );
        resolve({
          zipPath: resolved,
          zipFileName: path.basename(resolved),
          zipSizeBytes: zipStat.size,
          isStandardBundle: Boolean(manifest && manifest.format === 'jianying-packer-bundle'),
          manifest,
          draftName: manifest?.draftDisplayName || manifest?.draftFolderName || path.basename(resolved, '.zip'),
          sourceVersion: manifest?.sourceJianyingVersion || '未知',
          createdAt: manifest?.createdAt || null,
          packageNote: manifest?.packageNote || '',
          draftFileCount,
          draftBytes,
          embeddedLocalCount,
          embeddedLocalBytes,
          embeddedManifest: resolvedEmbeddedManifest,
          mediaEntries,
          mediaTotalBytes: mediaEntries.reduce((s, m) => s + m.sizeBytes, 0),
          fontEntries,
        });
      });

      zipfile.readEntry();
    });
  });
}

function safeJoinInside(baseDir, relPosixPath) {
  const cleanRel = relPosixPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, cleanRel);
  if (resolvedTarget !== resolvedBase && !resolvedTarget.startsWith(resolvedBase + path.sep)) {
    throw new Error(`检测到不安全的压缩包路径: ${relPosixPath}`);
  }
  return resolvedTarget;
}

/**
 * 启动异步流式工程包导入任务（解压 draft + 解压 media + 注册 root_meta_info + 可选安装字体）
 */
export function startImportJob(options) {
  const {
    zipPath,
    targetDraftRoot,
    targetDraftName,
    conflictMode = 'rename', // 'rename' | 'overwrite'
    targetMediaDir,
    importMedia = true,
    installFonts = false,
  } = options;

  if (!zipPath || !fs.existsSync(zipPath)) {
    throw new Error('找不到要导入的 ZIP 工程包');
  }
  if (!targetDraftRoot) {
    throw new Error('未设置目标电脑的剪映草稿根目录');
  }

  const job = createJob('import');

  setImmediate(async () => {
    let stagedDraftDir = '';
    try {
      job.phase = '正在校验工程包清单…';
      const info = await inspectPackageZip(zipPath);

      fs.mkdirSync(targetDraftRoot, { recursive: true });
      const requestedName = sanitizeZipFilename(targetDraftName || info.draftName);
      const desiredDraftPath = path.join(targetDraftRoot, requestedName);

      let finalDraftName = requestedName;
      let existingBackupPath = '';

      if (fs.existsSync(desiredDraftPath)) {
        if (conflictMode === 'overwrite') {
          existingBackupPath = path.join(targetDraftRoot, `${requestedName}.jypacker_old_${Date.now()}`);
        } else {
          finalDraftName = resolveUniqueDirName(targetDraftRoot, requestedName);
        }
      }

      const finalDraftPath = path.join(targetDraftRoot, finalDraftName);
      stagedDraftDir = path.join(targetDraftRoot, `.jypacker_staging_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`);
      fs.mkdirSync(stagedDraftDir, { recursive: true });

      const hasMedia = importMedia && info.mediaEntries.length > 0;
      const resolvedMediaDir = hasMedia && targetMediaDir ? path.resolve(targetMediaDir) : '';
      if (resolvedMediaDir) {
        fs.mkdirSync(resolvedMediaDir, { recursive: true });
      }

      const totalBytes = Math.max(
        1,
        info.draftBytes + (hasMedia ? info.mediaTotalBytes : 0) + (installFonts ? info.fontEntries.reduce((s, f) => s + f.sizeBytes, 0) : 0)
      );
      job.totalBytes = totalBytes;
      job.phase = '正在解压工程与素材…';

      const extractedFontPaths = [];
      let extractedDraftFiles = 0;
      let extractedMediaFiles = 0;

      await new Promise((resolve, reject) => {
        yauzl.open(path.resolve(zipPath), { lazyEntries: true, decodeStrings: true }, (err, zipfile) => {
          if (err) return reject(err);
          zipfile.on('error', reject);

          zipfile.on('entry', (entry) => {
            const name = entry.fileName.replace(/\\/g, '/');
            if (name.endsWith('/')) {
              zipfile.readEntry();
              return;
            }

            let destPath = null;
            let category = '';

            if (name.startsWith('draft/')) {
              const rel = name.slice('draft/'.length);
              if (rel === '.locked') {
                zipfile.readEntry();
                return;
              }
              destPath = safeJoinInside(stagedDraftDir, rel);
              category = 'draft';
            } else if (name.startsWith('media/') && hasMedia && resolvedMediaDir) {
              const rel = name.slice('media/'.length);
              destPath = safeJoinInside(resolvedMediaDir, rel);
              category = 'media';
            } else if (name.startsWith('fonts/') && installFonts) {
              const rel = name.slice('fonts/'.length);
              const fontsBase = resolvedMediaDir
                ? path.join(resolvedMediaDir, '_fonts')
                : path.join(stagedDraftDir, '_imported_fonts');
              destPath = safeJoinInside(fontsBase, rel);
              category = 'font';
            }

            if (!destPath) {
              zipfile.readEntry();
              return;
            }

            job.currentFile = name;
            fs.mkdirSync(path.dirname(destPath), { recursive: true });

            zipfile.openReadStream(entry, (sErr, readStream) => {
              if (sErr) return reject(sErr);
              const writeStream = fs.createWriteStream(destPath);
              readStream.on('data', (chunk) => {
                job.processedBytes += chunk.length;
                job.progress = Math.min(95, Math.round((job.processedBytes / totalBytes) * 100));
              });
              readStream.on('error', reject);
              writeStream.on('error', reject);
              writeStream.on('finish', () => {
                if (category === 'draft') extractedDraftFiles += 1;
                else if (category === 'media') extractedMediaFiles += 1;
                else if (category === 'font') extractedFontPaths.push(destPath);
                zipfile.readEntry();
              });
              readStream.pipe(writeStream);
            });
          });

          zipfile.on('end', resolve);
          zipfile.readEntry();
        });
      });

      // Commit staged draft folder atomically
      job.phase = '正在注册剪映草稿索引…';
      if (existingBackupPath && fs.existsSync(finalDraftPath)) {
        fs.renameSync(finalDraftPath, existingBackupPath);
      }
      fs.renameSync(stagedDraftDir, finalDraftPath);
      stagedDraftDir = '';

      mergeRootMetaInfo(targetDraftRoot, finalDraftName, info.manifest?.rootMetaEntry || null, {
        overwrite: conflictMode === 'overwrite',
      });

      const installedFonts = [];
      const failedFonts = [];
      if (installFonts && extractedFontPaths.length > 0) {
        job.phase = '正在安装自定义字体…';
        for (const fp of extractedFontPaths) {
          try {
            const res = await installUserFont(fp);
            installedFonts.push({ fileName: path.basename(fp), installedPath: res.installedPath });
          } catch (e) {
            failedFonts.push({ fileName: path.basename(fp), reason: e.message });
          }
        }
      }

      job.progress = 100;
      job.processedBytes = totalBytes;
      job.phase = '导入完成';
      job.status = 'completed';
      job.finishedAt = Date.now();
      job.result = {
        finalDraftName,
        targetDraftPath: finalDraftPath,
        targetMediaDir: resolvedMediaDir,
        extractedDraftFiles,
        extractedMediaFiles,
        installedFonts,
        failedFonts,
        existingBackupPath,
        needsRelink: extractedMediaFiles > 0,
        elapsedMs: job.finishedAt - job.startedAt,
      };
    } catch (err) {
      if (stagedDraftDir && fs.existsSync(stagedDraftDir)) {
        try {
          fs.rmSync(stagedDraftDir, { recursive: true, force: true });
        } catch {
          // ignore cleanup failure
        }
      }
      job.status = 'failed';
      job.phase = '导入失败';
      job.error = err?.message || String(err);
      job.finishedAt = Date.now();
    }
  });

  return job;
}
