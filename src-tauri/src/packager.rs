use crate::jianying::{
    category_rank, classify_media_ext, ext_with_dot, is_store_only_ext, merge_root_meta_info,
    now_ms,
};
use crate::winapi_utils::install_user_font;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex};
use uuid::Uuid;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JobState {
    pub id: String,
    #[serde(rename = "type")]
    pub job_type: String,
    pub status: String, // running | completed | failed
    pub phase: String,
    pub progress: u8,
    pub current_file: String,
    pub processed_bytes: u64,
    pub total_bytes: u64,
    pub started_at: u64,
    pub finished_at: Option<u64>,
    pub result: Option<Value>,
    pub error: Option<String>,
}

#[derive(Clone, Default)]
pub struct JobStore {
    inner: Arc<Mutex<HashMap<String, JobState>>>,
}

impl JobStore {
    pub fn create(&self, job_type: &str) -> JobState {
        let id = Uuid::new_v4().to_string().chars().take(12).collect::<String>();
        let job = JobState {
            id: id.clone(),
            job_type: job_type.to_string(),
            status: "running".to_string(),
            phase: "准备中…".to_string(),
            progress: 0,
            current_file: String::new(),
            processed_bytes: 0,
            total_bytes: 0,
            started_at: now_ms(),
            finished_at: None,
            result: None,
            error: None,
        };
        let mut map = self.inner.lock().unwrap();
        if map.len() > 50 {
            if let Some(oldest_key) = map
                .values()
                .min_by_key(|j| j.started_at)
                .map(|j| j.id.clone())
            {
                map.remove(&oldest_key);
            }
        }
        map.insert(id, job.clone());
        job
    }

    pub fn get(&self, id: &str) -> Option<JobState> {
        self.inner.lock().unwrap().get(id).cloned()
    }

    pub fn update<F: FnOnce(&mut JobState)>(&self, id: &str, f: F) {
        if let Some(j) = self.inner.lock().unwrap().get_mut(id) {
            f(j);
        }
    }
}

pub fn sanitize_filename(name: &str, fallback: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '_',
            c if (c as u32) < 0x20 => '_',
            other => other,
        })
        .collect();
    let trimmed = cleaned.trim();
    if trimmed.is_empty() {
        fallback.to_string()
    } else {
        trimmed.to_string()
    }
}

pub fn resolve_unique_dir_name(parent_dir: &Path, base_name: &str) -> String {
    let safe_base = sanitize_filename(base_name, "剪映草稿");
    if !parent_dir.join(&safe_base).exists() {
        return safe_base;
    }
    for i in 1..1000 {
        let cand = if i == 1 {
            format!("{}_导入", safe_base)
        } else {
            format!("{}_导入{}", safe_base, i)
        };
        if !parent_dir.join(&cand).exists() {
            return cand;
        }
    }
    format!("{}_{}", safe_base, now_ms())
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PackMediaInput {
    pub path: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PackFontInput {
    pub name: Option<String>,
    pub path: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PackOptions {
    pub draft_path: String,
    pub draft_name: Option<String>,
    pub source_version: Option<String>,
    pub root_meta_entry: Option<Value>,
    #[serde(default)]
    pub embedded_items: Vec<Value>,
    #[serde(default)]
    pub media_files: Vec<PackMediaInput>,
    #[serde(default)]
    pub font_files: Vec<PackFontInput>,
    #[serde(default = "default_true")]
    pub exclude_backup: bool,
    #[serde(default)]
    pub exclude_matting: bool,
    pub output_zip_path: String,
    #[serde(default)]
    pub package_note: String,
}

fn default_true() -> bool {
    true
}

struct DraftFileEntry {
    abs: PathBuf,
    zip_path: String,
    size_bytes: u64,
}

fn collect_draft_files(
    draft_path: &Path,
    exclude_backup: bool,
    exclude_matting: bool,
) -> Vec<DraftFileEntry> {
    let mut files = Vec::new();
    let mut stack = vec![(draft_path.to_path_buf(), String::new())];
    while let Some((dir, rel)) = stack.pop() {
        let entries = match fs::read_dir(&dir) {
            Ok(e) => e,
            Err(_) => continue,
        };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if name == ".locked" {
                continue;
            }
            if exclude_backup && rel.is_empty() && name == ".backup" {
                continue;
            }
            if exclude_matting && rel.is_empty() && name == "matting" {
                continue;
            }
            let abs = entry.path();
            let next_rel = if rel.is_empty() {
                name
            } else {
                format!("{}/{}", rel, name)
            };
            if let Ok(ft) = entry.file_type() {
                if ft.is_dir() {
                    stack.push((abs, next_rel));
                } else if ft.is_file() {
                    if let Ok(meta) = entry.metadata() {
                        files.push(DraftFileEntry {
                            abs,
                            zip_path: format!("draft/{}", next_rel),
                            size_bytes: meta.len(),
                        });
                    }
                }
            }
        }
    }
    files
}

fn stream_file_to_zip<W: Write + io::Seek>(
    zip: &mut ZipWriter<W>,
    src_path: &Path,
    zip_entry_name: &str,
    store_only: bool,
    store: &JobStore,
    job_id: &str,
    processed_acc: &mut u64,
    total_bytes: u64,
) -> Result<(), String> {
    let opts = SimpleFileOptions::default()
        .large_file(true)
        .compression_method(if store_only {
            CompressionMethod::Stored
        } else {
            CompressionMethod::Deflated
        });

    store.update(job_id, |j| {
        j.current_file = zip_entry_name.to_string();
    });

    zip.start_file(zip_entry_name, opts)
        .map_err(|e| format!("写入压缩包条目失败 ({}): {}", zip_entry_name, e))?;

    let mut f = File::open(src_path)
        .map_err(|e| format!("无法读取源文件 ({}): {}", src_path.display(), e))?;
    let mut buf = vec![0u8; 256 * 1024];
    loop {
        let n = f
            .read(&mut buf)
            .map_err(|e| format!("读取文件失败 ({}): {}", src_path.display(), e))?;
        if n == 0 {
            break;
        }
        zip.write_all(&buf[..n])
            .map_err(|e| format!("写入压缩包数据失败: {}", e))?;
        *processed_acc += n as u64;
        let pct = ((*processed_acc as f64 / total_bytes as f64) * 99.0).round() as u8;
        let clamped = pct.min(99);
        let cur_proc = *processed_acc;
        store.update(job_id, |j| {
            j.processed_bytes = cur_proc;
            j.progress = clamped;
        });
    }
    Ok(())
}

pub fn start_pack_job(store: JobStore, opts: PackOptions) -> Result<JobState, String> {
    if opts.draft_path.is_empty() || !Path::new(&opts.draft_path).exists() {
        return Err("草稿文件夹不存在".to_string());
    }
    if opts.output_zip_path.is_empty() {
        return Err("未指定导出 ZIP 路径".to_string());
    }

    let job = store.create("pack");
    let job_id = job.id.clone();

    std::thread::spawn(move || {
        let final_zip_path = PathBuf::from(&opts.output_zip_path);
        let tmp_zip_path = PathBuf::from(format!(
            "{}.jypacker_tmp_{}",
            opts.output_zip_path,
            now_ms()
        ));

        let run_result: Result<Value, String> = (|| {
            if let Some(parent) = final_zip_path.parent() {
                fs::create_dir_all(parent).map_err(|e| format!("无法创建目标目录: {}", e))?;
            }

            store.update(&job_id, |j| {
                j.phase = "正在扫描草稿与素材文件…".to_string();
            });

            let draft_dir = PathBuf::from(&opts.draft_path);
            let draft_files =
                collect_draft_files(&draft_dir, opts.exclude_backup, opts.exclude_matting);

            // Validate media files (legacy compatibility)
            let mut valid_media: Vec<(PathBuf, String, String, String, u64)> = Vec::new();
            let mut used_media: HashSet<String> = HashSet::new();
            let mut collision_renames: Vec<Value> = Vec::new();

            for m in &opts.media_files {
                let p_str = match &m.path {
                    Some(s) if !s.is_empty() => s,
                    _ => continue,
                };
                let abs = PathBuf::from(p_str);
                let meta = match fs::metadata(&abs) {
                    Ok(mt) if mt.is_file() => mt,
                    _ => continue,
                };
                let orig_name = abs
                    .file_name()
                    .map(|n| n.to_string_lossy().to_string())
                    .unwrap_or_default();
                let mut zip_name = orig_name.clone();
                if used_media.contains(&zip_name.to_ascii_lowercase()) {
                    let ext = ext_with_dot(&abs);
                    let stem = abs
                        .file_stem()
                        .map(|s| s.to_string_lossy().to_string())
                        .unwrap_or_default();
                    let mut n = 2usize;
                    while used_media.contains(&format!("{}_{}{}", stem, n, ext).to_ascii_lowercase())
                    {
                        n += 1;
                    }
                    zip_name = format!("{}_{}{}", stem, n, ext);
                    collision_renames.push(json!({
                        "original": orig_name,
                        "renamedTo": zip_name,
                        "sourcePath": abs.to_string_lossy().to_string()
                    }));
                }
                used_media.insert(zip_name.to_ascii_lowercase());
                let zip_path = format!("media/{}", zip_name);
                valid_media.push((abs, orig_name, zip_name, zip_path, meta.len()));
            }

            // Validate font files
            let mut valid_fonts: Vec<(String, PathBuf, String, String, u64)> = Vec::new();
            let mut used_fonts: HashSet<String> = HashSet::new();
            for f in &opts.font_files {
                let p_str = match &f.path {
                    Some(s) if !s.is_empty() => s,
                    _ => continue,
                };
                let abs = PathBuf::from(p_str);
                let meta = match fs::metadata(&abs) {
                    Ok(mt) if mt.is_file() => mt,
                    _ => continue,
                };
                let file_name = abs
                    .file_name()
                    .map(|n| n.to_string_lossy().to_string())
                    .unwrap_or_default();
                if !used_fonts.insert(file_name.to_ascii_lowercase()) {
                    continue;
                }
                let display_name = f
                    .name
                    .as_ref()
                    .filter(|s| !s.is_empty())
                    .cloned()
                    .unwrap_or_else(|| {
                        abs.file_stem()
                            .map(|s| s.to_string_lossy().to_string())
                            .unwrap_or_else(|| file_name.clone())
                    });
                let zip_path = format!("fonts/{}", file_name);
                valid_fonts.push((display_name, abs, file_name, zip_path, meta.len()));
            }

            let draft_bytes: u64 = draft_files.iter().map(|f| f.size_bytes).sum();
            let embedded_local_count = draft_files
                .iter()
                .filter(|f| f.zip_path.starts_with("draft/Resources/local/"))
                .count();
            let embedded_local_bytes: u64 = draft_files
                .iter()
                .filter(|f| f.zip_path.starts_with("draft/Resources/local/"))
                .map(|f| f.size_bytes)
                .sum();
            let media_bytes: u64 = valid_media.iter().map(|m| m.4).sum();
            let font_bytes: u64 = valid_fonts.iter().map(|f| f.4).sum();
            let total_bytes = (draft_bytes + media_bytes + font_bytes).max(1);

            store.update(&job_id, |j| {
                j.total_bytes = total_bytes;
                j.phase = "正在打包写入 ZIP 工程包…".to_string();
            });

            let draft_folder_name = draft_dir
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_else(|| "draft".to_string());
            let draft_display_name = opts
                .draft_name
                .as_ref()
                .filter(|s| !s.is_empty())
                .cloned()
                .unwrap_or_else(|| draft_folder_name.clone());

            let manifest = json!({
                "format": "jianying-packer-bundle",
                "schemaVersion": 1,
                "createdAt": Utc::now().to_rfc3339(),
                "sourcePlatform": "win32",
                "sourceJianyingVersion": opts.source_version.as_deref().unwrap_or("6.0.1"),
                "draftFolderName": draft_folder_name,
                "draftDisplayName": draft_display_name,
                "excludeBackup": opts.exclude_backup,
                "excludeMatting": opts.exclude_matting,
                "packageNote": opts.package_note,
                "stats": {
                    "draftFileCount": draft_files.len(),
                    "draftBytes": draft_bytes,
                    "embeddedLocalCount": embedded_local_count,
                    "embeddedLocalBytes": embedded_local_bytes,
                    "mediaCount": valid_media.len(),
                    "mediaBytes": media_bytes,
                    "fontCount": valid_fonts.len(),
                    "fontBytes": font_bytes,
                },
                "embeddedManifest": opts.embedded_items,
                "mediaManifest": valid_media.iter().map(|m| json!({
                    "fileName": m.2,
                    "originalName": m.1,
                    "sizeBytes": m.4,
                    "originalSourcePath": m.0.to_string_lossy().to_string()
                })).collect::<Vec<_>>(),
                "fontManifest": valid_fonts.iter().map(|f| json!({
                    "name": f.0,
                    "fileName": f.2,
                    "sizeBytes": f.4
                })).collect::<Vec<_>>(),
                "collisionRenames": collision_renames,
                "rootMetaEntry": opts.root_meta_entry
            });

            {
                let out_file = File::create(&tmp_zip_path)
                    .map_err(|e| format!("无法创建目标压缩包文件: {}", e))?;
                let mut zip = ZipWriter::new(out_file);

                let manifest_bytes = serde_json::to_vec_pretty(&manifest)
                    .map_err(|e| format!("序列化 manifest 失败: {}", e))?;
                let m_opts = SimpleFileOptions::default()
                    .large_file(true)
                    .compression_method(CompressionMethod::Deflated);
                zip.start_file("manifest.json", m_opts)
                    .map_err(|e| format!("写入 manifest 失败: {}", e))?;
                zip.write_all(&manifest_bytes)
                    .map_err(|e| format!("写入 manifest 内容失败: {}", e))?;

                let mut processed = 0u64;
                for df in &draft_files {
                    let ext = ext_with_dot(&df.abs);
                    stream_file_to_zip(
                        &mut zip,
                        &df.abs,
                        &df.zip_path,
                        is_store_only_ext(&ext),
                        &store,
                        &job_id,
                        &mut processed,
                        total_bytes,
                    )?;
                }

                for (abs, _, _, zip_path, _) in &valid_media {
                    let ext = ext_with_dot(abs);
                    stream_file_to_zip(
                        &mut zip,
                        abs,
                        zip_path,
                        is_store_only_ext(&ext),
                        &store,
                        &job_id,
                        &mut processed,
                        total_bytes,
                    )?;
                }

                for (_, abs, _, zip_path, _) in &valid_fonts {
                    stream_file_to_zip(
                        &mut zip,
                        abs,
                        zip_path,
                        false,
                        &store,
                        &job_id,
                        &mut processed,
                        total_bytes,
                    )?;
                }

                zip.finish().map_err(|e| format!("封包 ZIP 失败: {}", e))?;
            }

            if final_zip_path.exists() {
                fs::remove_file(&final_zip_path)
                    .map_err(|e| format!("无法覆盖同名压缩包（请确认文件未被占用）: {}", e))?;
            }
            fs::rename(&tmp_zip_path, &final_zip_path)
                .map_err(|e| format!("保存最终压缩包失败: {}", e))?;

            let final_meta =
                fs::metadata(&final_zip_path).map_err(|e| format!("无法读取压缩包大小: {}", e))?;
            if final_meta.len() == 0 {
                return Err("生成的 ZIP 文件为空".to_string());
            }

            let finished = now_ms();
            let started = store.get(&job_id).map(|j| j.started_at).unwrap_or(finished);
            Ok(json!({
                "outputZipPath": final_zip_path.to_string_lossy().to_string(),
                "zipSizeBytes": final_meta.len(),
                "draftFileCount": draft_files.len(),
                "mediaCount": valid_media.len(),
                "fontCount": valid_fonts.len(),
                "collisionRenames": collision_renames,
                "elapsedMs": finished.saturating_sub(started)
            }))
        })();

        match run_result {
            Ok(res) => {
                store.update(&job_id, |j| {
                    j.progress = 100;
                    j.processed_bytes = j.total_bytes;
                    j.phase = "打包完成".to_string();
                    j.status = "completed".to_string();
                    j.finished_at = Some(now_ms());
                    j.result = Some(res);
                });
            }
            Err(err) => {
                let _ = fs::remove_file(&tmp_zip_path);
                store.update(&job_id, |j| {
                    j.status = "failed".to_string();
                    j.phase = "打包失败".to_string();
                    j.error = Some(err);
                    j.finished_at = Some(now_ms());
                });
            }
        }
    });

    Ok(job)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PackageEntrySimple {
    pub file_name: String,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PackageInspectInfo {
    pub zip_path: String,
    pub zip_file_name: String,
    pub zip_size_bytes: u64,
    pub is_standard_bundle: bool,
    pub manifest: Option<Value>,
    pub draft_name: String,
    pub source_version: String,
    pub created_at: Option<String>,
    pub package_note: String,
    pub draft_file_count: usize,
    pub draft_bytes: u64,
    pub embedded_local_count: usize,
    pub embedded_local_bytes: u64,
    pub embedded_manifest: Vec<Value>,
    pub media_entries: Vec<PackageEntrySimple>,
    pub media_total_bytes: u64,
    pub font_entries: Vec<PackageEntrySimple>,
}

/// 毫秒级解析 ZIP 工程包清单（仅读中央目录与 manifest.json，不解压视频）
pub fn inspect_package_zip(zip_path_str: &str) -> Result<PackageInspectInfo, String> {
    let resolved = PathBuf::from(zip_path_str);
    if !resolved.is_file() {
        return Err("ZIP 文件不存在".to_string());
    }
    let zip_size_bytes = fs::metadata(&resolved)
        .map_err(|e| format!("无法读取 ZIP 大小: {}", e))?
        .len();
    let file = File::open(&resolved).map_err(|e| format!("无法打开 ZIP 文件: {}", e))?;
    let mut archive =
        ZipArchive::new(file).map_err(|e| format!("ZIP 结构无效或已损坏: {}", e))?;

    let mut manifest: Option<Value> = None;
    let mut draft_file_count = 0usize;
    let mut draft_bytes = 0u64;
    let mut embedded_local_count = 0usize;
    let mut embedded_local_bytes = 0u64;
    let mut embedded_zip_entries: Vec<Value> = Vec::new();
    let mut has_draft_content = false;
    let mut media_entries: Vec<PackageEntrySimple> = Vec::new();
    let mut font_entries: Vec<PackageEntrySimple> = Vec::new();

    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| format!("读取 ZIP 条目失败: {}", e))?;
        let name = entry.name().replace('\\', "/");
        if name.ends_with('/') {
            continue;
        }
        let sz = entry.size();

        if name == "manifest.json" {
            let mut raw = String::new();
            if entry.read_to_string(&mut raw).is_ok() {
                manifest = serde_json::from_str(&raw).ok();
            }
            continue;
        }

        if name.starts_with("draft/") {
            draft_file_count += 1;
            draft_bytes += sz;
            if let Some(stored_name) = name.strip_prefix("draft/Resources/local/") {
                if !stored_name.is_empty() {
                    embedded_local_count += 1;
                    embedded_local_bytes += sz;
                    let ext = ext_with_dot(Path::new(stored_name));
                    let (cat, cat_label) = classify_media_ext(&ext);
                    let short_hash: String = stored_name.chars().take(8).collect();
                    embedded_zip_entries.push(json!({
                        "storedName": stored_name,
                        "displayName": format!("内置{}（{}{}）", cat_label, short_hash, ext),
                        "ext": ext,
                        "category": cat,
                        "categoryLabel": cat_label,
                        "sizeBytes": sz
                    }));
                }
            }
            if name == "draft/draft_content.json" {
                has_draft_content = true;
            }
        } else if let Some(rel) = name.strip_prefix("media/") {
            media_entries.push(PackageEntrySimple {
                file_name: rel.to_string(),
                size_bytes: sz,
            });
        } else if let Some(rel) = name.strip_prefix("fonts/") {
            font_entries.push(PackageEntrySimple {
                file_name: rel.to_string(),
                size_bytes: sz,
            });
        }
    }

    if !has_draft_content {
        return Err("该压缩包内未找到 draft/draft_content.json，不是有效的剪映工程包".to_string());
    }

    let mut resolved_embedded = manifest
        .as_ref()
        .and_then(|m| m.get("embeddedManifest"))
        .and_then(|v| v.as_array())
        .filter(|a| !a.is_empty())
        .cloned()
        .unwrap_or(embedded_zip_entries);

    resolved_embedded.sort_by(|a, b| {
        let ca = category_rank(a.get("category").and_then(|v| v.as_str()).unwrap_or("other"));
        let cb = category_rank(b.get("category").and_then(|v| v.as_str()).unwrap_or("other"));
        if ca != cb {
            ca.cmp(&cb)
        } else {
            let na = a
                .get("displayName")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            let nb = b
                .get("displayName")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            na.cmp(&nb)
        }
    });

    let zip_file_name = resolved
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    let default_stem = resolved
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "导入草稿".to_string());

    let is_standard_bundle = manifest
        .as_ref()
        .and_then(|m| m.get("format"))
        .and_then(|v| v.as_str())
        == Some("jianying-packer-bundle");

    let draft_name = manifest
        .as_ref()
        .and_then(|m| {
            m.get("draftDisplayName")
                .or_else(|| m.get("draftFolderName"))
                .and_then(|v| v.as_str())
        })
        .filter(|s| !s.is_empty())
        .unwrap_or(&default_stem)
        .to_string();

    let source_version = manifest
        .as_ref()
        .and_then(|m| m.get("sourceJianyingVersion"))
        .and_then(|v| v.as_str())
        .unwrap_or("未知")
        .to_string();

    let created_at = manifest
        .as_ref()
        .and_then(|m| m.get("createdAt"))
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());

    let package_note = manifest
        .as_ref()
        .and_then(|m| m.get("packageNote"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    let media_total_bytes = media_entries.iter().map(|m| m.size_bytes).sum();

    Ok(PackageInspectInfo {
        zip_path: resolved.to_string_lossy().to_string(),
        zip_file_name,
        zip_size_bytes,
        is_standard_bundle,
        manifest,
        draft_name,
        source_version,
        created_at,
        package_note,
        draft_file_count,
        draft_bytes,
        embedded_local_count,
        embedded_local_bytes,
        embedded_manifest: resolved_embedded,
        media_entries,
        media_total_bytes,
        font_entries,
    })
}

fn safe_join_inside(base_dir: &Path, rel_posix: &str) -> Result<PathBuf, String> {
    let clean = rel_posix.replace('\\', "/");
    let mut out = base_dir.to_path_buf();
    for comp in Path::new(&clean).components() {
        match comp {
            Component::Normal(part) => out.push(part),
            Component::CurDir => {}
            _ => return Err(format!("检测到不安全的压缩包路径: {}", rel_posix)),
        }
    }
    Ok(out)
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportOptions {
    pub zip_path: String,
    pub target_draft_root: String,
    pub target_draft_name: Option<String>,
    #[serde(default = "default_rename")]
    pub conflict_mode: String,
    #[serde(default)]
    pub target_media_dir: String,
    #[serde(default = "default_true")]
    pub import_media: bool,
    #[serde(default)]
    pub install_fonts: bool,
}

fn default_rename() -> String {
    "rename".to_string()
}

pub fn start_import_job(store: JobStore, opts: ImportOptions) -> Result<JobState, String> {
    if opts.zip_path.is_empty() || !Path::new(&opts.zip_path).is_file() {
        return Err("找不到要导入的 ZIP 工程包".to_string());
    }
    if opts.target_draft_root.is_empty() {
        return Err("未设置目标电脑的剪映草稿根目录".to_string());
    }

    let job = store.create("import");
    let job_id = job.id.clone();

    std::thread::spawn(move || {
        let mut staged_draft_dir: Option<PathBuf> = None;

        let run_result: Result<Value, String> = (|| {
            store.update(&job_id, |j| {
                j.phase = "正在校验工程包清单…".to_string();
            });
            let info = inspect_package_zip(&opts.zip_path)?;

            let target_root = PathBuf::from(&opts.target_draft_root);
            fs::create_dir_all(&target_root)
                .map_err(|e| format!("无法创建剪映草稿根目录: {}", e))?;

            let req_raw = opts
                .target_draft_name
                .as_deref()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or(&info.draft_name);
            let requested_name = sanitize_filename(req_raw, "导入草稿");
            let desired_path = target_root.join(&requested_name);

            let mut final_draft_name = requested_name.clone();
            let mut existing_backup_path = String::new();

            if desired_path.exists() {
                if opts.conflict_mode == "overwrite" {
                    existing_backup_path = target_root
                        .join(format!("{}.jypacker_old_{}", requested_name, now_ms()))
                        .to_string_lossy()
                        .to_string();
                } else {
                    final_draft_name = resolve_unique_dir_name(&target_root, &requested_name);
                }
            }

            let final_draft_path = target_root.join(&final_draft_name);
            let staging = target_root.join(format!(
                ".jypacker_staging_{}_{}",
                now_ms(),
                Uuid::new_v4().to_string().chars().take(4).collect::<String>()
            ));
            fs::create_dir_all(&staging).map_err(|e| format!("无法创建临时解压目录: {}", e))?;
            staged_draft_dir = Some(staging.clone());

            let has_media = opts.import_media && !info.media_entries.is_empty();
            let resolved_media_dir = if has_media && !opts.target_media_dir.trim().is_empty() {
                let p = PathBuf::from(&opts.target_media_dir);
                fs::create_dir_all(&p).map_err(|e| format!("无法创建素材目录: {}", e))?;
                Some(p)
            } else {
                None
            };

            let font_bytes: u64 = if opts.install_fonts {
                info.font_entries.iter().map(|f| f.size_bytes).sum()
            } else {
                0
            };
            let total_bytes = (info.draft_bytes
                + if has_media { info.media_total_bytes } else { 0 }
                + font_bytes)
                .max(1);

            store.update(&job_id, |j| {
                j.total_bytes = total_bytes;
                j.phase = "正在解压工程与素材…".to_string();
            });

            let mut extracted_font_paths: Vec<PathBuf> = Vec::new();
            let mut extracted_draft_files = 0usize;
            let mut extracted_media_files = 0usize;
            let mut processed = 0u64;

            let file =
                File::open(&opts.zip_path).map_err(|e| format!("无法打开 ZIP 文件: {}", e))?;
            let mut archive =
                ZipArchive::new(file).map_err(|e| format!("读取 ZIP 失败: {}", e))?;
            let mut buf = vec![0u8; 256 * 1024];

            for i in 0..archive.len() {
                let mut entry = archive
                    .by_index(i)
                    .map_err(|e| format!("读取压缩包条目失败: {}", e))?;
                let name = entry.name().replace('\\', "/");
                if name.ends_with('/') {
                    continue;
                }

                let (dest_path, cat) = if let Some(rel) = name.strip_prefix("draft/") {
                    if rel == ".locked" {
                        continue;
                    }
                    (safe_join_inside(&staging, rel)?, "draft")
                } else if let Some(rel) = name.strip_prefix("media/") {
                    if let Some(ref mdir) = resolved_media_dir {
                        (safe_join_inside(mdir, rel)?, "media")
                    } else {
                        continue;
                    }
                } else if let Some(rel) = name.strip_prefix("fonts/") {
                    if opts.install_fonts {
                        let base = match &resolved_media_dir {
                            Some(mdir) => mdir.join("_fonts"),
                            None => staging.join("_imported_fonts"),
                        };
                        (safe_join_inside(&base, rel)?, "font")
                    } else {
                        continue;
                    }
                } else {
                    continue;
                };

                store.update(&job_id, |j| {
                    j.current_file = name.clone();
                });

                if let Some(parent) = dest_path.parent() {
                    fs::create_dir_all(parent)
                        .map_err(|e| format!("创建目标子目录失败: {}", e))?;
                }
                let mut out_file = File::create(&dest_path)
                    .map_err(|e| format!("写入解压文件失败 ({}): {}", dest_path.display(), e))?;

                loop {
                    let n = entry
                        .read(&mut buf)
                        .map_err(|e| format!("解压文件失败 ({}): {}", name, e))?;
                    if n == 0 {
                        break;
                    }
                    out_file
                        .write_all(&buf[..n])
                        .map_err(|e| format!("写入磁盘失败: {}", e))?;
                    processed += n as u64;
                    let pct = ((processed as f64 / total_bytes as f64) * 95.0).round() as u8;
                    let clamped = pct.min(95);
                    store.update(&job_id, |j| {
                        j.processed_bytes = processed;
                        j.progress = clamped;
                    });
                }

                match cat {
                    "draft" => extracted_draft_files += 1,
                    "media" => extracted_media_files += 1,
                    "font" => extracted_font_paths.push(dest_path),
                    _ => {}
                }
            }

            store.update(&job_id, |j| {
                j.phase = "正在注册剪映草稿索引…".to_string();
            });

            if !existing_backup_path.is_empty() && final_draft_path.exists() {
                fs::rename(&final_draft_path, &existing_backup_path)
                    .map_err(|e| format!("备份旧草稿失败: {}", e))?;
            }
            fs::rename(&staging, &final_draft_path)
                .map_err(|e| format!("提交草稿文件夹失败: {}", e))?;
            staged_draft_dir = None;

            let source_meta_entry = info.manifest.as_ref().and_then(|m| m.get("rootMetaEntry"));
            merge_root_meta_info(
                &opts.target_draft_root,
                &final_draft_name,
                source_meta_entry,
                opts.conflict_mode == "overwrite",
            )?;

            let mut installed_fonts: Vec<Value> = Vec::new();
            let mut failed_fonts: Vec<Value> = Vec::new();
            if opts.install_fonts && !extracted_font_paths.is_empty() {
                store.update(&job_id, |j| {
                    j.phase = "正在安装自定义字体…".to_string();
                });
                for fp in &extracted_font_paths {
                    // Fix font path if extracted into _imported_fonts inside staged dir (which was just renamed!)
                    let actual_fp = if fp.starts_with(&staging) {
                        if let Ok(rel) = fp.strip_prefix(&staging) {
                            final_draft_path.join(rel)
                        } else {
                            fp.clone()
                        }
                    } else {
                        fp.clone()
                    };
                    let fn_str = actual_fp
                        .file_name()
                        .map(|n| n.to_string_lossy().to_string())
                        .unwrap_or_default();
                    match install_user_font(&actual_fp) {
                        Ok(installed_path) => {
                            installed_fonts.push(json!({
                                "fileName": fn_str,
                                "installedPath": installed_path
                            }));
                        }
                        Err(reason) => {
                            failed_fonts.push(json!({
                                "fileName": fn_str,
                                "reason": reason
                            }));
                        }
                    }
                }
            }

            let finished = now_ms();
            let started = store.get(&job_id).map(|j| j.started_at).unwrap_or(finished);
            Ok(json!({
                "finalDraftName": final_draft_name,
                "targetDraftPath": final_draft_path.to_string_lossy().to_string(),
                "targetMediaDir": resolved_media_dir.map(|p| p.to_string_lossy().to_string()).unwrap_or_default(),
                "extractedDraftFiles": extracted_draft_files,
                "extractedMediaFiles": extracted_media_files,
                "installedFonts": installed_fonts,
                "failedFonts": failed_fonts,
                "existingBackupPath": existing_backup_path,
                "needsRelink": extracted_media_files > 0,
                "elapsedMs": finished.saturating_sub(started)
            }))
        })();

        match run_result {
            Ok(res) => {
                store.update(&job_id, |j| {
                    j.progress = 100;
                    j.processed_bytes = j.total_bytes;
                    j.phase = "导入完成".to_string();
                    j.status = "completed".to_string();
                    j.finished_at = Some(now_ms());
                    j.result = Some(res);
                });
            }
            Err(err) => {
                if let Some(staged) = staged_draft_dir {
                    let _ = fs::remove_dir_all(staged);
                }
                store.update(&job_id, |j| {
                    j.status = "failed".to_string();
                    j.phase = "导入失败".to_string();
                    j.error = Some(err);
                    j.finished_at = Some(now_ms());
                });
            }
        }
    });

    Ok(job)
}
