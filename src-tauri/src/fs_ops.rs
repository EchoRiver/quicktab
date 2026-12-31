use crate::models::{
    ConflictItem, ConflictPolicy, DriveInfo, DuplicateGroup, EntryDetails, FileEntry, FolderSize,
    KnownFolders, OperationResult, SearchResultItem, TextPreview,
};
use crate::transfer::{JobState, STATE_CANCELLED, STATE_PAUSED, STATE_RUN};
use std::collections::HashMap;
use std::fs;
use std::io::{Read, Write};
use std::os::windows::fs::MetadataExt;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Mutex};
use std::time::UNIX_EPOCH;
use tauri::{AppHandle, Emitter, State};

#[derive(Default)]
pub struct TransferState {
    cancels: Mutex<HashMap<String, Arc<JobState>>>,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferProgress {
    pub job_id: String,
    pub current_file: String,
    /// Bytes transferred for the current file.
    pub transferred_bytes: u64,
    /// Size of the current file.
    pub total_bytes: u64,
    pub done_count: usize,
    pub total_count: usize,
    pub is_move: bool,
    pub finished: bool,
    pub cancelled: bool,
    pub paused: bool,
    /// Bytes finished across the whole job (previous files + current file).
    pub overall_bytes: u64,
    /// Total bytes of all sources, measured before the job starts.
    pub overall_total: u64,
}

const FILE_ATTRIBUTE_HIDDEN: u32 = 0x2;
const FILE_ATTRIBUTE_SYSTEM: u32 = 0x4;
const CREATE_NEW_CONSOLE: u32 = 0x00000010;
const CREATE_NO_WINDOW: u32 = 0x08000000;

fn app_data_dir() -> Result<PathBuf, String> {
    let base = dirs::config_dir().ok_or_else(|| "无法定位 APPDATA 目录".to_string())?;
    let dir = base.join("TabFiler");
    fs::create_dir_all(&dir).map_err(|e| format!("创建数据目录失败: {e}"))?;
    Ok(dir)
}

pub(crate) fn validate_entry_name(name: &str) -> Result<(), String> {
    let trimmed = name.trim();
    let stem = name.split('.').next().unwrap_or("").trim_end().to_ascii_uppercase();
    let reserved = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$")
        || ["COM", "LPT"].iter().any(|prefix| stem.strip_prefix(prefix).is_some_and(|n| {
            n.chars().count() == 1 && "123456789¹²³".contains(n)
        }));
    if reserved || name.ends_with(['.', ' ']) || name.encode_utf16().count() > 255 || name.chars().any(|c| c.is_control()) {
        return Err(format!("Windows 不支持该名称：{name}"));
    }
    if trimmed.is_empty() {
        return Err("名称不能为空".to_string());
    }
    let invalid = ['<', '>', ':', '"', '/', '\\', '|', '?', '*'];
    if trimmed.chars().any(|c| invalid.contains(&c)) {
        return Err("名称包含 Windows 非法字符".to_string());
    }
    if trimmed == "." || trimmed == ".." {
        return Err("名称无效".to_string());
    }
    Ok(())
}

#[tauri::command]
pub async fn list_dir(path: String, show_hidden: bool) -> Result<Vec<FileEntry>, String> {
    tauri::async_runtime::spawn_blocking(move || read_entries(path, show_hidden))
        .await.map_err(|e| e.to_string())?
}

fn read_entries(path: String, show_hidden: bool) -> Result<Vec<FileEntry>, String> {
    let dir_path = PathBuf::from(&path);
    if !dir_path.exists() {
        return Err(format!("路径不存在: {path}"));
    }
    if !dir_path.is_dir() {
        return Err(format!("不是有效目录: {path}"));
    }

    let read_dir = fs::read_dir(&dir_path).map_err(|e| format!("读取目录失败: {e}"))?;
    let mut entries = Vec::new();

    for item in read_dir.flatten() {
        let entry_path = item.path();
        let name = item.file_name().to_string_lossy().to_string();
        let meta = match item.metadata() {
            Ok(m) => m,
            Err(_) => continue,
        };
        let attrs = meta.file_attributes();
        let is_hidden = (attrs & FILE_ATTRIBUTE_HIDDEN) != 0;
        let is_system = (attrs & FILE_ATTRIBUTE_SYSTEM) != 0;
        if !show_hidden && (is_hidden || is_system) {
            continue;
        }
        let is_dir = meta.is_dir();
        let size = if is_dir { 0 } else { meta.len() };
        let modified_ms = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        let extension = if is_dir {
            String::new()
        } else {
            entry_path
                .extension()
                .and_then(|s| s.to_str())
                .map(|s| s.to_ascii_lowercase())
                .unwrap_or_default()
        };

        entries.push(FileEntry {
            name,
            path: entry_path.to_string_lossy().to_string(),
            is_dir,
            is_hidden,
            is_system,
            size,
            modified_ms,
            extension,
        });
    }

    Ok(entries)
}

#[tauri::command]
pub async fn list_drives() -> Vec<DriveInfo> {
    tauri::async_runtime::spawn_blocking(list_drives_blocking)
        .await
        .unwrap_or_default()
}

fn list_drives_blocking() -> Vec<DriveInfo> {
    use windows::core::PCWSTR;
    use windows::Win32::Storage::FileSystem::{
        GetDiskFreeSpaceExW, GetLogicalDrives, GetVolumeInformationW,
    };

    let mut result = Vec::new();
    let mask = unsafe { GetLogicalDrives() };
    for i in 0..26u32 {
        if (mask & (1 << i)) == 0 {
            continue;
        }
        let ch = (b'A' + i as u8) as char;
        let path_str = format!("{ch}:\\");
        let wide: Vec<u16> = path_str.encode_utf16().chain(std::iter::once(0)).collect();

        let mut free_bytes = 0u64;
        let mut total_bytes = 0u64;
        unsafe {
            let _ = GetDiskFreeSpaceExW(
                PCWSTR(wide.as_ptr()),
                Some(&mut free_bytes),
                Some(&mut total_bytes),
                None,
            );
        }

        let mut vol_buf = [0u16; 260];
        let ok = unsafe {
            GetVolumeInformationW(
                PCWSTR(wide.as_ptr()),
                Some(&mut vol_buf),
                None,
                None,
                None,
                None,
            )
        };
        let label = if ok.is_ok() {
            let end = vol_buf.iter().position(|&c| c == 0).unwrap_or(0);
            let s = String::from_utf16_lossy(&vol_buf[..end]).trim().to_string();
            if s.is_empty() {
                "本地磁盘".to_string()
            } else {
                s
            }
        } else {
            "本地磁盘".to_string()
        };

        result.push(DriveInfo {
            letter: format!("{ch}:"),
            path: path_str,
            label,
            total_bytes,
            free_bytes,
        });
    }
    result
}

#[tauri::command]
pub fn get_known_folders() -> KnownFolders {
    KnownFolders {
        music: dirs::audio_dir().map(|p| p.display().to_string()),
        videos: dirs::video_dir().map(|p| p.display().to_string()),
        objects: dirs::home_dir().map(|p| p.join("3D Objects"))
            .filter(|p| p.is_dir()).map(|p| p.display().to_string()),
        desktop: dirs::desktop_dir().map(|p| p.to_string_lossy().to_string()),
        downloads: dirs::download_dir().map(|p| p.to_string_lossy().to_string()),
        documents: dirs::document_dir().map(|p| p.to_string_lossy().to_string()),
        pictures: dirs::picture_dir().map(|p| p.to_string_lossy().to_string()),
        home: dirs::home_dir().map(|p| p.to_string_lossy().to_string()),
    }
}

#[tauri::command]
pub fn get_disk_free(path: String) -> Option<u64> {
    use windows::core::PCWSTR;
    use windows::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;

    let root = if path.len() >= 2 && path.as_bytes()[1] == b':' {
        format!("{}:\\", &path[..1])
    } else {
        path
    };
    let wide: Vec<u16> = root.encode_utf16().chain(std::iter::once(0)).collect();
    let mut free = 0u64;
    let ok = unsafe { GetDiskFreeSpaceExW(PCWSTR(wide.as_ptr()), Some(&mut free), None, None) };
    if ok.is_ok() {
        Some(free)
    } else {
        None
    }
}

#[tauri::command]
pub fn open_path(path: String) -> Result<(), String> {
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::Shell::ShellExecuteW;
    use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

    let verb: Vec<u16> = "open".encode_utf16().chain(std::iter::once(0)).collect();
    let target: Vec<u16> = path.encode_utf16().chain(std::iter::once(0)).collect();
    let hinst = unsafe {
        ShellExecuteW(
            HWND::default(),
            PCWSTR(verb.as_ptr()),
            PCWSTR(target.as_ptr()),
            PCWSTR::null(),
            PCWSTR::null(),
            SW_SHOWNORMAL,
        )
    };
    if (hinst.0 as isize) <= 32 {
        return Err(format!("打开失败 (ShellExecuteW code {})", hinst.0 as isize));
    }
    Ok(())
}

#[tauri::command]
pub fn reveal_in_explorer(path: String) -> Result<(), String> {
    let p = Path::new(&path);
    if p.is_dir() {
        Command::new("explorer.exe")
            .arg(&path)
            .spawn()
            .map_err(|e| format!("打开资源管理器失败: {e}"))?;
    } else {
        Command::new("explorer.exe")
            .arg(format!("/select,{path}"))
            .spawn()
            .map_err(|e| format!("定位文件失败: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
pub fn open_terminal(dir_path: String, shell: Option<String>) -> Result<(), String> {
    let target = Path::new(&dir_path);
    let working_dir = if target.is_dir() {
        dir_path.clone()
    } else {
        target
            .parent()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_else(|| "C:\\".to_string())
    };

    match shell.as_deref().unwrap_or("cmd") {
        "wt" => {
            if Command::new("wt.exe")
                .args(["-d", &working_dir])
                .spawn()
                .is_ok()
            {
                return Ok(());
            }
            // fallback to cmd
            Command::new("cmd.exe")
                .current_dir(&working_dir)
                .creation_flags(CREATE_NEW_CONSOLE)
                .spawn()
                .map_err(|e| format!("启动 CMD 失败: {e}"))?;
        }
        "powershell" => {
            Command::new("powershell.exe")
                .current_dir(&working_dir)
                .creation_flags(CREATE_NEW_CONSOLE)
                .spawn()
                .map_err(|e| format!("启动 PowerShell 失败: {e}"))?;
        }
        _ => {
            // Default: pure CMD in the exact current directory (supports spaces, CJK, cross-drive)
            Command::new("cmd.exe")
                .current_dir(&working_dir)
                .creation_flags(CREATE_NEW_CONSOLE)
                .spawn()
                .map_err(|e| format!("启动 CMD 失败: {e}"))?;
        }
    }
    Ok(())
}

#[tauri::command]
pub fn open_in_vscode(path: String) -> Result<(), String> {
    // Try code.cmd / code directly without cmd /c shell interpolation
    if Command::new("code.cmd")
        .arg(&path)
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .is_ok()
    {
        return Ok(());
    }
    Command::new("code")
        .arg(&path)
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| format!("未检测到 VS Code 或启动失败: {e}"))?;
    Ok(())
}

#[tauri::command]
pub fn create_dir(parent: String, name: String) -> Result<String, String> {
    validate_entry_name(&name)?;
    let target = Path::new(&parent).join(name.trim());
    if target.exists() {
        return Err("同名文件夹或文件已存在".to_string());
    }
    fs::create_dir(&target).map_err(|e| format!("新建文件夹失败: {e}"))?;
    Ok(target.to_string_lossy().to_string())
}

#[tauri::command]
pub fn create_file(parent: String, name: String) -> Result<String, String> {
    validate_entry_name(&name)?;
    let target = Path::new(&parent).join(name.trim());
    if target.exists() {
        return Err("同名文件或文件夹已存在".to_string());
    }
    fs::File::create_new(&target).map_err(|e| format!("新建文件失败: {e}"))?;
    Ok(target.to_string_lossy().to_string())
}

#[tauri::command]
pub fn rename_entry(path: String, new_name: String) -> Result<String, String> {
    validate_entry_name(&new_name)?;
    let src = Path::new(&path);
    let parent = src.parent().ok_or_else(|| "无法重命名根目录".to_string())?;
    let dst = parent.join(new_name.trim());
    if src == dst {
        return Ok(path);
    }
    // Allow case-only rename on Windows
    if dst.exists()
        && src
            .file_name()
            .map(|n| n.to_string_lossy().to_lowercase())
            != Some(new_name.trim().to_lowercase())
    {
        return Err("目标名称已存在".to_string());
    }
    crate::transfer::rename(src, &dst, false).map_err(|e| format!("重命名失败: {e}"))?;
    Ok(dst.to_string_lossy().to_string())
}

#[tauri::command]
pub fn delete_entries(paths: Vec<String>, permanent: bool) -> Result<OperationResult, String> {
    let mut res = OperationResult::default();
    if permanent {
        for p in paths {
            let path = Path::new(&p);
            let op = if path.is_dir() {
                fs::remove_dir_all(path)
            } else {
                fs::remove_file(path)
            };
            match op {
                Ok(_) => res.succeeded.push(p),
                Err(e) => res.errors.push(format!("{p}: {e}")),
            }
        }
    } else {
        for p in paths {
            match trash::delete(&p) {
                Ok(_) => res.succeeded.push(p),
                Err(e) => res.errors.push(format!("{p}: {e}")),
            }
        }
    }
    Ok(res)
}

#[tauri::command]
pub fn copy_or_move_entries(
    sources: Vec<String>,
    dest_dir: String,
    is_move: bool,
    conflict: ConflictPolicy,
) -> Result<OperationResult, String> {
    crate::transfer::run(sources, dest_dir, is_move, conflict, &JobState::new(STATE_RUN), |_| {})
}

#[tauri::command]
pub fn cancel_transfer(state: State<'_, TransferState>, job_id: String) {
    if let Ok(map) = state.cancels.lock() {
        if let Some(flag) = map.get(&job_id) {
            flag.store(STATE_CANCELLED, std::sync::atomic::Ordering::Relaxed);
        }
    }
}

#[tauri::command]
pub fn pause_transfer(state: State<'_, TransferState>, job_id: String, paused: bool) {
    if let Ok(map) = state.cancels.lock() {
        if let Some(flag) = map.get(&job_id) {
            let current = flag.load(std::sync::atomic::Ordering::Relaxed);
            if current != STATE_CANCELLED {
                flag.store(
                    if paused { STATE_PAUSED } else { STATE_RUN },
                    std::sync::atomic::Ordering::Relaxed,
                );
            }
        }
    }
}

#[tauri::command]
pub async fn copy_or_move_with_progress(
    app: AppHandle,
    state: State<'_, TransferState>,
    job_id: String,
    sources: Vec<String>,
    dest_dir: String,
    is_move: bool,
    conflict: ConflictPolicy,
) -> Result<OperationResult, String> {
    let job_state = Arc::new(JobState::new(STATE_RUN));
    if let Ok(mut map) = state.cancels.lock() {
        map.insert(job_id.clone(), job_state.clone());
    }

    let id = job_id.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        crate::transfer::run(sources, dest_dir, is_move, conflict, &job_state, |mut progress| {
            progress.job_id = id.clone();
            let _ = app.emit("transfer-progress", progress);
        })
    }).await;

    if let Ok(mut map) = state.cancels.lock() {
        map.remove(&job_id);
    }
    result.map_err(|e| format!("后台任务异常: {e}"))?
}

/// Lists sources whose name already exists in `dest_dir`; used to drive the conflict dialog.
#[tauri::command]
pub fn check_conflicts(sources: Vec<String>, dest_dir: String) -> Vec<ConflictItem> {
    let dir = Path::new(&dest_dir);
    let mut conflicts = Vec::new();
    for source in sources {
        let src = Path::new(&source);
        let Some(name) = src.file_name() else { continue };
        let dest = dir.join(name);
        if let Ok(dest_meta) = fs::symlink_metadata(&dest) {
            let source_is_dir = fs::symlink_metadata(src).map(|m| m.is_dir()).unwrap_or(false);
            conflicts.push(ConflictItem {
                name: name.to_string_lossy().to_string(),
                source,
                dest_path: dest.to_string_lossy().to_string(),
                source_is_dir,
                dest_is_dir: dest_meta.is_dir(),
            });
        }
    }
    conflicts
}

/// Opens the Windows "Open with" chooser for an arbitrary file.
#[tauri::command]
pub fn open_with_path(path: String) -> Result<(), String> {
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::Shell::ShellExecuteW;
    use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

    let verb: Vec<u16> = "openas".encode_utf16().chain(std::iter::once(0)).collect();
    let target: Vec<u16> = path.encode_utf16().chain(std::iter::once(0)).collect();
    let result = unsafe {
        ShellExecuteW(
            HWND::default(),
            PCWSTR(verb.as_ptr()),
            PCWSTR(target.as_ptr()),
            PCWSTR::null(),
            PCWSTR::null(),
            SW_SHOWNORMAL,
        )
    };
    if (result.0 as isize) <= 32 {
        return Err(format!("无法打开“打开方式”对话框 (code {})", result.0 as isize));
    }
    Ok(())
}

fn system_time_ms(t: std::io::Result<std::time::SystemTime>) -> u64 {
    t.ok()
        .and_then(|v| v.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Metadata for the properties dialog, plus immediate folder contents summary.
#[tauri::command]
pub fn get_entry_details(path: String) -> Result<EntryDetails, String> {
    let p = Path::new(&path);
    let meta = fs::symlink_metadata(p).map_err(|e| format!("无法读取属性: {e}"))?;
    let attrs = meta.file_attributes();
    let is_dir = meta.is_dir();
    let mut folder_bytes = 0u64;
    let mut folder_files = 0u64;
    let mut folder_dirs = 0u64;
    if is_dir {
        if let Ok(rd) = fs::read_dir(p) {
            for child in rd.flatten() {
                if let Ok(m) = fs::symlink_metadata(child.path()) {
                    if m.is_dir() {
                        folder_dirs += 1;
                    } else {
                        folder_files += 1;
                        folder_bytes = folder_bytes.saturating_add(m.len());
                    }
                }
            }
        }
    }
    Ok(EntryDetails {
        name: p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| path.clone()),
        path: path.clone(),
        is_dir,
        size: if is_dir { 0 } else { meta.len() },
        created_ms: system_time_ms(meta.created()),
        modified_ms: system_time_ms(meta.modified()),
        accessed_ms: system_time_ms(meta.accessed()),
        readonly: attrs & 0x1 != 0,
        hidden: attrs & 0x2 != 0,
        system: attrs & 0x4 != 0,
        archive: attrs & 0x20 != 0,
        is_reparse: attrs & 0x400 != 0,
        parent: p.parent().map(|x| x.to_string_lossy().to_string()).unwrap_or_default(),
        folder_bytes,
        folder_files,
        folder_dirs,
    })
}

/// Toggles read-only / hidden / system attributes while preserving all other bits.
#[tauri::command]
pub fn set_entry_attributes(path: String, readonly: bool, hidden: bool, system: bool) -> Result<(), String> {
    use windows::core::HSTRING;
    use windows::Win32::Storage::FileSystem::{
        GetFileAttributesW, SetFileAttributesW, FILE_ATTRIBUTE_HIDDEN, FILE_ATTRIBUTE_READONLY,
        FILE_ATTRIBUTE_SYSTEM, FILE_FLAGS_AND_ATTRIBUTES,
    };
    let wide = HSTRING::from(path.as_str());
    unsafe {
        let current = GetFileAttributesW(&wide);
        if current == u32::MAX {
            return Err("无法读取文件属性".to_string());
        }
        let mut next = current & !(FILE_ATTRIBUTE_READONLY.0 | FILE_ATTRIBUTE_HIDDEN.0 | FILE_ATTRIBUTE_SYSTEM.0);
        if readonly {
            next |= FILE_ATTRIBUTE_READONLY.0;
        }
        if hidden {
            next |= FILE_ATTRIBUTE_HIDDEN.0;
        }
        if system {
            next |= FILE_ATTRIBUTE_SYSTEM.0;
        }
        SetFileAttributesW(&wide, FILE_FLAGS_AND_ATTRIBUTES(next))
            .map_err(|e| format!("设置属性失败: {e}"))?;
    }
    Ok(())
}

fn decode_text(buf: &[u8], truncated: bool) -> (String, &'static str) {
    if buf.starts_with(&[0xEF, 0xBB, 0xBF]) {
        return (String::from_utf8_lossy(&buf[3..]).into_owned(), "UTF-8 BOM");
    }
    if buf.starts_with(&[0xFF, 0xFE]) {
        let units: Vec<u16> = buf[2..]
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();
        return (String::from_utf16_lossy(&units), "UTF-16 LE");
    }
    if buf.starts_with(&[0xFE, 0xFF]) {
        let units: Vec<u16> = buf[2..]
            .chunks_exact(2)
            .map(|c| u16::from_be_bytes([c[0], c[1]]))
            .collect();
        return (String::from_utf16_lossy(&units), "UTF-16 BE");
    }
    if let Ok(text) = std::str::from_utf8(buf) {
        return (text.to_string(), "UTF-8");
    }
    // A truncated read may cut a multi-byte UTF-8 sequence at the tail; retry without it.
    if truncated {
        for cut in 1..=3usize {
            if buf.len() > cut {
                if let Ok(text) = std::str::from_utf8(&buf[..buf.len() - cut]) {
                    return (text.to_string(), "UTF-8");
                }
            }
        }
    }
    // Fall back to the Windows ANSI code page (GBK/CP936 on Chinese systems).
    use windows::Win32::Globalization::{MultiByteToWideChar, CP_ACP, MULTI_BYTE_TO_WIDE_CHAR_FLAGS};
    unsafe {
        let needed = MultiByteToWideChar(CP_ACP, MULTI_BYTE_TO_WIDE_CHAR_FLAGS(0), buf, None);
        if needed > 0 {
            let mut wide = vec![0u16; needed as usize];
            let written = MultiByteToWideChar(CP_ACP, MULTI_BYTE_TO_WIDE_CHAR_FLAGS(0), buf, Some(&mut wide));
            if written > 0 {
                wide.truncate(written as usize);
                return (String::from_utf16_lossy(&wide), "ANSI (GBK)");
            }
        }
    }
    (String::from_utf8_lossy(buf).into_owned(), "UTF-8")
}

#[tauri::command]
pub fn read_text_preview(path: String, max_bytes: Option<usize>) -> Result<TextPreview, String> {
    let limit = max_bytes.unwrap_or(512 * 1024);
    let mut file = fs::File::open(&path).map_err(|e| format!("读取文件失败: {e}"))?;
    let total_size = file.metadata().map(|m| m.len()).unwrap_or(0);
    let mut buf = vec![0u8; std::cmp::min(limit, total_size as usize)];
    let n = file.read(&mut buf).map_err(|e| format!("读取内容失败: {e}"))?;
    buf.truncate(n);
    let truncated = total_size as usize > limit;
    let (content, encoding) = decode_text(&buf, truncated);
    Ok(TextPreview {
        content,
        truncated,
        total_size,
        encoding: encoding.to_string(),
    })
}

fn config_path(name: &str) -> Result<PathBuf, String> {
    match name {
        "session.json" | "favorites.json" | "pinned_folders.json" | "workspaces.json"
        | "settings.json" | "task_history.json" => Ok(app_data_dir()?.join(name)),
        _ => Err("不支持的配置文件名".to_string()),
    }
}

fn valid_config(path: &Path, data: &str) -> bool {
    let Ok(value) = serde_json::from_str::<serde_json::Value>(data) else { return false };
    match path.file_stem().and_then(|s| s.to_str()) {
        Some("favorites" | "workspaces" | "task_history") => value.is_array(),
        _ => value.is_object(),
    }
}

fn read_config(path: &Path) -> Option<String> {
    [path.to_owned(), path.with_extension("json.bak")].into_iter().find_map(|file| {
        fs::read_to_string(file).ok().filter(|s| valid_config(path, s))
    })
}

fn atomic_write(path: &Path, data: &str) -> std::io::Result<()> {
    let mut tmp = tempfile::NamedTempFile::new_in(path.parent().unwrap())?;
    tmp.write_all(data.as_bytes())?;
    tmp.as_file().sync_all()?;
    tmp.persist(path)?;
    Ok(())
}

fn write_config(path: &Path, data: &str) -> Result<(), String> {
    if !valid_config(path, data) { return Err("配置格式无效".into()); }
    if let Ok(old) = fs::read_to_string(path) {
        if valid_config(path, &old) {
            atomic_write(&path.with_extension("json.bak"), &old)
                .map_err(|e| format!("备份配置失败: {e}"))?;
        }
    }
    atomic_write(path, data).map_err(|e| format!("保存配置失败: {e}"))
}

#[tauri::command]
pub fn load_app_json(name: String) -> Result<Option<String>, String> {
    Ok(read_config(&config_path(&name)?))
}

#[tauri::command]
pub fn save_app_json(name: String, content: String) -> Result<(), String> {
    write_config(&config_path(&name)?, &content)
}

#[tauri::command]
pub fn path_exists(path: String) -> bool {
    Path::new(&path).is_dir()
}

#[tauri::command]
pub async fn search_files(
    root: String,
    query: String,
    max_results: Option<usize>,
    mode: Option<String>,
) -> Result<Vec<SearchResultItem>, String> {
    let mode = mode.unwrap_or_else(|| "name".to_string());
    if query.trim().is_empty() {
        return Ok(Vec::new());
    }
    // Content search always scans the folder tree, never the Everything index.
    if mode == "content" {
        if root.trim().is_empty() || !Path::new(&root).is_dir() {
            return Err("内容搜索需要先打开一个文件夹".to_string());
        }
        let limit = max_results.unwrap_or(25);
        return tauri::async_runtime::spawn_blocking(move || walk_content(root, query, Some(limit)))
            .await
            .map_err(|e| e.to_string());
    }
    tauri::async_runtime::spawn_blocking(move || {
        if root.is_empty() {
            let everything_query = everything_query(&query, &mode);
            return crate::everything::query_everything_ipc("", &everything_query, max_results.unwrap_or(25))
                .ok_or_else(|| "全盘搜索需要运行 Everything，请检查后重试".to_string());
        }
        Ok(search_directory(root, query, max_results, mode))
    })
    .await
    .map_err(|e| e.to_string())?
}

fn everything_query(query: &str, mode: &str) -> String {
    match mode {
        "regex" => {
            if query.to_lowercase().starts_with("regex:") {
                query.to_string()
            } else {
                format!("regex:{}", query.trim())
            }
        }
        _ => query.to_string(),
    }
}

fn search_directory(
    root: String,
    query: String,
    max_results: Option<usize>,
    mode: String,
) -> Vec<SearchResultItem> {
    let limit = max_results.unwrap_or(100);
    let q = query.trim().to_lowercase();
    if q.is_empty() {
        return Vec::new();
    }

    // 1. Try native Everything IPC (WM_COPYDATA) for instant indexed search
    let eq = everything_query(&query, &mode);
    if let Some(items) = crate::everything::query_everything_ipc(&root, &eq, limit) {
        return items;
    }

    // 2. Try Everything CLI (`es.exe`) on PATH or common install locations
    if let Some(items) = crate::everything::query_everything_cli(&root, &eq, limit) {
        return items;
    }

    walk_directory(root, query, max_results, &mode)
}

fn walk_directory(
    root: String,
    query: String,
    max_results: Option<usize>,
    mode: &str,
) -> Vec<SearchResultItem> {
    let limit = max_results.unwrap_or(100);
    let q = query.trim().to_lowercase();
    let regex = if mode == "regex" {
        let raw = q.strip_prefix("regex:").unwrap_or(&q);
        regex::Regex::new(&format!("(?i){}", raw))
            .or_else(|_| regex::Regex::new(raw))
            .ok()
    } else {
        None
    };
    let mut results = Vec::new();
    let mut queue = std::collections::VecDeque::new();
    queue.push_back((PathBuf::from(root), 0usize));
    let max_depth = 6;
    let mut scanned = 0usize;
    let max_scanned = 30_000;

    while let Some((dir, depth)) = queue.pop_front() {
        if results.len() >= limit || scanned >= max_scanned {
            break;
        }
        let rd = match fs::read_dir(&dir) {
            Ok(r) => r,
            Err(_) => continue,
        };
        for entry in rd.flatten() {
            scanned += 1;
            if results.len() >= limit || scanned >= max_scanned {
                break;
            }
            let p = entry.path();
            let name = entry.file_name().to_string_lossy().to_string();
            let lower = name.to_lowercase();
            let is_dir = p.is_dir();
            let matched = match mode {
                "wildcard" => glob_match(&q, &name),
                "regex" => regex.as_ref().map(|re| re.is_match(&name)).unwrap_or(false),
                _ => lower.contains(&q),
            };
            if matched {
                let size = if is_dir {
                    0
                } else {
                    entry.metadata().map(|m| m.len()).unwrap_or(0)
                };
                results.push(SearchResultItem {
                    name,
                    path: p.to_string_lossy().to_string(),
                    is_dir,
                    size,
                    line: None,
                    snippet: None,
                });
            }
            if is_dir && depth < max_depth && !is_excluded_dir(&lower) {
                queue.push_back((p, depth + 1));
            }
        }
    }

    // Rank by match quality so exact/prefix name hits come before deep incidental matches.
    if mode == "name" {
        let q2 = query.trim().to_lowercase();
        results.sort_by_key(|item| {
            let n = item.name.to_lowercase();
            let rank = if n == q2 {
                0
            } else if n.starts_with(&q2) {
                1
            } else if n.contains(&q2) {
                2
            } else {
                3
            };
            (rank, item.path.len())
        });
    }
    results
}


fn dir_stats(path: &Path, bytes: &mut u64, files: &mut u64, dirs: &mut u64, depth: usize) {
    if depth > 64 {
        return;
    }
    let Ok(rd) = fs::read_dir(path) else { return };
    for child in rd.flatten() {
        let p = child.path();
        let Ok(meta) = fs::symlink_metadata(&p) else { continue };
        // Never follow junctions/symlinks or cloud placeholders: avoids loops and surprise downloads.
        if meta.file_attributes() & 0x400 != 0 {
            continue;
        }
        if meta.is_dir() {
            *dirs += 1;
            dir_stats(&p, bytes, files, dirs, depth + 1);
        } else {
            *files += 1;
            *bytes = bytes.saturating_add(meta.len());
        }
    }
}

/// Recursive folder size (skips reparse points). Used for on-demand size columns and properties.
#[tauri::command]
pub async fn get_folder_size(path: String) -> Result<FolderSize, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let p = PathBuf::from(&path);
        if !p.is_dir() {
            return Err("不是文件夹".to_string());
        }
        let mut stats = FolderSize::default();
        dir_stats(&p, &mut stats.bytes, &mut stats.files, &mut stats.dirs, 0);
        Ok(stats)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// True when the path exists as a file or a folder.
#[tauri::command]
pub fn path_exists_any(path: String) -> bool {
    fs::symlink_metadata(&path).is_ok()
}

/// Saves edited preview text back to an existing file (UTF-8).
#[tauri::command]
pub fn write_text_file(path: String, content: String) -> Result<u64, String> {
    if content.len() > 8 * 1024 * 1024 {
        return Err("编辑内容超过 8 MB，无法在预览中保存".to_string());
    }
    let p = Path::new(&path);
    let meta = fs::symlink_metadata(p).map_err(|e| format!("文件不存在: {e}"))?;
    if meta.is_dir() {
        return Err("不能向文件夹写入文本".to_string());
    }
    fs::write(p, content.as_bytes()).map_err(|e| format!("保存失败: {e}"))?;
    Ok(content.len() as u64)
}

/// Executes a user-requested power action after transfers finish (sleep / shutdown).
#[tauri::command]
pub fn power_action(kind: String) -> Result<(), String> {
    match kind.as_str() {
        "shutdown" => Command::new("shutdown.exe")
            .args(["/s", "/t", "0"])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("无法执行关机: {e}")),
        "sleep" => Command::new("rundll32.exe")
            .args(["powrprof.dll,SetSuspendState", "0,1,0"])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("无法进入睡眠: {e}")),
        _ => Ok(()),
    }
}

fn is_excluded_dir(name: &str) -> bool {
    matches!(
        name,
        "node_modules"
            | ".git"
            | "target"
            | "__pycache__"
            | "$recycle.bin"
            | "system volume information"
    )
}

/// Collects files below root (bounded) for duplicate detection.
fn collect_files(root: &Path, out: &mut Vec<(PathBuf, u64)>, scanned: &mut usize) {
    let Ok(rd) = fs::read_dir(root) else { return };
    for entry in rd.flatten() {
        *scanned += 1;
        if *scanned > 80_000 || out.len() > 60_000 {
            return;
        }
        let p = entry.path();
        let Ok(meta) = fs::symlink_metadata(&p) else { continue };
        if meta.file_attributes() & 0x400 != 0 {
            continue;
        }
        if meta.is_dir() {
            let lower = entry.file_name().to_string_lossy().to_lowercase();
            if !is_excluded_dir(&lower) {
                collect_files(&p, out, scanned);
            }
        } else if meta.len() > 0 {
            out.push((p, meta.len()));
        }
    }
}

fn hash_file(path: &Path) -> Option<String> {
    let mut file = fs::File::open(path).ok()?;
    let mut buf = vec![0u8; 64 * 1024];
    let mut h1: u64 = 0xcbf29ce484222325;
    let mut h2: u64 = 0x84222325cbf29ce4;
    loop {
        let n = file.read(&mut buf).ok()?;
        if n == 0 {
            break;
        }
        for &b in &buf[..n] {
            h1 ^= b as u64;
            h1 = h1.wrapping_mul(0x100000001b3);
            h2 = h2.wrapping_add(b as u64).rotate_left(5).wrapping_mul(0x9e3779b97f4a7c15);
        }
    }
    Some(format!("{h1:016x}{h2:016x}"))
}

fn files_equal(a: &Path, b: &Path) -> bool {
    let (Ok(mut fa), Ok(mut fb)) = (fs::File::open(a), fs::File::open(b)) else {
        return false;
    };
    let mut ba = vec![0u8; 64 * 1024];
    let mut bb = vec![0u8; 64 * 1024];
    loop {
        let (na, nb) = (
            fa.read(&mut ba).unwrap_or(0),
            fb.read(&mut bb).unwrap_or(0),
        );
        if na != nb || ba[..na] != bb[..nb] {
            return false;
        }
        if na == 0 {
            return true;
        }
    }
}

/// Finds byte-identical files under root: group by size, hash, then verify.
#[tauri::command]
pub async fn find_duplicates(root: String) -> Result<Vec<DuplicateGroup>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let base = PathBuf::from(&root);
        if !base.is_dir() {
            return Err("当前目录不存在".to_string());
        }
        let mut files = Vec::new();
        let mut scanned = 0usize;
        collect_files(&base, &mut files, &mut scanned);
        let mut by_size: HashMap<u64, Vec<PathBuf>> = HashMap::new();
        for (p, size) in files {
            by_size.entry(size).or_default().push(p);
        }
        let mut groups: Vec<DuplicateGroup> = Vec::new();
        for (size, paths) in by_size {
            if paths.len() < 2 {
                continue;
            }
            let mut by_hash: HashMap<String, Vec<PathBuf>> = HashMap::new();
            for p in paths {
                if let Some(h) = hash_file(&p) {
                    by_hash.entry(h).or_default().push(p);
                }
            }
            for (hash, candidates) in by_hash {
                if candidates.len() < 2 {
                    continue;
                }
                let mut kept: Vec<PathBuf> = Vec::new();
                for c in candidates {
                    if kept.first().map(|f| files_equal(f, &c)).unwrap_or(true) {
                        kept.push(c);
                    }
                }
                if kept.len() >= 2 {
                    groups.push(DuplicateGroup {
                        hash,
                        size,
                        paths: kept
                            .into_iter()
                            .map(|p| p.to_string_lossy().to_string())
                            .collect(),
                    });
                }
            }
        }
        groups.sort_by(|a, b| {
            (b.size * (b.paths.len() as u64 - 1)).cmp(&(a.size * (a.paths.len() as u64 - 1)))
        });
        groups.truncate(200);
        Ok(groups)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn glob_match(pattern: &str, text: &str) -> bool {
    let p: Vec<char> = pattern.to_lowercase().chars().collect();
    let t: Vec<char> = text.to_lowercase().chars().collect();
    let (mut pi, mut ti) = (0usize, 0usize);
    let (mut star, mut mark) = (usize::MAX, 0usize);
    while ti < t.len() {
        if pi < p.len() && (p[pi] == '?' || p[pi] == t[ti]) {
            pi += 1;
            ti += 1;
        } else if pi < p.len() && p[pi] == '*' {
            star = pi;
            mark = ti;
            pi += 1;
        } else if star != usize::MAX {
            pi = star + 1;
            mark += 1;
            ti = mark;
        } else {
            return false;
        }
    }
    while pi < p.len() && p[pi] == '*' {
        pi += 1;
    }
    pi == p.len()
}

fn read_text_limited(path: &Path, limit: u64) -> Option<String> {
    let meta = fs::metadata(path).ok()?;
    if meta.len() == 0 || meta.len() > limit {
        return None;
    }
    let file = fs::File::open(path).ok()?;
    let mut buf = Vec::with_capacity(meta.len() as usize);
    file.take(limit + 1).read_to_end(&mut buf).ok()?;
    if buf.iter().take(1024).any(|&b| b == 0) {
        return None; // binary
    }
    Some(String::from_utf8_lossy(&buf).to_string())
}

fn walk_content(root: String, query: String, max_results: Option<usize>) -> Vec<SearchResultItem> {
    let limit = max_results.unwrap_or(100);
    let q = query.trim().to_lowercase();
    if q.is_empty() {
        return Vec::new();
    }
    let mut results = Vec::new();
    let mut queue = std::collections::VecDeque::new();
    queue.push_back((PathBuf::from(root), 0usize));
    let (mut scanned, max_scanned, max_depth) = (0usize, 40_000usize, 6usize);
    while let Some((dir, depth)) = queue.pop_front() {
        if results.len() >= limit || scanned >= max_scanned {
            break;
        }
        let Ok(rd) = fs::read_dir(&dir) else { continue };
        let mut entries: Vec<_> = rd.flatten().collect();
        entries.sort_by_key(|e| e.file_name());
        for entry in entries {
            if results.len() >= limit || scanned >= max_scanned {
                break;
            }
            scanned += 1;
            let p = entry.path();
            let Ok(meta) = fs::symlink_metadata(&p) else { continue };
            if meta.file_attributes() & 0x400 != 0 {
                continue;
            }
            let lower = entry.file_name().to_string_lossy().to_lowercase();
            if meta.is_dir() {
                if depth < max_depth && !is_excluded_dir(&lower) {
                    queue.push_back((p, depth + 1));
                }
                continue;
            }
            if meta.len() > 2 * 1024 * 1024 {
                continue;
            }
            let Some(text) = read_text_limited(&p, 2 * 1024 * 1024) else { continue };
            for (i, line) in text.lines().enumerate() {
                if line.to_lowercase().contains(&q) {
                    let snippet: String = line.trim().chars().take(180).collect();
                    results.push(SearchResultItem {
                        name: entry.file_name().to_string_lossy().to_string(),
                        path: p.to_string_lossy().to_string(),
                        is_dir: false,
                        size: meta.len(),
                        line: Some((i + 1) as u32),
                        snippet: Some(snippet),
                    });
                    break;
                }
            }
        }
    }
    results
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("tabfiler_test_{label}_{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn config_recovers_previous_version_and_rejects_invalid_writes() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("favorites.json");
        write_config(&path, "[]").unwrap();
        write_config(&path, "[{}]").unwrap();
        assert!(write_config(&path, "{}").is_err());
        assert_eq!(read_config(&path).as_deref(), Some("[{}]"));
        fs::write(&path, "[").unwrap();
        assert_eq!(read_config(&path).as_deref(), Some("[]"));
        write_config(&path, "[1]").unwrap();
        assert_eq!(fs::read_to_string(path.with_extension("json.bak")).unwrap(), "[]");
    }

    #[test]
    #[ignore = "creates 10,000 temporary files for a local performance check"]
    fn large_directory_benchmark() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().display().to_string();
        for i in 1..=10_000 {
            fs::File::create_new(temp.path().join(format!("素材-{i}.jpg"))).unwrap();
            if i == 500 || i == 10_000 {
                let start = std::time::Instant::now();
                let entries = read_entries(path.clone(), false).unwrap();
                let scan = start.elapsed();
                assert_eq!(entries.len(), i);
                let json = serde_json::to_vec(&entries).unwrap();
                println!("{i} entries: scan {scan:?}, scan + JSON {:?}, {} bytes", start.elapsed(), json.len());
            }
        }
    }

    #[test]
    fn test_list_drives_and_known_folders() {
        let drives = list_drives_blocking();
        assert!(!drives.is_empty(), "expected at least one Windows drive");
        let folders = get_known_folders();
        assert!(folders.home.is_some(), "expected home directory");
    }

    #[test]
    fn test_crud_rename_and_preview() {
        let root = make_temp_dir("crud");
        let root_str = root.to_string_lossy().to_string();

        // Create folder and file
        let sub = create_dir(root_str.clone(), "sub_folder".to_string()).unwrap();
        let f1 = create_file(root_str.clone(), "hello.txt".to_string()).unwrap();
        assert!(create_file(root_str.clone(), "bad?.txt".to_string()).is_err());

        // Write content and verify truncation
        fs::write(&f1, "0123456789ABCDEF").unwrap();
        let preview = read_text_preview(f1.clone(), Some(10)).unwrap();
        assert_eq!(preview.content, "0123456789");
        assert!(preview.truncated);
        assert_eq!(preview.total_size, 16);

        // List dir
        let entries = read_entries(root_str.clone(), false).unwrap();
        assert_eq!(entries.len(), 2);

        // Rename file
        let f2 = rename_entry(f1, "world.txt".to_string()).unwrap();
        assert!(Path::new(&f2).exists());

        // Copy with conflict rename
        let copy_res = copy_or_move_entries(
            vec![f2.clone()],
            root_str.clone(),
            false,
            ConflictPolicy::Rename,
        )
        .unwrap();
        assert_eq!(copy_res.succeeded.len(), 1);
        assert_eq!(copy_res.created_paths.len(), 1);
        assert!(copy_res.created_paths[0].contains("world (1).txt"));

        // Move file into subfolder
        let mv_res = copy_or_move_entries(
            vec![f2.clone()],
            sub.clone(),
            true,
            ConflictPolicy::Skip,
        )
        .unwrap();
        assert_eq!(mv_res.succeeded.len(), 1);
        assert!(!Path::new(&f2).exists());
        assert!(Path::new(&sub).join("world.txt").exists());

        // Prevent moving directory into itself
        let bad_mv = copy_or_move_entries(
            vec![sub.clone()],
            sub.clone(),
            true,
            ConflictPolicy::Rename,
        )
        .unwrap();
        assert_eq!(bad_mv.errors.len(), 1);

        // Search files
        let hits = walk_directory(root_str.clone(), "world".to_string(), Some(10), "name");
        assert!(!hits.is_empty());

        // Cleanup permanent delete
        let del = delete_entries(vec![root_str], true).unwrap();
        assert!(del.errors.is_empty());
        assert!(!root.exists());
    }
}


#[cfg(test)]
mod feature_tests {
    use super::*;

    #[test]
    fn folder_size_counts_recursively_without_following_links() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir_all(dir.path().join("a").join("b")).unwrap();
        fs::write(dir.path().join("a").join("one.txt"), b"12345").unwrap();
        fs::write(dir.path().join("a").join("b").join("two.txt"), b"123").unwrap();
        let mut bytes = 0;
        let mut files = 0;
        let mut dirs = 0;
        dir_stats(dir.path(), &mut bytes, &mut files, &mut dirs, 0);
        assert_eq!(bytes, 8);
        assert_eq!(files, 2);
        assert_eq!(dirs, 2);
    }

    #[test]
    fn glob_wildcards_and_regex_name_search_work() {
        assert!(glob_match("*.log", "app.log"));
        assert!(glob_match("报告?.docx", "报告1.docx"));
        assert!(!glob_match("*.log", "app.txt"));
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_string_lossy().to_string();
        fs::write(dir.path().join("alpha-01.txt"), b"x").unwrap();
        fs::write(dir.path().join("beta-2.txt"), b"x").unwrap();
        fs::create_dir_all(dir.path().join("nested")).unwrap();
        fs::write(dir.path().join("nested").join("alpha-02.txt"), b"x").unwrap();
        let wild = walk_directory(root.clone(), "alpha-*.txt".into(), Some(10), "wildcard");
        assert_eq!(wild.len(), 2);
        let re = walk_directory(root.clone(), r"^beta-\d+\.txt$".into(), Some(10), "regex");
        assert_eq!(re.len(), 1);
        assert_eq!(re[0].name, "beta-2.txt");
    }

    #[test]
    fn content_search_returns_line_and_snippet() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir_all(dir.path().join("docs")).unwrap();
        fs::write(
            dir.path().join("docs").join("notes.md"),
            b"first line\nsecond Needle line\nthird line\n",
        )
        .unwrap();
        fs::write(
            dir.path().join("docs").join("other.txt"),
            b"needle appears twice\nneedle again\n",
        )
        .unwrap();
        fs::write(dir.path().join("docs").join("binary.bin"), [0u8, 1, 2, 3, b'n', b'e', b'e', b'd', b'l', b'e'])
            .unwrap();
        let hits = walk_content(dir.path().to_string_lossy().to_string(), "needle".into(), Some(10));
        assert_eq!(hits.len(), 2);
        let note = hits.iter().find(|h| h.name == "notes.md").unwrap();
        assert_eq!(note.line, Some(2));
        assert!(note.snippet.as_deref().unwrap().contains("Needle"));
        assert!(hits.iter().all(|h| h.name != "binary.bin"));
    }

    #[test]
    fn duplicate_helpers_detect_identical_files() {
        let dir = tempfile::tempdir().unwrap();
        let a = dir.path().join("a.bin");
        let b = dir.path().join("b.bin");
        let c = dir.path().join("c.bin");
        fs::write(&a, vec![9u8; 100_000]).unwrap();
        fs::write(&b, vec![9u8; 100_000]).unwrap();
        fs::write(&c, vec![8u8; 100_000]).unwrap();
        assert_eq!(hash_file(&a), hash_file(&b));
        assert_ne!(hash_file(&a), hash_file(&c));
        assert!(files_equal(&a, &b));
        assert!(!files_equal(&a, &c));
        let mut files = Vec::new();
        let mut scanned = 0;
        collect_files(dir.path(), &mut files, &mut scanned);
        assert_eq!(files.len(), 3);
    }

    #[test]
    fn text_write_and_decode_utf16_bom() {
        let dir = tempfile::tempdir().unwrap();
        let f = dir.path().join("note.txt");
        fs::write(&f, b"old").unwrap();
        let written = write_text_file(f.to_string_lossy().to_string(), "新内容".into()).unwrap();
        assert_eq!(written, "新内容".len() as u64);
        assert_eq!(fs::read_to_string(&f).unwrap(), "新内容");

        let mut utf16 = vec![0xFF, 0xFE];
        for u in "你好".encode_utf16() {
            utf16.extend_from_slice(&u.to_le_bytes());
        }
        let (text, enc) = decode_text(&utf16, false);
        assert_eq!(text, "你好");
        assert_eq!(enc, "UTF-16 LE");
    }
}
