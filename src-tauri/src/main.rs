#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod jianying;
mod packager;
mod winapi_utils;

use jianying::{
    deep_search_files, detect_environment, ext_with_dot, home_dir, inspect_draft, is_media_ext,
    list_drafts, local_app_data_dir, scan_media_folder,
};
use packager::{
    inspect_package_zip, sanitize_filename, start_import_job, start_pack_job, ImportOptions,
    JobStore, PackOptions,
};
use percent_encoding::percent_decode_str;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::http::{Response, StatusCode};
use tauri::{Emitter, Manager, State};
use winapi_utils::{
    apply_dark_titlebar, get_fixed_drives, is_interactive_default_desktop, open_external_url,
    reveal_in_explorer, write_clipboard_text,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AppSettings {
    use_default_export_dir: bool,
    default_export_dir: String,
    default_import_media_root: String,
    custom_draft_root: String,
}

fn settings_file_path() -> PathBuf {
    local_app_data_dir()
        .join("JianyingPacker")
        .join("settings.json")
}

fn default_settings() -> AppSettings {
    let home = home_dir();
    let desktop_export = home
        .join("Desktop")
        .join("剪映草稿包")
        .to_string_lossy()
        .to_string();
    let media_root = if Path::new("D:\\").exists() {
        "D:\\剪映导入素材".to_string()
    } else {
        home.join("Videos")
            .join("剪映导入素材")
            .to_string_lossy()
            .to_string()
    };
    AppSettings {
        use_default_export_dir: false,
        default_export_dir: desktop_export,
        default_import_media_root: media_root,
        custom_draft_root: String::new(),
    }
}

fn load_settings() -> AppSettings {
    let defaults = default_settings();
    let p = settings_file_path();
    let raw = match fs::read_to_string(&p) {
        Ok(s) => s,
        Err(_) => return defaults,
    };
    let parsed: Value = match serde_json::from_str(&raw) {
        Ok(v) => v,
        Err(_) => return defaults,
    };
    AppSettings {
        use_default_export_dir: parsed
            .get("useDefaultExportDir")
            .and_then(|v| v.as_bool())
            .unwrap_or(defaults.use_default_export_dir),
        default_export_dir: parsed
            .get("defaultExportDir")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .unwrap_or(defaults.default_export_dir),
        default_import_media_root: parsed
            .get("defaultImportMediaRoot")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .unwrap_or(defaults.default_import_media_root),
        custom_draft_root: parsed
            .get("customDraftRoot")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .unwrap_or(defaults.custom_draft_root),
    }
}

fn save_settings_partial(partial: &Value) -> Result<AppSettings, String> {
    let mut s = load_settings();
    if let Some(b) = partial.get("useDefaultExportDir").and_then(|v| v.as_bool()) {
        s.use_default_export_dir = b;
    }
    if let Some(v) = partial.get("defaultExportDir").and_then(|v| v.as_str()) {
        s.default_export_dir = v.trim().to_string();
    }
    if let Some(v) = partial.get("defaultImportMediaRoot").and_then(|v| v.as_str()) {
        s.default_import_media_root = v.trim().to_string();
    }
    if let Some(v) = partial.get("customDraftRoot").and_then(|v| v.as_str()) {
        s.custom_draft_root = v.trim().to_string();
    }
    let p = settings_file_path();
    if let Some(parent) = p.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let text = serde_json::to_string_pretty(&s).map_err(|e| e.to_string())?;
    fs::write(&p, text).map_err(|e| format!("保存设置失败: {}", e))?;
    Ok(s)
}

#[tauri::command]
async fn cmd_get_env() -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let settings = load_settings();
        let env = detect_environment(&settings.custom_draft_root);
        Ok(json!({ "ok": true, "env": env, "settings": settings }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn cmd_save_settings(settings: Value) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let saved = save_settings_partial(&settings)?;
        let env = detect_environment(&saved.custom_draft_root);
        Ok(json!({ "ok": true, "settings": saved, "env": env }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn cmd_list_drafts(root: Option<String>) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let settings = load_settings();
        let env = detect_environment(&settings.custom_draft_root);
        let draft_root = root
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| env.active_draft_root.clone());
        let drafts = list_drafts(&draft_root);
        Ok(json!({
            "ok": true,
            "draftRoot": draft_root,
            "drafts": drafts,
            "jianyingRunning": env.jianying_running
        }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn cmd_inspect_draft(
    draft_path: String,
    extra_search_dirs: Option<Vec<String>>,
) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let extras = extra_search_dirs.unwrap_or_default();
        let detail = inspect_draft(&draft_path, &extras)?;
        Ok(json!({ "ok": true, "detail": detail }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn cmd_scan_folder(folder_path: String, recursive: Option<bool>) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let files = scan_media_folder(&folder_path, recursive.unwrap_or(true));
        Ok(json!({ "ok": true, "folderPath": folder_path, "files": files }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn cmd_deep_search(file_names: Vec<String>) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (matched, elapsed_ms, drives_scanned) = deep_search_files(&file_names);
        Ok(json!({
            "ok": true,
            "matched": matched,
            "elapsedMs": elapsed_ms,
            "drivesScanned": drives_scanned
        }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn cmd_browse_fs(dir: Option<String>, mode: Option<String>) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mode = mode.unwrap_or_else(|| "folder".to_string());
        let drives = get_fixed_drives();
        let home = home_dir();
        let quick_dirs: Vec<Value> = [
            ("桌面", home.join("Desktop")),
            ("视频", home.join("Videos")),
            ("下载", home.join("Downloads")),
            ("文档", home.join("Documents")),
        ]
        .into_iter()
        .filter(|(_, p)| p.exists())
        .map(|(label, p)| json!({ "label": label, "path": p.to_string_lossy().to_string() }))
        .collect();

        let mut current_dir = dir
            .filter(|s| !s.trim().is_empty())
            .map(PathBuf::from)
            .filter(|p| p.is_dir())
            .unwrap_or_else(|| home.join("Desktop"));
        if !current_dir.is_dir() {
            current_dir = drives
                .first()
                .map(PathBuf::from)
                .unwrap_or_else(|| home.clone());
        }

        let parent_dir = current_dir
            .parent()
            .filter(|p| *p != current_dir.as_path())
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_default();

        let mut dirs: Vec<(String, String)> = Vec::new();
        let mut files: Vec<(String, String, u64)> = Vec::new();

        if let Ok(entries) = fs::read_dir(&current_dir) {
            for entry in entries.flatten() {
                let name = entry.file_name().to_string_lossy().to_string();
                if name.starts_with('$') || name == "System Volume Information" {
                    continue;
                }
                let p = entry.path();
                if let Ok(ft) = entry.file_type() {
                    if ft.is_dir() {
                        dirs.push((name, p.to_string_lossy().to_string()));
                    } else if ft.is_file() && mode != "folder" {
                        let ext = ext_with_dot(&p);
                        if (mode == "open-zip" || mode == "save-zip") && ext != ".zip" {
                            continue;
                        }
                        if mode == "open-media" && !is_media_ext(&ext) {
                            continue;
                        }
                        if let Ok(meta) = entry.metadata() {
                            files.push((name, p.to_string_lossy().to_string(), meta.len()));
                        }
                    }
                }
            }
        }

        dirs.sort_by(|a, b| a.0.to_ascii_lowercase().cmp(&b.0.to_ascii_lowercase()));
        files.sort_by(|a, b| a.0.to_ascii_lowercase().cmp(&b.0.to_ascii_lowercase()));

        Ok(json!({
            "ok": true,
            "currentDir": current_dir.to_string_lossy().to_string(),
            "parentDir": parent_dir,
            "drives": drives,
            "quickDirs": quick_dirs,
            "dirs": dirs.into_iter().map(|(n, p)| json!({ "name": n, "path": p })).collect::<Vec<_>>(),
            "files": files.into_iter().map(|(n, p, sz)| json!({ "name": n, "path": p, "sizeBytes": sz })).collect::<Vec<_>>(),
        }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn cmd_create_dir(parent_dir: String, name: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let parent = PathBuf::from(&parent_dir);
        let safe_name = sanitize_filename(&name, "");
        if !parent.is_dir() || safe_name.is_empty() {
            return Err("无效的文件夹名称".to_string());
        }
        let created = parent.join(&safe_name);
        fs::create_dir_all(&created).map_err(|e| format!("创建文件夹失败: {}", e))?;
        Ok(json!({ "ok": true, "path": created.to_string_lossy().to_string() }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn cmd_pick_folder(
    window: tauri::WebviewWindow,
    title: Option<String>,
    initial_dir: Option<String>,
) -> Result<Value, String> {
    if !is_interactive_default_desktop() {
        return Ok(json!({ "ok": true, "cancelled": false, "fallbackNeeded": true, "path": Value::Null }));
    }
    tauri::async_runtime::spawn_blocking(move || {
        let mut dlg = rfd::FileDialog::new()
            .set_title(title.as_deref().unwrap_or("选择文件夹"))
            .set_parent(&window);
        if let Some(ref dir) = initial_dir {
            let trimmed = dir.trim();
            if !trimmed.is_empty() && Path::new(trimmed).is_dir() {
                dlg = dlg.set_directory(trimmed);
            }
        }
        match dlg.pick_folder() {
            Some(path) => Ok(json!({ "ok": true, "cancelled": false, "path": path.to_string_lossy().to_string() })),
            None => Ok(json!({ "ok": true, "cancelled": true, "path": Value::Null })),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn cmd_save_zip_dialog(
    window: tauri::WebviewWindow,
    title: Option<String>,
    default_name: Option<String>,
    initial_dir: Option<String>,
) -> Result<Value, String> {
    if !is_interactive_default_desktop() {
        return Ok(json!({ "ok": true, "cancelled": false, "fallbackNeeded": true, "path": Value::Null }));
    }
    tauri::async_runtime::spawn_blocking(move || {
        let mut dlg = rfd::FileDialog::new()
            .set_title(title.as_deref().unwrap_or("保存剪映草稿包 (.zip)"))
            .add_filter("ZIP 草稿包", &["zip"])
            .set_file_name(default_name.as_deref().unwrap_or("剪映草稿包.zip"))
            .set_parent(&window);
        let chosen_dir = initial_dir
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty() && Path::new(s).is_dir())
            .map(PathBuf::from)
            .or_else(|| {
                let d = home_dir().join("Desktop");
                if d.is_dir() { Some(d) } else { None }
            });
        if let Some(dir) = chosen_dir {
            dlg = dlg.set_directory(dir);
        }
        match dlg.save_file() {
            Some(path) => {
                let mut s = path.to_string_lossy().to_string();
                if !s.to_ascii_lowercase().ends_with(".zip") {
                    s.push_str(".zip");
                }
                Ok(json!({ "ok": true, "cancelled": false, "path": s }))
            }
            None => Ok(json!({ "ok": true, "cancelled": true, "path": Value::Null })),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn cmd_open_zip_dialog(
    window: tauri::WebviewWindow,
    title: Option<String>,
    initial_dir: Option<String>,
) -> Result<Value, String> {
    if !is_interactive_default_desktop() {
        return Ok(json!({ "ok": true, "cancelled": false, "fallbackNeeded": true, "path": Value::Null }));
    }
    tauri::async_runtime::spawn_blocking(move || {
        let mut dlg = rfd::FileDialog::new()
            .set_title(title.as_deref().unwrap_or("选择剪映草稿包 (.zip)"))
            .add_filter("ZIP 草稿包", &["zip"])
            .set_parent(&window);
        let chosen_dir = initial_dir
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty() && Path::new(s).is_dir())
            .map(PathBuf::from)
            .or_else(|| {
                let d = home_dir().join("Desktop");
                if d.is_dir() { Some(d) } else { None }
            });
        if let Some(dir) = chosen_dir {
            dlg = dlg.set_directory(dir);
        }
        match dlg.pick_file() {
            Some(path) => Ok(json!({ "ok": true, "cancelled": false, "path": path.to_string_lossy().to_string() })),
            None => Ok(json!({ "ok": true, "cancelled": true, "path": Value::Null })),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn cmd_open_media_dialog(
    window: tauri::WebviewWindow,
    title: Option<String>,
    initial_dir: Option<String>,
) -> Result<Value, String> {
    if !is_interactive_default_desktop() {
        return Ok(json!({ "ok": true, "cancelled": false, "fallbackNeeded": true, "items": [] }));
    }
    tauri::async_runtime::spawn_blocking(move || {
        let mut dlg = rfd::FileDialog::new()
            .set_title(title.as_deref().unwrap_or("选择要补充的素材文件"))
            .add_filter(
                "音视频与图片素材",
                &[
                    "mp4", "mov", "mkv", "avi", "webm", "mp3", "wav", "m4a", "aac", "flac", "ogg",
                    "png", "jpg", "jpeg", "webp", "gif", "bmp", "srt", "ass", "ttf", "otf",
                ],
            )
            .set_parent(&window);
        if let Some(ref dir) = initial_dir {
            let trimmed = dir.trim();
            if !trimmed.is_empty() && Path::new(trimmed).is_dir() {
                dlg = dlg.set_directory(trimmed);
            }
        }
        match dlg.pick_files() {
            Some(paths) if !paths.is_empty() => {
                let items: Vec<Value> = paths
                    .into_iter()
                    .filter_map(|p| {
                        let meta = fs::metadata(&p).ok()?;
                        Some(json!({
                            "fileName": p.file_name()?.to_string_lossy().to_string(),
                            "path": p.to_string_lossy().to_string(),
                            "sizeBytes": meta.len()
                        }))
                    })
                    .collect();
                Ok(json!({ "ok": true, "cancelled": false, "items": items }))
            }
            _ => Ok(json!({ "ok": true, "cancelled": true, "items": [] })),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn cmd_start_pack(jobs: State<'_, JobStore>, payload: PackOptions) -> Result<Value, String> {
    let job = start_pack_job(jobs.inner().clone(), payload)?;
    Ok(json!({ "ok": true, "job": job }))
}

#[tauri::command]
async fn cmd_inspect_package_zip(zip_path: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let info = inspect_package_zip(&zip_path)?;
        Ok(json!({ "ok": true, "info": info }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn cmd_check_import_target(
    target_draft_root: String,
    target_draft_name: String,
) -> Result<Value, String> {
    let safe_name = sanitize_filename(&target_draft_name, "");
    let target_path = if !target_draft_root.is_empty() && !safe_name.is_empty() {
        Path::new(&target_draft_root)
            .join(&safe_name)
            .to_string_lossy()
            .to_string()
    } else {
        String::new()
    };
    let exists = !target_path.is_empty() && Path::new(&target_path).exists();
    Ok(json!({ "ok": true, "exists": exists, "targetPath": target_path }))
}

#[tauri::command]
fn cmd_start_import(jobs: State<'_, JobStore>, payload: ImportOptions) -> Result<Value, String> {
    let job = start_import_job(jobs.inner().clone(), payload)?;
    Ok(json!({ "ok": true, "job": job }))
}

#[tauri::command]
fn cmd_get_job(jobs: State<'_, JobStore>, job_id: String) -> Result<Value, String> {
    match jobs.get(&job_id) {
        Some(job) => Ok(json!({ "ok": true, "job": job })),
        None => Err("未找到任务".to_string()),
    }
}

#[tauri::command]
fn cmd_reveal_in_explorer(path: String) -> Result<Value, String> {
    reveal_in_explorer(Path::new(&path))?;
    Ok(json!({ "ok": true }))
}

#[tauri::command]
fn cmd_copy_clipboard(text: String) -> Result<Value, String> {
    write_clipboard_text(&text)?;
    Ok(json!({ "ok": true }))
}

#[tauri::command]
fn cmd_open_external_url(url: String) -> Result<Value, String> {
    open_external_url(&url)?;
    Ok(json!({ "ok": true }))
}

fn extract_query_param(query: &str, key: &str) -> Option<String> {
    for pair in query.split('&') {
        let mut it = pair.splitn(2, '=');
        let k = it.next()?;
        let v = it.next().unwrap_or("");
        if k == key {
            return percent_decode_str(v).decode_utf8().ok().map(|s| s.into_owned());
        }
    }
    None
}

fn main() {
    let job_store = JobStore::default();

    tauri::Builder::default()
        .setup(|app| {
            if let Some(win) = app.get_webview_window("main") {
                #[cfg(windows)]
                if let Ok(hwnd) = win.hwnd() {
                    apply_dark_titlebar(hwnd.0 as *mut std::ffi::c_void);
                }
                if let Ok(Some(mon)) = win.current_monitor() {
                    let scale = mon.scale_factor();
                    let mon_w = mon.size().width as f64 / scale;
                    let mon_h = mon.size().height as f64 / scale;
                    let target_w = 1400.0_f64.min((mon_w - 48.0).max(1060.0));
                    let target_h = 930.0_f64.min((mon_h - 76.0).max(700.0));
                    let _ = win.set_size(tauri::Size::Logical(tauri::LogicalSize::new(
                        target_w, target_h,
                    )));
                }
                let _ = win.center();
                let _ = win.show();
            }
            Ok(())
        })
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.unminimize();
                let _ = win.show();
                let _ = win.set_focus();
            }
        }))
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::DragDrop(ev) = event {
                match ev {
                    tauri::DragDropEvent::Enter { paths, .. } => {
                        let list: Vec<String> = paths
                            .iter()
                            .map(|p| p.to_string_lossy().to_string())
                            .collect();
                        let _ = window.emit("jy-file-drag-enter", json!({ "paths": list }));
                    }
                    tauri::DragDropEvent::Leave => {
                        let _ = window.emit("jy-file-drag-leave", json!({}));
                    }
                    tauri::DragDropEvent::Drop { paths, .. } => {
                        let list: Vec<String> = paths
                            .iter()
                            .map(|p| p.to_string_lossy().to_string())
                            .collect();
                        let _ = window.emit("jy-file-drop", json!({ "paths": list }));
                    }
                    _ => {}
                }
            }
        })
        .manage(job_store)
        .register_uri_scheme_protocol("jycover", |_ctx, request| {
            let query = request.uri().query().unwrap_or("");
            if let Some(folder) = extract_query_param(query, "path") {
                let cover_path = Path::new(&folder).join("draft_cover.jpg");
                if let Ok(bytes) = fs::read(&cover_path) {
                    return Response::builder()
                        .status(StatusCode::OK)
                        .header("Content-Type", "image/jpeg")
                        .header("Cache-Control", "private, max-age=60")
                        .header("Access-Control-Allow-Origin", "*")
                        .body(bytes)
                        .unwrap();
                }
            }
            Response::builder()
                .status(StatusCode::NOT_FOUND)
                .header("Access-Control-Allow-Origin", "*")
                .body(Vec::new())
                .unwrap()
        })
        .invoke_handler(tauri::generate_handler![
            cmd_get_env,
            cmd_save_settings,
            cmd_list_drafts,
            cmd_inspect_draft,
            cmd_scan_folder,
            cmd_deep_search,
            cmd_browse_fs,
            cmd_create_dir,
            cmd_pick_folder,
            cmd_save_zip_dialog,
            cmd_open_zip_dialog,
            cmd_open_media_dialog,
            cmd_start_pack,
            cmd_inspect_package_zip,
            cmd_check_import_target,
            cmd_start_import,
            cmd_get_job,
            cmd_reveal_in_explorer,
            cmd_copy_clipboard,
            cmd_open_external_url,
        ])
        .run(tauri::generate_context!())
        .expect("启动剪映草稿盒失败");
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn test_real_env_and_sandboxed_roundtrip() {
        // 1. Live environment detection
        let env = detect_environment("");
        assert!(!env.active_draft_root.is_empty(), "draft root must be detected");
        assert!(env.draft_root_exists, "draft root should exist on dev PC");
        println!(
            "ENV OK: version={}, running={}, root={}, fonts={}",
            env.active_version,
            env.jianying_running,
            env.active_draft_root,
            env.user_fonts.len()
        );

        // 2. List drafts & inspect self-contained draft
        let drafts = list_drafts(&env.active_draft_root);
        assert!(!drafts.is_empty(), "should detect local drafts");
        let ready = drafts
            .iter()
            .find(|d| d.is_self_contained)
            .expect("should have at least one ready draft");
        let detail = inspect_draft(&ready.folder_path, &[]).expect("inspect_draft failed");
        assert!(detail.ready_to_pack);
        assert!(detail.is_self_contained);
        assert!(!detail.embedded_items.is_empty());
        let matched_count = detail
            .embedded_items
            .iter()
            .filter(|i| i.original_matched)
            .count();
        println!(
            "INSPECT OK: draft={}, embedded={}, matched_orig={}",
            detail.display_name,
            detail.embedded_items.len(),
            matched_count
        );

        // Verify strict category order (video <= audio <= image <= subtitle <= other)
        for win in detail.embedded_items.windows(2) {
            assert!(
                jianying::category_rank(&win[0].category)
                    <= jianying::category_rank(&win[1].category),
                "embedded_items must be strictly grouped by category"
            );
        }

        // 3. Sandboxed pack -> inspect -> import round-trip (uses synthetic draft in temp dir for speed)
        let sandbox = std::env::temp_dir().join(format!("jypacker_rust_test_{}", jianying::now_ms()));
        let src_draft = sandbox.join("src_draft");
        let src_local = src_draft.join("Resources").join("local");
        fs::create_dir_all(&src_local).unwrap();
        fs::write(src_draft.join("draft_content.json"), "{\"test\":true}").unwrap();
        fs::write(src_local.join("aaa11111.mp4"), vec![0x42u8; 4096]).unwrap();
        fs::write(src_local.join("bbb22222.mp3"), vec![0x24u8; 2048]).unwrap();
        fs::write(src_local.join("ccc33333.srt"), "1\n00:00:00,000 --> 00:00:01,000\n你好\n").unwrap();

        let out_zip = sandbox.join("测试工程包.zip");
        let jobs = JobStore::default();
        let pack_job = start_pack_job(
            jobs.clone(),
            PackOptions {
                draft_path: src_draft.to_string_lossy().to_string(),
                draft_name: Some("测试草稿".to_string()),
                source_version: Some("6.0.1.11779".to_string()),
                root_meta_entry: None,
                embedded_items: vec![
                    json!({ "storedName": "aaa11111.mp4", "displayName": "开场.mp4", "ext": ".mp4", "category": "video", "categoryLabel": "视频", "sizeBytes": 4096 }),
                    json!({ "storedName": "bbb22222.mp3", "displayName": "配乐.mp3", "ext": ".mp3", "category": "audio", "categoryLabel": "音频", "sizeBytes": 2048 }),
                    json!({ "storedName": "ccc33333.srt", "displayName": "字幕.srt", "ext": ".srt", "category": "subtitle", "categoryLabel": "字幕", "sizeBytes": 39 }),
                ],
                media_files: vec![],
                font_files: vec![],
                exclude_backup: true,
                exclude_matting: false,
                output_zip_path: out_zip.to_string_lossy().to_string(),
                package_note: String::new(),
            },
        )
        .expect("start_pack_job failed");

        let pack_done = loop {
            let j = jobs.get(&pack_job.id).unwrap();
            if j.status != "running" {
                break j;
            }
            std::thread::sleep(Duration::from_millis(20));
        };
        assert_eq!(pack_done.status, "completed", "pack error: {:?}", pack_done.error);
        assert!(out_zip.is_file());

        let pkg_info = inspect_package_zip(&out_zip.to_string_lossy()).expect("inspect_package_zip failed");
        assert!(pkg_info.is_standard_bundle);
        assert_eq!(pkg_info.draft_name, "测试草稿");
        assert_eq!(pkg_info.embedded_local_count, 3);
        assert_eq!(pkg_info.embedded_manifest.len(), 3);
        assert_eq!(pkg_info.embedded_manifest[0]["displayName"], "开场.mp4");
        assert_eq!(pkg_info.embedded_manifest[1]["displayName"], "配乐.mp3");
        assert_eq!(pkg_info.embedded_manifest[2]["displayName"], "字幕.srt");

        let target_root = sandbox.join("target_drafts");
        let imp_job = start_import_job(
            jobs.clone(),
            ImportOptions {
                zip_path: out_zip.to_string_lossy().to_string(),
                target_draft_root: target_root.to_string_lossy().to_string(),
                target_draft_name: Some("测试草稿".to_string()),
                conflict_mode: "rename".to_string(),
                target_media_dir: String::new(),
                import_media: true,
                install_fonts: false,
            },
        )
        .expect("start_import_job failed");

        let imp_done = loop {
            let j = jobs.get(&imp_job.id).unwrap();
            if j.status != "running" {
                break j;
            }
            std::thread::sleep(Duration::from_millis(20));
        };
        assert_eq!(imp_done.status, "completed", "import error: {:?}", imp_done.error);
        assert!(target_root.join("测试草稿").join("draft_content.json").is_file());
        assert!(target_root.join("测试草稿").join("Resources").join("local").join("aaa11111.mp4").is_file());
        let rmi_raw = fs::read_to_string(target_root.join("root_meta_info.json")).unwrap();
        let rmi_val: Value = serde_json::from_str(&rmi_raw).unwrap();
        assert_eq!(rmi_val["all_draft_store"][0]["draft_name"], "测试草稿");

        let _ = fs::remove_dir_all(&sandbox);
        println!("SANDBOX ROUNDTRIP OK!");
    }
}
