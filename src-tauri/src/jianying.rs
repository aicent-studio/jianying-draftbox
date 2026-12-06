use crate::winapi_utils::{get_fixed_drives, get_running_jianying_processes, strip_unc_prefix};
use percent_encoding::percent_decode_str;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet, VecDeque};
use std::fs::{self, File, OpenOptions};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::{Instant, SystemTime, UNIX_EPOCH};
use uuid::Uuid;

pub fn classify_media_ext(ext: &str) -> (&'static str, &'static str) {
    let e = ext.to_ascii_lowercase();
    match e.as_str() {
        ".mp4" | ".mov" | ".mkv" | ".avi" | ".wmv" | ".flv" | ".m4v" | ".webm" | ".ts" | ".mts" => {
            ("video", "视频")
        }
        ".mp3" | ".wav" | ".m4a" | ".aac" | ".flac" | ".ogg" | ".wma" | ".opus" => ("audio", "音频"),
        ".png" | ".jpg" | ".jpeg" | ".webp" | ".gif" | ".bmp" | ".tif" | ".tiff" | ".heic"
        | ".svg" => ("image", "图片"),
        ".srt" | ".ass" | ".vtt" | ".lrc" => ("subtitle", "字幕"),
        ".ttf" | ".otf" | ".ttc" | ".woff" | ".woff2" => ("font", "字体"),
        _ => ("other", "其他"),
    }
}

pub fn category_rank(cat: &str) -> u8 {
    match cat {
        "video" => 1,
        "audio" => 2,
        "image" => 3,
        "subtitle" => 4,
        "font" => 5,
        "other" => 6,
        _ => 9,
    }
}

pub fn is_media_ext(ext: &str) -> bool {
    matches!(
        ext.to_ascii_lowercase().as_str(),
        ".mp4"
            | ".mov"
            | ".mkv"
            | ".avi"
            | ".wmv"
            | ".flv"
            | ".m4v"
            | ".webm"
            | ".ts"
            | ".mts"
            | ".mp3"
            | ".wav"
            | ".m4a"
            | ".aac"
            | ".flac"
            | ".ogg"
            | ".wma"
            | ".opus"
            | ".png"
            | ".jpg"
            | ".jpeg"
            | ".webp"
            | ".gif"
            | ".bmp"
            | ".tif"
            | ".tiff"
            | ".heic"
            | ".svg"
            | ".srt"
            | ".ass"
            | ".lrc"
            | ".cube"
            | ".3dl"
    )
}

pub fn is_store_only_ext(ext: &str) -> bool {
    matches!(
        ext.to_ascii_lowercase().as_str(),
        ".mp4"
            | ".mov"
            | ".mkv"
            | ".avi"
            | ".m4v"
            | ".webm"
            | ".ts"
            | ".mts"
            | ".mp3"
            | ".m4a"
            | ".aac"
            | ".flac"
            | ".ogg"
            | ".opus"
            | ".jpg"
            | ".jpeg"
            | ".png"
            | ".webp"
            | ".gif"
            | ".heic"
            | ".zip"
            | ".7z"
            | ".rar"
    )
}

pub fn ext_with_dot(path: &Path) -> String {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|s| format!(".{}", s.to_ascii_lowercase()))
        .unwrap_or_default()
}

pub fn home_dir() -> PathBuf {
    if let Ok(p) = std::env::var("USERPROFILE") {
        if !p.is_empty() {
            return PathBuf::from(p);
        }
    }
    if let Ok(p) = std::env::var("HOME") {
        if !p.is_empty() {
            return PathBuf::from(p);
        }
    }
    PathBuf::from("C:\\Users\\Default")
}

pub fn local_app_data_dir() -> PathBuf {
    if let Ok(p) = std::env::var("LOCALAPPDATA") {
        if !p.is_empty() {
            return PathBuf::from(p);
        }
    }
    home_dir().join("AppData").join("Local")
}

pub fn jianying_user_data_dir() -> PathBuf {
    local_app_data_dir().join("JianyingPro").join("User Data")
}

/// 解码 Qt QSettings INI 键名中的 %Uxxxx 与 %xx 转义
pub fn decode_qt_ini_key(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut expanded = String::with_capacity(raw.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%'
            && i + 5 < bytes.len()
            && (bytes[i + 1] == b'U' || bytes[i + 1] == b'u')
        {
            if let Ok(hex_str) = std::str::from_utf8(&bytes[i + 2..i + 6]) {
                if let Ok(code) = u32::from_str_radix(hex_str, 16) {
                    if let Some(ch) = char::from_u32(code) {
                        expanded.push(ch);
                        i += 6;
                        continue;
                    }
                }
            }
        }
        let ch = raw[i..].chars().next().unwrap();
        expanded.push(ch);
        i += ch.len_utf8();
    }
    percent_decode_str(&expanded)
        .decode_utf8()
        .map(|s| s.into_owned())
        .unwrap_or_else(|_| expanded.replace("%20", " "))
}

fn parse_simple_ini(content: &str) -> Vec<(String, String)> {
    let mut out = Vec::new();
    for raw_line in content.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('[') || line.starts_with(';') || line.starts_with('#')
        {
            continue;
        }
        if let Some(idx) = line.find('=') {
            let k = line[..idx].trim().to_string();
            let v = line[idx + 1..].trim().to_string();
            out.push((k, v));
        }
    }
    out
}

pub fn read_custom_draft_path() -> String {
    let user_data = jianying_user_data_dir();
    let fallback = user_data
        .join("Projects")
        .join("com.lveditor.draft")
        .to_string_lossy()
        .to_string();
    let global_setting = user_data.join("Config").join("globalSetting");
    if let Ok(content) = fs::read_to_string(&global_setting) {
        for (k, v) in parse_simple_ini(&content) {
            if k == "currentCustomDraftPath" && !v.is_empty() {
                return v.replace("\\\\", "\\");
            }
        }
    }
    fallback
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserFontInfo {
    pub name: String,
    pub path: String,
    pub exists: bool,
    pub size_bytes: u64,
}

pub fn read_user_fonts() -> Vec<UserFontInfo> {
    let font_data = jianying_user_data_dir().join("Config").join("userFontData");
    let mut fonts = Vec::new();
    let content = match fs::read_to_string(&font_data) {
        Ok(c) => c,
        Err(_) => return fonts,
    };
    for (raw_key, raw_val) in parse_simple_ini(&content) {
        if raw_key == "Order" || raw_val.is_empty() {
            continue;
        }
        let name = decode_qt_ini_key(&raw_key);
        let norm_path = raw_val.replace('/', "\\");
        let p = PathBuf::from(&norm_path);
        let (exists, size_bytes) = match fs::metadata(&p) {
            Ok(m) if m.is_file() => (true, m.len()),
            _ => (false, 0),
        };
        fonts.push(UserFontInfo {
            name,
            path: norm_path,
            exists,
            size_bytes,
        });
    }
    fonts
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallInfo {
    pub version: String,
    pub exe_path: String,
    pub source: String,
    pub priority: u8,
    pub is_running: bool,
}

fn is_version_dir(name: &str) -> bool {
    let parts: Vec<&str> = name.split('.').collect();
    (parts.len() == 3 || parts.len() == 4)
        && parts
            .iter()
            .all(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_digit()))
}

fn extract_version_from_exe_path(exe_path: &str) -> String {
    let p = Path::new(exe_path);
    for comp in p.components().rev().skip(1) {
        let s = comp.as_os_str().to_string_lossy();
        if is_version_dir(&s) {
            return s.to_string();
        }
    }
    "unknown".to_string()
}

fn scan_install_roots() -> Vec<InstallInfo> {
    let local_app = local_app_data_dir();
    let candidates = vec![
        ("Program Files", PathBuf::from("C:\\Program Files\\Jianying_Pro"), 2u8),
        (
            "Program Files (x86)",
            PathBuf::from("C:\\Program Files (x86)\\Jianying_Pro"),
            3u8,
        ),
        (
            "AppData 默认目录",
            local_app.join("JianyingPro").join("Apps"),
            4u8,
        ),
    ];

    let mut found = Vec::new();
    for (label, dir, priority) in candidates {
        let entries = match fs::read_dir(&dir) {
            Ok(e) => e,
            Err(_) => continue,
        };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if !entry.path().is_dir() || !is_version_dir(&name) {
                continue;
            }
            let exe = entry.path().join("JianyingPro.exe");
            if exe.is_file() {
                found.push(InstallInfo {
                    version: name,
                    exe_path: exe.to_string_lossy().to_string(),
                    source: label.to_string(),
                    priority,
                    is_running: false,
                });
            }
        }
    }
    found
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EnvironmentInfo {
    pub os_platform: String,
    pub hostname: String,
    pub username: String,
    pub jianying_running: bool,
    pub active_version: String,
    pub active_exe_path: String,
    pub installations: Vec<InstallInfo>,
    pub detected_draft_root: String,
    pub active_draft_root: String,
    pub draft_root_exists: bool,
    pub user_fonts: Vec<UserFontInfo>,
    pub native_dialogs_available: bool,
}

pub fn detect_environment(custom_draft_root_override: &str) -> EnvironmentInfo {
    let running_paths = get_running_jianying_processes();
    let mut installations = scan_install_roots();

    for run_path in &running_paths {
        let norm_lower = run_path.replace('/', "\\").to_ascii_lowercase();
        if let Some(inst) = installations
            .iter_mut()
            .find(|i| i.exe_path.replace('/', "\\").to_ascii_lowercase() == norm_lower)
        {
            inst.is_running = true;
            inst.priority = 1;
        } else {
            installations.push(InstallInfo {
                version: extract_version_from_exe_path(run_path),
                exe_path: run_path.clone(),
                source: "当前运行进程".to_string(),
                priority: 1,
                is_running: true,
            });
        }
    }
    installations.sort_by_key(|i| i.priority);

    let detected_draft_root = read_custom_draft_path();
    let active_draft_root =
        if !custom_draft_root_override.is_empty() && Path::new(custom_draft_root_override).exists()
        {
            custom_draft_root_override.to_string()
        } else {
            detected_draft_root.clone()
        };

    let active_install = installations.first();
    let user_fonts = read_user_fonts();
    let hostname = std::env::var("COMPUTERNAME").unwrap_or_else(|_| "Windows".to_string());
    let username = std::env::var("USERNAME").unwrap_or_else(|_| "User".to_string());

    EnvironmentInfo {
        os_platform: "win32".to_string(),
        hostname,
        username,
        jianying_running: !running_paths.is_empty(),
        active_version: active_install
            .map(|i| i.version.clone())
            .unwrap_or_else(|| "未检测到".to_string()),
        active_exe_path: active_install
            .map(|i| i.exe_path.clone())
            .unwrap_or_default(),
        installations,
        draft_root_exists: Path::new(&active_draft_root).exists(),
        detected_draft_root,
        active_draft_root,
        user_fonts,
        native_dialogs_available: crate::winapi_utils::is_interactive_default_desktop(),
    }
}

fn get_dir_stats(dir: &Path, exclude_names: &[&str]) -> (u64, usize) {
    if !dir.exists() {
        return (0, 0);
    }
    let mut bytes = 0u64;
    let mut files = 0usize;
    let mut stack = vec![dir.to_path_buf()];
    while let Some(cur) = stack.pop() {
        let entries = match fs::read_dir(&cur) {
            Ok(e) => e,
            Err(_) => continue,
        };
        for entry in entries.flatten() {
            let name = entry.file_name();
            let name_str = name.to_string_lossy();
            if exclude_names.iter().any(|&ex| ex == name_str) {
                continue;
            }
            let p = entry.path();
            if let Ok(ft) = entry.file_type() {
                if ft.is_dir() {
                    stack.push(p);
                } else if ft.is_file() {
                    if let Ok(meta) = entry.metadata() {
                        bytes += meta.len();
                        files += 1;
                    }
                }
            }
        }
    }
    (bytes, files)
}

fn is_file_actively_locked(path: &Path) -> bool {
    if !path.exists() {
        return false;
    }
    OpenOptions::new().read(true).write(true).open(path).is_err()
}

fn read_json_safe(path: &Path) -> Option<Value> {
    let raw = fs::read_to_string(path).ok()?;
    serde_json::from_str(&raw).ok()
}

fn check_draft_encrypted(draft_path: &Path) -> bool {
    let dc = draft_path.join("draft_content.json");
    let mut f = match File::open(&dc) {
        Ok(f) => f,
        Err(_) => return false,
    };
    let mut buf = [0u8; 24];
    let n = f.read(&mut buf).unwrap_or(0);
    let head = String::from_utf8_lossy(&buf[..n]);
    let trimmed = head.trim_start();
    !trimmed.is_empty() && !trimmed.starts_with('{') && !trimmed.starts_with('[')
}

fn path_basename_lower(raw: &str) -> String {
    let norm = raw.replace('/', "\\");
    Path::new(&norm)
        .file_name()
        .map(|n| n.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default()
}

fn system_time_ms(t: SystemTime) -> u64 {
    t.duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn now_ms() -> u64 {
    system_time_ms(SystemTime::now())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DraftSummary {
    pub folder_name: String,
    pub display_name: String,
    pub folder_path: String,
    pub draft_id: String,
    pub has_cover: bool,
    pub is_locked: bool,
    pub is_encrypted: bool,
    pub is_self_contained: bool,
    pub has_uncopied_external_media: bool,
    pub embedded_local_files: usize,
    pub embedded_local_bytes: u64,
    pub last_modified_ms: u64,
    pub duration_us: u64,
    pub timeline_materials_size: u64,
    pub core_size_bytes: u64,
    pub core_file_count: usize,
    pub backup_size_bytes: u64,
    pub matting_size_bytes: u64,
    pub agency_count: usize,
    pub embedded_files: usize,
    pub embedded_bytes: u64,
    pub mode_hint: String,
}

pub fn list_drafts(draft_root: &str) -> Vec<DraftSummary> {
    if draft_root.is_empty() || !Path::new(draft_root).exists() {
        return Vec::new();
    }
    let root = Path::new(draft_root);
    let rmi = read_json_safe(&root.join("root_meta_info.json"));
    let mut meta_by_name: HashMap<String, Value> = HashMap::new();
    if let Some(arr) = rmi.as_ref().and_then(|v| v.get("all_draft_store")).and_then(|v| v.as_array()) {
        for item in arr {
            if let Some(fp) = item.get("draft_fold_path").and_then(|v| v.as_str()) {
                let base = path_basename_lower(fp);
                if !base.is_empty() {
                    meta_by_name.insert(base, item.clone());
                }
            }
            if let Some(dn) = item.get("draft_name").and_then(|v| v.as_str()) {
                meta_by_name.insert(dn.to_ascii_lowercase(), item.clone());
            }
        }
    }

    let entries = match fs::read_dir(root) {
        Ok(e) => e,
        Err(_) => return Vec::new(),
    };

    let mut drafts = Vec::new();
    for entry in entries.flatten() {
        let folder_path = entry.path();
        if !folder_path.is_dir() {
            continue;
        }
        let dc_path = folder_path.join("draft_content.json");
        if !dc_path.exists() {
            continue;
        }
        let folder_name = entry.file_name().to_string_lossy().to_string();
        let meta = meta_by_name.get(&folder_name.to_ascii_lowercase());
        let is_locked = is_file_actively_locked(&folder_path.join(".locked"));
        let is_encrypted = check_draft_encrypted(&folder_path);
        let has_cover = folder_path.join("draft_cover.jpg").exists();

        let (backup_bytes, _) = get_dir_stats(&folder_path.join(".backup"), &[]);
        let (matting_bytes, _) = get_dir_stats(&folder_path.join("matting"), &[]);
        let (core_bytes, core_files) = get_dir_stats(&folder_path, &[".backup", ".locked"]);

        let agency = read_json_safe(&folder_path.join("draft_agency_config.json"));
        let agency_count = agency
            .as_ref()
            .and_then(|v| v.get("marterials"))
            .and_then(|v| v.as_array())
            .map(|a| a.len())
            .unwrap_or(0);

        let mut last_modified_ms = fs::metadata(&dc_path)
            .and_then(|m| m.modified())
            .map(system_time_ms)
            .unwrap_or_else(|_| now_ms());
        if let Some(tm) = meta
            .and_then(|m| m.get("tm_draft_modified"))
            .and_then(|v| v.as_u64())
        {
            let from_meta = tm / 1000;
            if from_meta > last_modified_ms {
                last_modified_ms = from_meta;
            }
        }

        let (mat_bytes, mat_files) = get_dir_stats(&folder_path.join("materials"), &[]);
        let (local_bytes, local_files) =
            get_dir_stats(&folder_path.join("Resources").join("local"), &[]);

        let mut local_media_ref_count = 0usize;
        if let Some(obj) =
            read_json_safe(&folder_path.join("key_value.json")).and_then(|v| v.as_object().cloned())
        {
            let mut seen = HashSet::new();
            for val in obj.values() {
                if val.get("materialSubcategory").and_then(|v| v.as_str()) == Some("local") {
                    if let Some(mn) = val.get("materialName").and_then(|v| v.as_str()) {
                        seen.insert(mn.to_ascii_lowercase());
                    }
                }
            }
            local_media_ref_count = seen.len();
        }

        let is_self_contained = local_files > 0;
        let has_uncopied_external_media =
            !is_self_contained && (agency_count > 0 || local_media_ref_count > 0);

        let display_name = meta
            .and_then(|m| m.get("draft_name"))
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .unwrap_or(&folder_name)
            .to_string();

        drafts.push(DraftSummary {
            folder_name,
            display_name,
            folder_path: folder_path.to_string_lossy().to_string(),
            draft_id: meta
                .and_then(|m| m.get("draft_id"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string(),
            has_cover,
            is_locked,
            is_encrypted,
            is_self_contained,
            has_uncopied_external_media,
            embedded_local_files: local_files,
            embedded_local_bytes: local_bytes,
            last_modified_ms,
            duration_us: meta
                .and_then(|m| m.get("tm_duration"))
                .and_then(|v| v.as_u64())
                .unwrap_or(0),
            timeline_materials_size: meta
                .and_then(|m| m.get("draft_timeline_materials_size"))
                .and_then(|v| v.as_u64())
                .unwrap_or(0),
            core_size_bytes: core_bytes,
            core_file_count: core_files,
            backup_size_bytes: backup_bytes,
            matting_size_bytes: matting_bytes,
            agency_count,
            embedded_files: mat_files + local_files,
            embedded_bytes: mat_bytes + local_bytes,
            mode_hint: if is_self_contained {
                "embedded".to_string()
            } else {
                "separate".to_string()
            },
        });
    }

    drafts.sort_by(|a, b| b.last_modified_ms.cmp(&a.last_modified_ms));
    drafts
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EmbeddedItem {
    pub stored_name: String,
    pub display_name: String,
    pub original_matched: bool,
    pub ext: String,
    pub category: String,
    pub category_label: String,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DraftDetail {
    pub folder_name: String,
    pub display_name: String,
    pub folder_path: String,
    pub has_cover: bool,
    pub is_locked: bool,
    pub is_encrypted: bool,
    pub has_crypto_key_store: bool,
    pub is_self_contained: bool,
    pub has_uncopied_external_media: bool,
    pub ready_to_pack: bool,
    pub external_media_ref_count: usize,
    pub embedded_local_files: usize,
    pub embedded_local_bytes: u64,
    pub embedded_items: Vec<EmbeddedItem>,
    pub core_size_bytes: u64,
    pub core_file_count: usize,
    pub backup_size_bytes: u64,
    pub backup_file_count: usize,
    pub matting_size_bytes: u64,
    pub matting_file_count: usize,
    pub timeline_materials_size: u64,
    pub duration_us: u64,
    pub root_meta_entry: Option<Value>,
    pub media_items: Vec<Value>,
    pub discovered_dirs: Vec<String>,
    pub user_fonts: Vec<UserFontInfo>,
}

fn should_skip_search_dir(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    matches!(
        lower.as_str(),
        "$recycle.bin"
            | "system volume information"
            | "windows"
            | "program files"
            | "program files (x86)"
            | "programdata"
            | "appdata"
            | "node_modules"
            | ".git"
            | ".cargo"
            | ".rustup"
            | ".venv"
            | "venv"
            | "__pycache__"
            | "recovery"
            | "msocache"
            | "perflogs"
            | "temp"
            | "tmp"
    ) || lower.starts_with('$')
}

/// 快速多盘浅层定位文件名（用于把 Resources\local 的哈希名还原为原文件名）
fn fast_locate_by_names(
    target_names: &[String],
    discovered_dirs: &[PathBuf],
    extra_dirs: &[String],
    max_depth: usize,
    time_budget_ms: u128,
) -> HashMap<String, PathBuf> {
    let mut remaining: HashSet<String> = target_names
        .iter()
        .map(|s| s.to_ascii_lowercase())
        .collect();
    let mut hits: HashMap<String, PathBuf> = HashMap::new();
    if remaining.is_empty() {
        return hits;
    }

    let start = Instant::now();
    let mut visited: HashSet<String> = HashSet::new();
    let mut roots: Vec<(PathBuf, usize)> = Vec::new();

    // 1. Discovered dirs & parent dirs (highest hit rate)
    for d in discovered_dirs {
        roots.push((d.clone(), 2));
        if let Some(parent) = d.parent() {
            roots.push((parent.to_path_buf(), 2));
        }
    }
    for d in extra_dirs {
        let p = PathBuf::from(d);
        if p.is_dir() {
            roots.push((p, 3));
        }
    }

    // 2. Common user folders
    let home = home_dir();
    for sub in ["Desktop", "Downloads", "Videos", "Music", "Pictures", "Documents"] {
        let p = home.join(sub);
        if p.is_dir() {
            roots.push((p, 3));
        }
    }

    // 3. All fixed drives shallow scan (prefer non-C data drives first)
    let mut drives = get_fixed_drives();
    drives.sort_by_key(|d| if d.to_ascii_uppercase().starts_with('C') { 1 } else { 0 });
    for drv in drives {
        roots.push((PathBuf::from(drv), max_depth));
    }

    for (root_dir, depth_limit) in roots {
        if remaining.is_empty() || start.elapsed().as_millis() > time_budget_ms {
            break;
        }
        let mut queue: VecDeque<(PathBuf, usize)> = VecDeque::new();
        queue.push_back((root_dir, 0));

        while let Some((dir, depth)) = queue.pop_front() {
            if remaining.is_empty() || start.elapsed().as_millis() > time_budget_ms {
                break;
            }
            let key = dir.to_string_lossy().to_ascii_lowercase();
            if !visited.insert(key) {
                continue;
            }
            let entries = match fs::read_dir(&dir) {
                Ok(e) => e,
                Err(_) => continue,
            };
            for entry in entries.flatten() {
                let name = entry.file_name().to_string_lossy().to_string();
                let lower = name.to_ascii_lowercase();
                let ft = match entry.file_type() {
                    Ok(t) => t,
                    Err(_) => continue,
                };
                if ft.is_file() {
                    if remaining.remove(&lower) {
                        hits.insert(lower, entry.path());
                        if remaining.is_empty() {
                            break;
                        }
                    }
                } else if ft.is_dir() && depth < depth_limit && !should_skip_search_dir(&name) {
                    queue.push_back((entry.path(), depth + 1));
                }
            }
        }
    }

    hits
}

pub fn inspect_draft(draft_path_str: &str, extra_search_dirs: &[String]) -> Result<DraftDetail, String> {
    let draft_path = PathBuf::from(draft_path_str);
    if !draft_path.exists() {
        return Err("选中的草稿目录不存在".to_string());
    }
    let dc_path = draft_path.join("draft_content.json");
    if !dc_path.exists() {
        return Err("目录中未找到 draft_content.json，不是有效的剪映草稿".to_string());
    }

    let draft_root = draft_path.parent().unwrap_or(Path::new(""));
    let folder_name = draft_path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();

    let rmi = read_json_safe(&draft_root.join("root_meta_info.json"));
    let root_meta_entry = rmi
        .as_ref()
        .and_then(|v| v.get("all_draft_store"))
        .and_then(|v| v.as_array())
        .and_then(|arr| {
            arr.iter().find(|item| {
                item.get("draft_fold_path")
                    .and_then(|v| v.as_str())
                    .map(|fp| path_basename_lower(fp) == folder_name.to_ascii_lowercase())
                    .unwrap_or(false)
            })
        })
        .cloned();

    let is_locked = is_file_actively_locked(&draft_path.join(".locked"));
    let is_encrypted = check_draft_encrypted(&draft_path);
    let has_crypto_key_store = draft_path.join("crypto_key_store.dat").exists();
    let (backup_bytes, backup_files) = get_dir_stats(&draft_path.join(".backup"), &[]);
    let (matting_bytes, matting_files) = get_dir_stats(&draft_path.join("matting"), &[]);
    let (core_bytes, core_files) = get_dir_stats(&draft_path, &[".backup", ".locked"]);

    let local_res_dir = draft_path.join("Resources").join("local");
    let (embedded_local_bytes, embedded_local_files) = get_dir_stats(&local_res_dir, &[]);
    let mut raw_local_files: Vec<(String, String, u64)> = Vec::new();
    if let Ok(entries) = fs::read_dir(&local_res_dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_file() {
                if let Ok(meta) = entry.metadata() {
                    let stored_name = entry.file_name().to_string_lossy().to_string();
                    let ext = ext_with_dot(&p);
                    raw_local_files.push((stored_name, ext, meta.len()));
                }
            }
        }
    }
    let is_self_contained = !raw_local_files.is_empty();

    let mut discovered_dirs_set: HashSet<String> = HashSet::new();
    let mut discovered_dirs: Vec<PathBuf> = Vec::new();
    let mut agency_found_paths: Vec<PathBuf> = Vec::new();
    let mut seen_file_names_lower: HashSet<String> = HashSet::new();

    if let Some(arr) = read_json_safe(&draft_path.join("draft_agency_config.json"))
        .and_then(|v| v.get("marterials").cloned())
        .and_then(|v| v.as_array().cloned())
    {
        for item in arr {
            if let Some(sp) = item.get("source_path").and_then(|v| v.as_str()) {
                let norm = PathBuf::from(sp.replace('/', "\\"));
                if let Some(fn_str) = norm.file_name().and_then(|n| n.to_str()) {
                    seen_file_names_lower.insert(fn_str.to_ascii_lowercase());
                }
                if norm.is_file() {
                    agency_found_paths.push(norm.clone());
                }
                if let Some(parent) = norm.parent() {
                    if parent.is_dir() {
                        let k = parent.to_string_lossy().to_ascii_lowercase();
                        if discovered_dirs_set.insert(k) {
                            discovered_dirs.push(parent.to_path_buf());
                        }
                    }
                }
            }
        }
    }

    let mut pending_file_names: Vec<String> = Vec::new();
    if let Some(obj) =
        read_json_safe(&draft_path.join("key_value.json")).and_then(|v| v.as_object().cloned())
    {
        for val in obj.values() {
            if val.get("materialSubcategory").and_then(|v| v.as_str()) == Some("local") {
                if let Some(mn) = val.get("materialName").and_then(|v| v.as_str()) {
                    let trimmed = mn.trim();
                    if !trimmed.is_empty() {
                        let lower = trimmed.to_ascii_lowercase();
                        if seen_file_names_lower.insert(lower) {
                            pending_file_names.push(trimmed.to_string());
                        }
                    }
                }
            }
        }
    }

    let external_media_ref_count = seen_file_names_lower.len();
    let has_uncopied_external_media = !is_self_contained && external_media_ref_count > 0;
    let ready_to_pack = is_self_contained || !has_uncopied_external_media;

    let mut embedded_items: Vec<EmbeddedItem> = Vec::new();
    if is_self_contained {
        let mut name_map_by_size: HashMap<String, Vec<String>> = HashMap::new();
        fn push_candidate(map: &mut HashMap<String, Vec<String>>, file_path: &Path) {
            if let Ok(meta) = fs::metadata(file_path) {
                if !meta.is_file() {
                    return;
                }
                let ext = ext_with_dot(file_path);
                let key = format!("{}:{}", ext, meta.len());
                if let Some(base) = file_path.file_name().and_then(|n| n.to_str()) {
                    let list = map.entry(key).or_default();
                    let s = base.to_string();
                    if !list.contains(&s) {
                        list.push(s);
                    }
                }
            }
        }

        for p in &agency_found_paths {
            push_candidate(&mut name_map_by_size, p);
        }

        for dir in &discovered_dirs {
            if let Ok(entries) = fs::read_dir(dir) {
                for entry in entries.flatten() {
                    let p = entry.path();
                    if p.is_file() {
                        push_candidate(&mut name_map_by_size, &p);
                    }
                }
            }
        }

        let unresolved_count = raw_local_files
            .iter()
            .filter(|(_, ext, sz)| !name_map_by_size.contains_key(&format!("{}:{}", ext, sz)))
            .count();
        if unresolved_count > 0 && !pending_file_names.is_empty() {
            let located = fast_locate_by_names(
                &pending_file_names,
                &discovered_dirs,
                extra_search_dirs,
                4,
                2200,
            );
            for p in located.values() {
                push_candidate(&mut name_map_by_size, p);
            }
        }

        let mut fallback_idx = 1usize;
        for (stored_name, ext, size_bytes) in &raw_local_files {
            let (category, category_label) = classify_media_ext(ext);
            let key = format!("{}:{}", ext, size_bytes);
            let (display_name, original_matched) = match name_map_by_size.get_mut(&key) {
                Some(list) if !list.is_empty() => (list.remove(0), true),
                _ => {
                    let short_hash: String = stored_name.chars().take(8).collect();
                    let dn = format!("内置{} #{}（{}{}）", category_label, fallback_idx, short_hash, ext);
                    fallback_idx += 1;
                    (dn, false)
                }
            };
            embedded_items.push(EmbeddedItem {
                stored_name: stored_name.clone(),
                display_name,
                original_matched,
                ext: ext.clone(),
                category: category.to_string(),
                category_label: category_label.to_string(),
                size_bytes: *size_bytes,
            });
        }

        embedded_items.sort_by(|a, b| {
            let ra = category_rank(&a.category);
            let rb = category_rank(&b.category);
            if ra != rb {
                ra.cmp(&rb)
            } else {
                a.display_name
                    .to_ascii_lowercase()
                    .cmp(&b.display_name.to_ascii_lowercase())
            }
        });
    }

    let display_name = root_meta_entry
        .as_ref()
        .and_then(|m| m.get("draft_name"))
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .unwrap_or(&folder_name)
        .to_string();

    Ok(DraftDetail {
        folder_name,
        display_name,
        folder_path: draft_path.to_string_lossy().to_string(),
        has_cover: draft_path.join("draft_cover.jpg").exists(),
        is_locked,
        is_encrypted,
        has_crypto_key_store,
        is_self_contained,
        has_uncopied_external_media,
        ready_to_pack,
        external_media_ref_count,
        embedded_local_files,
        embedded_local_bytes,
        embedded_items,
        core_size_bytes: core_bytes,
        core_file_count: core_files,
        backup_size_bytes: backup_bytes,
        backup_file_count: backup_files,
        matting_size_bytes: matting_bytes,
        matting_file_count: matting_files,
        timeline_materials_size: root_meta_entry
            .as_ref()
            .and_then(|m| m.get("draft_timeline_materials_size"))
            .and_then(|v| v.as_u64())
            .unwrap_or(0),
        duration_us: root_meta_entry
            .as_ref()
            .and_then(|m| m.get("tm_duration"))
            .and_then(|v| v.as_u64())
            .unwrap_or(0),
        root_meta_entry,
        media_items: Vec::new(),
        discovered_dirs: discovered_dirs
            .iter()
            .map(|p| p.to_string_lossy().to_string())
            .collect(),
        user_fonts: read_user_fonts(),
    })
}

/// 安全原子合并写入目标电脑的 root_meta_info.json
pub fn merge_root_meta_info(
    target_draft_root: &str,
    final_draft_name: &str,
    source_root_entry: Option<&Value>,
    overwrite: bool,
) -> Result<String, String> {
    let root_path = PathBuf::from(target_draft_root);
    fs::create_dir_all(&root_path).map_err(|e| format!("无法创建草稿根目录: {}", e))?;

    let abs_root = fs::canonicalize(&root_path).unwrap_or_else(|_| root_path.clone());
    let norm_root_fwd = strip_unc_prefix(&abs_root.to_string_lossy()).replace('\\', "/");
    let norm_root_fwd = norm_root_fwd.trim_end_matches('/').to_string();
    let draft_fold_fwd = format!("{}/{}", norm_root_fwd, final_draft_name);

    let rmi_path = root_path.join("root_meta_info.json");
    let mut rmi = read_json_safe(&rmi_path);
    if rmi.is_some() && rmi_path.exists() {
        let bak_path = root_path.join("root_meta_info.json.jypacker.bak");
        let _ = fs::copy(&rmi_path, &bak_path);
    }

    let valid_rmi = rmi
        .as_ref()
        .and_then(|v| v.get("all_draft_store"))
        .and_then(|v| v.as_array())
        .is_some();

    if !valid_rmi {
        rmi = Some(json!({
            "all_draft_store": [],
            "draft_ids": 1,
            "root_path": norm_root_fwd
        }));
    }

    let mut rmi_val = rmi.unwrap();
    let now_us = now_ms() * 1000;

    let store = rmi_val
        .get_mut("all_draft_store")
        .and_then(|v| v.as_array_mut())
        .ok_or_else(|| "root_meta_info.json 格式异常".to_string())?;

    let existing_idx = store.iter().position(|item| {
        item.get("draft_fold_path")
            .and_then(|v| v.as_str())
            .map(|fp| path_basename_lower(fp) == final_draft_name.to_ascii_lowercase())
            .unwrap_or(false)
    });

    let existing_draft_id = existing_idx
        .and_then(|i| store.get(i))
        .and_then(|item| item.get("draft_id"))
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());

    let mut new_entry = match source_root_entry {
        Some(Value::Object(map)) => Value::Object(map.clone()),
        _ => json!({
            "draft_cloud_last_action_download": false,
            "draft_cloud_purchase_info": "",
            "draft_cloud_template_id": "",
            "draft_cloud_tutorial_info": "",
            "draft_cloud_videocut_purchase_info": "",
            "draft_is_ai_shorts": false,
            "draft_is_invisible": false,
            "draft_new_version": "",
            "draft_timeline_materials_size": 0,
            "draft_type": "",
            "tm_draft_cloud_completed": "",
            "tm_draft_cloud_modified": 0,
            "tm_draft_create": now_us,
            "tm_draft_removed": 0,
            "tm_duration": 0
        }),
    };

    let has_cover = root_path
        .join(final_draft_name)
        .join("draft_cover.jpg")
        .exists();
    let draft_id = if overwrite {
        existing_draft_id.unwrap_or_else(|| Uuid::new_v4().to_string().to_ascii_uppercase())
    } else {
        Uuid::new_v4().to_string().to_ascii_uppercase()
    };

    if let Some(obj) = new_entry.as_object_mut() {
        obj.insert(
            "draft_cover".to_string(),
            Value::String(if has_cover {
                format!("{}\\draft_cover.jpg", draft_fold_fwd)
            } else {
                String::new()
            }),
        );
        obj.insert("draft_fold_path".to_string(), Value::String(draft_fold_fwd.clone()));
        obj.insert("draft_id".to_string(), Value::String(draft_id));
        obj.insert(
            "draft_json_file".to_string(),
            Value::String(format!("{}\\draft_content.json", draft_fold_fwd)),
        );
        obj.insert(
            "draft_name".to_string(),
            Value::String(final_draft_name.to_string()),
        );
        obj.insert("draft_root_path".to_string(), Value::String(norm_root_fwd.clone()));
        obj.insert("tm_draft_modified".to_string(), json!(now_us));
    }

    if let Some(idx) = existing_idx {
        store.remove(idx);
    }
    store.insert(0, new_entry);

    let store_len = store.len() as u64;
    let prev_ids = rmi_val
        .get("draft_ids")
        .and_then(|v| v.as_u64())
        .unwrap_or(0);
    if let Some(root_obj) = rmi_val.as_object_mut() {
        root_obj.insert("draft_ids".to_string(), json!(prev_ids.max(store_len) + 1));
        root_obj.insert("root_path".to_string(), Value::String(norm_root_fwd));
    }

    let tmp_path = root_path.join(format!("root_meta_info.json.tmp_{}", now_ms()));
    let serialized =
        serde_json::to_string(&rmi_val).map_err(|e| format!("序列化草稿索引失败: {}", e))?;
    fs::write(&tmp_path, serialized).map_err(|e| format!("写入临时草稿索引失败: {}", e))?;
    if rmi_path.exists() {
        let _ = fs::remove_file(&rmi_path);
    }
    fs::rename(&tmp_path, &rmi_path).map_err(|e| format!("替换草稿索引失败: {}", e))?;

    Ok(rmi_path.to_string_lossy().to_string())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScannedMediaFile {
    pub file_name: String,
    pub path: String,
    pub size_bytes: u64,
    pub ext: String,
}

pub fn scan_media_folder(folder_path: &str, recursive: bool) -> Vec<ScannedMediaFile> {
    let root = PathBuf::from(folder_path);
    if !root.is_dir() {
        return Vec::new();
    }
    let mut results = Vec::new();
    let mut queue: VecDeque<(PathBuf, usize)> = VecDeque::new();
    queue.push_back((root, 0));

    while let Some((dir, depth)) = queue.pop_front() {
        let entries = match fs::read_dir(&dir) {
            Ok(e) => e,
            Err(_) => continue,
        };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            let p = entry.path();
            if let Ok(ft) = entry.file_type() {
                if ft.is_dir() && recursive && depth < 3 && !name.starts_with('.') {
                    queue.push_back((p, depth + 1));
                } else if ft.is_file() {
                    let ext = ext_with_dot(&p);
                    if is_media_ext(&ext) {
                        if let Ok(meta) = entry.metadata() {
                            results.push(ScannedMediaFile {
                                file_name: name,
                                path: p.to_string_lossy().to_string(),
                                size_bytes: meta.len(),
                                ext,
                            });
                        }
                    }
                }
            }
        }
    }
    results.sort_by(|a, b| {
        a.file_name
            .to_ascii_lowercase()
            .cmp(&b.file_name.to_ascii_lowercase())
    });
    results
}

pub fn deep_search_files(file_names: &[String]) -> (Vec<Value>, u128, usize) {
    let start = Instant::now();
    let drives = get_fixed_drives();
    let hits = fast_locate_by_names(file_names, &[], &[], 6, 8000);
    let mut matched = Vec::new();
    for fn_req in file_names {
        if let Some(p) = hits.get(&fn_req.to_ascii_lowercase()) {
            if let Ok(meta) = fs::metadata(p) {
                matched.push(json!({
                    "fileName": p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default(),
                    "requestedName": fn_req,
                    "path": p.to_string_lossy().to_string(),
                    "sizeBytes": meta.len(),
                    "label": "本机扫描定位"
                }));
            }
        }
    }
    (matched, start.elapsed().as_millis(), drives.len())
}
