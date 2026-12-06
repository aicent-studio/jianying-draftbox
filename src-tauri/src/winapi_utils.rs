use std::collections::HashSet;
use std::ffi::OsStr;
use std::os::windows::ffi::OsStrExt;
use std::os::windows::process::CommandExt;
use std::path::Path;
use std::process::Command;

#[cfg(windows)]
mod ffi {
    use std::ffi::c_void;

    pub type HANDLE = *mut c_void;
    pub type HWND = *mut c_void;
    pub type HGLOBAL = *mut c_void;
    pub type BOOL = i32;
    pub type DWORD = u32;
    pub type UINT = u32;
    pub type WPARAM = usize;
    pub type LPARAM = isize;

    pub const INVALID_HANDLE_VALUE: HANDLE = -1isize as HANDLE;
    pub const TH32CS_SNAPPROCESS: DWORD = 0x00000002;
    pub const PROCESS_QUERY_LIMITED_INFORMATION: DWORD = 0x1000;
    pub const DRIVE_FIXED: UINT = 3;
    pub const UOI_NAME: i32 = 2;
    pub const GMEM_MOVEABLE: UINT = 0x0002;
    pub const CF_UNICODETEXT: UINT = 13;
    pub const HWND_BROADCAST: HWND = 0xffffusize as HWND;
    pub const WM_FONTCHANGE: UINT = 0x001D;

    #[repr(C)]
    pub struct PROCESSENTRY32W {
        pub dw_size: DWORD,
        pub cnt_usage: DWORD,
        pub th32_process_id: DWORD,
        pub th32_default_heap_id: usize,
        pub th32_module_id: DWORD,
        pub cnt_threads: DWORD,
        pub th32_parent_process_id: DWORD,
        pub pc_pri_class_base: i32,
        pub dw_flags: DWORD,
        pub sz_exe_file: [u16; 260],
    }

    #[link(name = "kernel32")]
    extern "system" {
        pub fn CreateToolhelp32Snapshot(dwFlags: DWORD, th32ProcessID: DWORD) -> HANDLE;
        pub fn Process32FirstW(hSnapshot: HANDLE, lppe: *mut PROCESSENTRY32W) -> BOOL;
        pub fn Process32NextW(hSnapshot: HANDLE, lppe: *mut PROCESSENTRY32W) -> BOOL;
        pub fn OpenProcess(dwDesiredAccess: DWORD, bInheritHandle: BOOL, dwProcessId: DWORD) -> HANDLE;
        pub fn QueryFullProcessImageNameW(
            hProcess: HANDLE,
            dwFlags: DWORD,
            lpExeName: *mut u16,
            lpdwSize: *mut DWORD,
        ) -> BOOL;
        pub fn CloseHandle(hObject: HANDLE) -> BOOL;
        pub fn GetCurrentThreadId() -> DWORD;
        pub fn GetLogicalDrives() -> DWORD;
        pub fn GetDriveTypeW(lpRootPathName: *const u16) -> UINT;
        pub fn GlobalAlloc(uFlags: UINT, dwBytes: usize) -> HGLOBAL;
        pub fn GlobalLock(hMem: HGLOBAL) -> *mut c_void;
        pub fn GlobalUnlock(hMem: HGLOBAL) -> BOOL;
        pub fn GlobalFree(hMem: HGLOBAL) -> HGLOBAL;
    }

    #[link(name = "user32")]
    extern "system" {
        pub fn GetThreadDesktop(dwThreadId: DWORD) -> HANDLE;
        pub fn GetUserObjectInformationW(
            hObj: HANDLE,
            nIndex: i32,
            pvInfo: *mut c_void,
            nLength: DWORD,
            lpnLengthNeeded: *mut DWORD,
        ) -> BOOL;
        pub fn OpenClipboard(hWndNewOwner: HWND) -> BOOL;
        pub fn EmptyClipboard() -> BOOL;
        pub fn SetClipboardData(uFormat: UINT, hMem: HANDLE) -> HANDLE;
        pub fn CloseClipboard() -> BOOL;
        pub fn SendNotifyMessageW(hWnd: HWND, Msg: UINT, wParam: WPARAM, lParam: LPARAM) -> BOOL;
    }

    #[link(name = "gdi32")]
    extern "system" {
        pub fn AddFontResourceW(name: *const u16) -> i32;
    }

    #[link(name = "dwmapi")]
    extern "system" {
        pub fn DwmSetWindowAttribute(
            hwnd: HWND,
            dwAttribute: DWORD,
            pvAttribute: *const c_void,
            cbAttribute: DWORD,
        ) -> i32;
    }
}

fn to_wide_null(s: &str) -> Vec<u16> {
    OsStr::new(s).encode_wide().chain(std::iter::once(0)).collect()
}

fn wide_slice_to_string(buf: &[u16]) -> String {
    let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    String::from_utf16_lossy(&buf[..len])
}

/// 零子进程毫秒级检测正在运行的 JianyingPro.exe 进程完整路径
pub fn get_running_jianying_processes() -> Vec<String> {
    #[cfg(windows)]
    unsafe {
        let snap = ffi::CreateToolhelp32Snapshot(ffi::TH32CS_SNAPPROCESS, 0);
        if snap == ffi::INVALID_HANDLE_VALUE || snap.is_null() {
            return Vec::new();
        }

        let mut pe = ffi::PROCESSENTRY32W {
            dw_size: std::mem::size_of::<ffi::PROCESSENTRY32W>() as u32,
            cnt_usage: 0,
            th32_process_id: 0,
            th32_default_heap_id: 0,
            th32_module_id: 0,
            cnt_threads: 0,
            th32_parent_process_id: 0,
            pc_pri_class_base: 0,
            dw_flags: 0,
            sz_exe_file: [0; 260],
        };

        let mut seen = HashSet::new();
        let mut results = Vec::new();

        if ffi::Process32FirstW(snap, &mut pe) != 0 {
            loop {
                let exe_name = wide_slice_to_string(&pe.sz_exe_file);
                if exe_name.eq_ignore_ascii_case("JianyingPro.exe") {
                    let h_proc = ffi::OpenProcess(
                        ffi::PROCESS_QUERY_LIMITED_INFORMATION,
                        0,
                        pe.th32_process_id,
                    );
                    if !h_proc.is_null() {
                        let mut path_buf = vec![0u16; 1024];
                        let mut size = path_buf.len() as u32;
                        if ffi::QueryFullProcessImageNameW(
                            h_proc,
                            0,
                            path_buf.as_mut_ptr(),
                            &mut size,
                        ) != 0
                            && size > 0
                        {
                            let full = String::from_utf16_lossy(&path_buf[..size as usize]);
                            let key = full.to_ascii_lowercase();
                            if seen.insert(key) {
                                results.push(full);
                            }
                        }
                        ffi::CloseHandle(h_proc);
                    }
                }
                if ffi::Process32NextW(snap, &mut pe) == 0 {
                    break;
                }
            }
        }
        ffi::CloseHandle(snap);
        results
    }
    #[cfg(not(windows))]
    {
        Vec::new()
    }
}

/// 检测当前线程是否运行在用户可见的真实 Windows 桌面 (WinSta0\Default)
pub fn is_interactive_default_desktop() -> bool {
    #[cfg(windows)]
    unsafe {
        let tid = ffi::GetCurrentThreadId();
        let h_desk = ffi::GetThreadDesktop(tid);
        if h_desk.is_null() {
            return true;
        }
        let mut needed: u32 = 0;
        ffi::GetUserObjectInformationW(h_desk, ffi::UOI_NAME, std::ptr::null_mut(), 0, &mut needed);
        if needed == 0 {
            return true;
        }
        let mut buf = vec![0u16; (needed as usize + 1) / 2 + 1];
        if ffi::GetUserObjectInformationW(
            h_desk,
            ffi::UOI_NAME,
            buf.as_mut_ptr() as *mut _,
            (buf.len() * 2) as u32,
            &mut needed,
        ) == 0
        {
            return true;
        }
        let name = wide_slice_to_string(&buf);
        name.eq_ignore_ascii_case("Default")
    }
    #[cfg(not(windows))]
    {
        true
    }
}

/// 枚举本机所有固定本地磁盘盘符（如 C:\, D:\）
pub fn get_fixed_drives() -> Vec<String> {
    #[cfg(windows)]
    unsafe {
        let mask = ffi::GetLogicalDrives();
        let mut drives = Vec::new();
        for i in 0..26u32 {
            if (mask & (1 << i)) != 0 {
                let letter = (b'A' + i as u8) as char;
                let root = format!("{}:\\", letter);
                let wide = to_wide_null(&root);
                if ffi::GetDriveTypeW(wide.as_ptr()) == ffi::DRIVE_FIXED {
                    drives.push(root);
                }
            }
        }
        if drives.is_empty() {
            drives.push("C:\\".to_string());
        }
        drives
    }
    #[cfg(not(windows))]
    {
        vec!["/".to_string()]
    }
}

/// 直接调用 Win32 Unicode 剪贴板 API 写入文本（0 弹窗、UTF-16 无损）
pub fn write_clipboard_text(text: &str) -> Result<(), String> {
    #[cfg(windows)]
    unsafe {
        let wide = to_wide_null(text);
        let byte_len = wide.len() * std::mem::size_of::<u16>();

        if ffi::OpenClipboard(std::ptr::null_mut()) == 0 {
            return Err("无法打开系统剪贴板".to_string());
        }
        ffi::EmptyClipboard();

        let h_mem = ffi::GlobalAlloc(ffi::GMEM_MOVEABLE, byte_len);
        if h_mem.is_null() {
            ffi::CloseClipboard();
            return Err("分配剪贴板内存失败".to_string());
        }

        let ptr = ffi::GlobalLock(h_mem);
        if ptr.is_null() {
            ffi::GlobalFree(h_mem);
            ffi::CloseClipboard();
            return Err("锁定剪贴板内存失败".to_string());
        }

        std::ptr::copy_nonoverlapping(wide.as_ptr(), ptr as *mut u16, wide.len());
        ffi::GlobalUnlock(h_mem);

        let set_ok = ffi::SetClipboardData(ffi::CF_UNICODETEXT, h_mem);
        ffi::CloseClipboard();
        if set_ok.is_null() {
            ffi::GlobalFree(h_mem);
            return Err("写入剪贴板数据失败".to_string());
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = text;
        Err("不支持当前系统".to_string())
    }
}

/// 在系统默认浏览器中打开外部 http/https 链接
pub fn open_external_url(url: &str) -> Result<(), String> {
    let trimmed = url.trim();
    if !trimmed.starts_with("https://") && !trimmed.starts_with("http://") {
        return Err("仅支持打开 http/https 链接".to_string());
    }
    const CREATE_NO_WINDOW: u32 = 0x08000000;
    Command::new("cmd.exe")
        .args(["/C", "start", "", trimmed])
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| format!("无法打开默认浏览器: {}", e))?;
    Ok(())
}

/// 在 Windows 资源管理器中打开目录或选中指定文件
pub fn reveal_in_explorer(target_path: &Path) -> Result<(), String> {
    let abs = std::fs::canonicalize(target_path)
        .unwrap_or_else(|_| target_path.to_path_buf());
    let clean = strip_unc_prefix(&abs.to_string_lossy());
    if !Path::new(&clean).exists() {
        return Err(format!("路径不存在: {}", clean));
    }

    if Path::new(&clean).is_dir() {
        Command::new("explorer.exe")
            .arg(&clean)
            .spawn()
            .map_err(|e| format!("无法打开资源管理器: {}", e))?;
    } else {
        Command::new("explorer.exe")
            .raw_arg(format!("/select,\"{}\"", clean))
            .spawn()
            .map_err(|e| format!("无法定位文件: {}", e))?;
    }
    Ok(())
}

/// 安装用户级字体（无需管理员权限），并立即通知系统字体表更新
pub fn install_user_font(font_path: &Path) -> Result<String, String> {
    if !font_path.exists() {
        return Err(format!("字体文件不存在: {}", font_path.display()));
    }
    let local_app_data = std::env::var("LOCALAPPDATA")
        .map_err(|_| "无法读取 LOCALAPPDATA 目录".to_string())?;
    let fonts_dir = Path::new(&local_app_data)
        .join("Microsoft")
        .join("Windows")
        .join("Fonts");
    std::fs::create_dir_all(&fonts_dir)
        .map_err(|e| format!("创建用户字体目录失败: {}", e))?;

    let file_name = font_path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| "无效的字体文件名".to_string())?;
    let dst = fonts_dir.join(file_name);
    std::fs::copy(font_path, &dst).map_err(|e| format!("复制字体文件失败: {}", e))?;

    let stem = font_path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(file_name);
    let ext = font_path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let suffix = if ext == "otf" {
        " (OpenType)"
    } else {
        " (TrueType)"
    };
    let reg_name = format!("{}{}", stem, suffix);
    let dst_str = dst.to_string_lossy().to_string();

    #[cfg(windows)]
    {
        use winreg::enums::HKEY_CURRENT_USER;
        use winreg::RegKey;
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let (key, _) = hkcu
            .create_subkey("Software\\Microsoft\\Windows NT\\CurrentVersion\\Fonts")
            .map_err(|e| format!("打开用户字体注册表失败: {}", e))?;
        key.set_value(&reg_name, &dst_str)
            .map_err(|e| format!("写入用户字体注册表失败: {}", e))?;

        unsafe {
            let wide = to_wide_null(&dst_str);
            ffi::AddFontResourceW(wide.as_ptr());
            ffi::SendNotifyMessageW(ffi::HWND_BROADCAST, ffi::WM_FONTCHANGE, 0, 0);
        }
    }

    Ok(dst_str)
}

pub fn strip_unc_prefix(path_str: &str) -> String {
    if let Some(rest) = path_str.strip_prefix("\\\\?\\UNC\\") {
        format!("\\\\{}", rest)
    } else if let Some(rest) = path_str.strip_prefix("\\\\?\\") {
        rest.to_string()
    } else {
        path_str.to_string()
    }
}

/// 强制将 Windows 10/11 原生标题栏切换为暗色模式并匹配 #111216 碳黑背景
pub fn apply_dark_titlebar(hwnd: *mut std::ffi::c_void) {
    #[cfg(windows)]
    unsafe {
        if hwnd.is_null() {
            return;
        }
        let dark: ffi::BOOL = 1;
        // Win11 & Win10 2004+ (attr 20), plus Win10 1903/1909 fallback (attr 19)
        let _ = ffi::DwmSetWindowAttribute(
            hwnd,
            20,
            &dark as *const _ as *const std::ffi::c_void,
            std::mem::size_of::<ffi::BOOL>() as u32,
        );
        let _ = ffi::DwmSetWindowAttribute(
            hwnd,
            19,
            &dark as *const _ as *const std::ffi::c_void,
            std::mem::size_of::<ffi::BOOL>() as u32,
        );
        // Win11 DWMWA_CAPTION_COLOR (35): COLORREF 0x00BBGGRR -> #111216
        let caption_color: u32 = 0x00161211;
        let _ = ffi::DwmSetWindowAttribute(
            hwnd,
            35,
            &caption_color as *const _ as *const std::ffi::c_void,
            std::mem::size_of::<u32>() as u32,
        );
        // Win11 DWMWA_TEXT_COLOR (36): COLORREF 0x00BBGGRR -> #EDF0F4
        let text_color: u32 = 0x00F4F0ED;
        let _ = ffi::DwmSetWindowAttribute(
            hwnd,
            36,
            &text_color as *const _ as *const std::ffi::c_void,
            std::mem::size_of::<u32>() as u32,
        );
        // Win11 DWMWA_BORDER_COLOR (34): subtle dark border #23252C
        let border_color: u32 = 0x002C2523;
        let _ = ffi::DwmSetWindowAttribute(
            hwnd,
            34,
            &border_color as *const _ as *const std::ffi::c_void,
            std::mem::size_of::<u32>() as u32,
        );
    }
    #[cfg(not(windows))]
    {
        let _ = hwnd;
    }
}
