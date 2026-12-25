use crate::models::{
    ConflictPolicy, DriveInfo, FileEntry, KnownFolders, OperationResult, SearchResultItem,
    TextPreview,
};
use std::collections::HashMap;
use std::fs;
use std::io::{Read, Write};
use std::os::windows::fs::MetadataExt;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Instant, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, State};

#[derive(Default)]
pub struct TransferState {
    cancels: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferProgress {
    pub job_id: String,
    pub current_file: String,
    pub transferred_bytes: u64,
    pub total_bytes: u64,
    pub done_count: usize,
    pub total_count: usize,
    pub is_move: bool,
    pub finished: bool,
    pub cancelled: bool,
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

fn validate_entry_name(name: &str) -> Result<(), String> {
    let trimmed = name.trim();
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

fn unique_dest_path(dest_dir: &Path, name: &str) -> PathBuf {
    let candidate = dest_dir.join(name);
    if !candidate.exists() {
        return candidate;
    }
    let p = Path::new(name);
    let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or(name);
    let ext = p.extension().and_then(|s| s.to_str()).unwrap_or("");
    for i in 1..10000 {
        let new_name = if ext.is_empty() {
            format!("{stem} ({i})")
        } else {
            format!("{stem} ({i}).{ext}")
        };
        let next = dest_dir.join(new_name);
        if !next.exists() {
            return next;
        }
    }
    candidate
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> Result<(), String> {
    fs::create_dir_all(dst).map_err(|e| format!("创建目录失败 {}: {e}", dst.display()))?;
    let entries = fs::read_dir(src).map_err(|e| format!("读取目录失败 {}: {e}", src.display()))?;
    for entry in entries.flatten() {
        let src_path = entry.path();
        let dst_path = dst.join(entry.file_name());
        if src_path.is_dir() {
            copy_dir_recursive(&src_path, &dst_path)?;
        } else {
            fs::copy(&src_path, &dst_path)
                .map_err(|e| format!("复制文件失败 {}: {e}", src_path.display()))?;
        }
    }
    Ok(())
}

#[tauri::command]
pub fn list_dir(path: String, show_hidden: bool) -> Result<Vec<FileEntry>, String> {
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
pub fn list_drives() -> Vec<DriveInfo> {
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
    fs::File::create(&target).map_err(|e| format!("新建文件失败: {e}"))?;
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
    fs::rename(src, &dst).map_err(|e| format!("重命名失败: {e}"))?;
    Ok(dst.to_string_lossy().to_string())
}

#[tauri::command]
pub fn delete_entries(paths: Vec<String>, permanent: bool) -> Result<OperationResult, String> {
    let mut res = OperationResult {
        succeeded: Vec::new(),
        skipped: Vec::new(),
        errors: Vec::new(),
        created_paths: Vec::new(),
    };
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
    let dst_root = Path::new(&dest_dir);
    if !dst_root.is_dir() {
        return Err("目标目录不存在".to_string());
    }
    let mut res = OperationResult {
        succeeded: Vec::new(),
        skipped: Vec::new(),
        errors: Vec::new(),
        created_paths: Vec::new(),
    };

    for s in sources {
        let src = Path::new(&s);
        if !src.exists() {
            res.errors.push(format!("源路径不存在: {s}"));
            continue;
        }
        let file_name = match src.file_name().and_then(|n| n.to_str()) {
            Some(n) => n,
            None => {
                res.errors.push(format!("无效文件名: {s}"));
                continue;
            }
        };

        // Prevent moving/copying a directory into itself
        if src.is_dir() && dst_root.starts_with(src) {
            res.errors
                .push(format!("无法将文件夹移入或复制到自身子目录: {file_name}"));
            continue;
        }

        let mut target = dst_root.join(file_name);
        if target == src && is_move {
            res.skipped.push(s);
            continue;
        }

        if target.exists() {
            match conflict {
                ConflictPolicy::Skip => {
                    res.skipped.push(s);
                    continue;
                }
                ConflictPolicy::Rename => {
                    target = unique_dest_path(dst_root, file_name);
                }
                ConflictPolicy::Overwrite => {
                    if target == src {
                        target = unique_dest_path(dst_root, file_name);
                    } else if target.is_dir() {
                        let _ = fs::remove_dir_all(&target);
                    } else {
                        let _ = fs::remove_file(&target);
                    }
                }
            }
        }

        let op_res = if is_move {
            match fs::rename(src, &target) {
                Ok(_) => Ok(()),
                Err(_) => {
                    // Cross-drive move fallback: copy then remove
                    let copy_res = if src.is_dir() {
                        copy_dir_recursive(src, &target)
                    } else {
                        fs::copy(src, &target)
                            .map(|_| ())
                            .map_err(|e| format!("复制失败: {e}"))
                    };
                    match copy_res {
                        Ok(_) => {
                            if src.is_dir() {
                                fs::remove_dir_all(src).map_err(|e| format!("清理源目录失败: {e}"))
                            } else {
                                fs::remove_file(src).map_err(|e| format!("清理源文件失败: {e}"))
                            }
                        }
                        Err(e) => Err(e),
                    }
                }
            }
        } else if src.is_dir() {
            copy_dir_recursive(src, &target)
        } else {
            fs::copy(src, &target)
                .map(|_| ())
                .map_err(|e| format!("复制失败: {e}"))
        };

        match op_res {
            Ok(_) => {
                res.succeeded.push(s);
                res.created_paths.push(target.to_string_lossy().to_string());
            }
            Err(e) => res.errors.push(format!("{file_name}: {e}")),
        }
    }

    Ok(res)
}

fn dir_total_size(path: &Path) -> u64 {
    if path.is_file() {
        return fs::metadata(path).map(|m| m.len()).unwrap_or(0);
    }
    let mut total = 0u64;
    if let Ok(rd) = fs::read_dir(path) {
        for e in rd.flatten() {
            let p = e.path();
            if p.is_dir() {
                total += dir_total_size(&p);
            } else {
                total += e.metadata().map(|m| m.len()).unwrap_or(0);
            }
        }
    }
    total
}

fn copy_file_stream(
    src: &Path,
    dst: &Path,
    cancel: &AtomicBool,
    on_chunk: &mut dyn FnMut(u64),
) -> Result<(), String> {
    let mut reader = fs::File::open(src).map_err(|e| format!("打开源文件失败: {e}"))?;
    let mut writer = fs::File::create(dst).map_err(|e| format!("创建目标文件失败: {e}"))?;
    let mut buf = vec![0u8; 1024 * 1024]; // 1MB chunks
    loop {
        if cancel.load(Ordering::Relaxed) {
            drop(writer);
            let _ = fs::remove_file(dst);
            return Err("已取消".to_string());
        }
        let n = reader.read(&mut buf).map_err(|e| format!("读取失败: {e}"))?;
        if n == 0 {
            break;
        }
        writer
            .write_all(&buf[..n])
            .map_err(|e| format!("写入失败: {e}"))?;
        on_chunk(n as u64);
    }
    Ok(())
}

fn copy_dir_stream(
    src: &Path,
    dst: &Path,
    cancel: &AtomicBool,
    on_file: &mut dyn FnMut(&str),
    on_chunk: &mut dyn FnMut(u64),
) -> Result<(), String> {
    fs::create_dir_all(dst).map_err(|e| format!("创建目录失败 {}: {e}", dst.display()))?;
    let rd = fs::read_dir(src).map_err(|e| format!("读取目录失败 {}: {e}", src.display()))?;
    for entry in rd.flatten() {
        if cancel.load(Ordering::Relaxed) {
            return Err("已取消".to_string());
        }
        let sp = entry.path();
        let dp = dst.join(entry.file_name());
        if sp.is_dir() {
            copy_dir_stream(&sp, &dp, cancel, on_file, on_chunk)?;
        } else {
            on_file(&entry.file_name().to_string_lossy());
            copy_file_stream(&sp, &dp, cancel, on_chunk)?;
        }
    }
    Ok(())
}

#[tauri::command]
pub fn cancel_transfer(state: State<'_, TransferState>, job_id: String) {
    if let Ok(map) = state.cancels.lock() {
        if let Some(flag) = map.get(&job_id) {
            flag.store(true, Ordering::Relaxed);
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
    let cancel_flag = Arc::new(AtomicBool::new(false));
    if let Ok(mut map) = state.cancels.lock() {
        map.insert(job_id.clone(), cancel_flag.clone());
    }

    let app_clone = app.clone();
    let job_clone = job_id.clone();

    let result = tauri::async_runtime::spawn_blocking(move || {
        let dst_root = Path::new(&dest_dir);
        if !dst_root.is_dir() {
            return Err("目标目录不存在".to_string());
        }

        let total_count = sources.len();
        let total_bytes: u64 = sources.iter().map(|s| dir_total_size(Path::new(s))).sum();
        let mut transferred_bytes = 0u64;
        let mut done_count = 0usize;
        let mut last_emit = Instant::now() - std::time::Duration::from_secs(1);

        let mut res = OperationResult {
            succeeded: Vec::new(),
            skipped: Vec::new(),
            errors: Vec::new(),
            created_paths: Vec::new(),
        };

        let emit = |app_ref: &AppHandle, file: &str, bytes: u64, done: usize, finished: bool, cancelled: bool| {
            let _ = app_ref.emit(
                "transfer-progress",
                TransferProgress {
                    job_id: job_clone.clone(),
                    current_file: file.to_string(),
                    transferred_bytes: bytes,
                    total_bytes,
                    done_count: done,
                    total_count,
                    is_move,
                    finished,
                    cancelled,
                },
            );
        };

        for s in sources {
            if cancel_flag.load(Ordering::Relaxed) {
                emit(&app_clone, "已取消", transferred_bytes, done_count, true, true);
                break;
            }
            let src = Path::new(&s);
            if !src.exists() {
                res.errors.push(format!("源路径不存在: {s}"));
                done_count += 1;
                continue;
            }
            let file_name = match src.file_name().and_then(|n| n.to_str()) {
                Some(n) => n.to_string(),
                None => {
                    res.errors.push(format!("无效文件名: {s}"));
                    done_count += 1;
                    continue;
                }
            };
            if src.is_dir() && dst_root.starts_with(src) {
                res.errors.push(format!("无法将文件夹移入或复制到自身子目录: {file_name}"));
                done_count += 1;
                continue;
            }

            let mut target = dst_root.join(&file_name);
            if target == src && is_move {
                res.skipped.push(s);
                done_count += 1;
                continue;
            }
            if target.exists() {
                match conflict {
                    ConflictPolicy::Skip => {
                        res.skipped.push(s);
                        done_count += 1;
                        continue;
                    }
                    ConflictPolicy::Rename => target = unique_dest_path(dst_root, &file_name),
                    ConflictPolicy::Overwrite => {
                        if target == src {
                            target = unique_dest_path(dst_root, &file_name);
                        } else if target.is_dir() {
                            let _ = fs::remove_dir_all(&target);
                        } else {
                            let _ = fs::remove_file(&target);
                        }
                    }
                }
            }

            emit(&app_clone, &file_name, transferred_bytes, done_count, false, false);

            let op_res = if is_move && fs::rename(src, &target).is_ok() {
                transferred_bytes += dir_total_size(&target);
                Ok(())
            } else {
                let cur_name = std::cell::RefCell::new(file_name.clone());
                let mut on_chunk = |delta: u64| {
                    transferred_bytes += delta;
                    if last_emit.elapsed() >= std::time::Duration::from_millis(80) {
                        last_emit = Instant::now();
                        emit(&app_clone, &cur_name.borrow(), transferred_bytes, done_count, false, false);
                    }
                };
                let copy_res = if src.is_dir() {
                    let mut on_file = |fname: &str| {
                        *cur_name.borrow_mut() = fname.to_string();
                    };
                    copy_dir_stream(src, &target, &cancel_flag, &mut on_file, &mut on_chunk)
                } else {
                    copy_file_stream(src, &target, &cancel_flag, &mut on_chunk)
                };
                if is_move && copy_res.is_ok() {
                    if src.is_dir() {
                        fs::remove_dir_all(src).map_err(|e| format!("清理源目录失败: {e}"))
                    } else {
                        fs::remove_file(src).map_err(|e| format!("清理源文件失败: {e}"))
                    }
                } else {
                    copy_res
                }
            };

            done_count += 1;
            match op_res {
                Ok(_) => {
                    res.succeeded.push(s);
                    res.created_paths.push(target.to_string_lossy().to_string());
                }
                Err(e) => {
                    if e != "已取消" {
                        res.errors.push(format!("{file_name}: {e}"));
                    }
                }
            }
        }

        let cancelled = cancel_flag.load(Ordering::Relaxed);
        emit(&app_clone, "", transferred_bytes, done_count, true, cancelled);
        Ok(res)
    })
    .await
    .map_err(|e| format!("后台任务异常: {e}"))?;

    if let Ok(mut map) = state.cancels.lock() {
        map.remove(&job_id);
    }

    result
}

#[tauri::command]
pub fn read_text_preview(path: String, max_bytes: Option<usize>) -> Result<TextPreview, String> {
    let limit = max_bytes.unwrap_or(512 * 1024);
    let mut file = fs::File::open(&path).map_err(|e| format!("读取文件失败: {e}"))?;
    let total_size = file.metadata().map(|m| m.len()).unwrap_or(0);
    let mut buf = vec![0u8; std::cmp::min(limit, total_size as usize)];
    let n = file.read(&mut buf).map_err(|e| format!("读取内容失败: {e}"))?;
    buf.truncate(n);
    let content = String::from_utf8_lossy(&buf).to_string();
    Ok(TextPreview {
        content,
        truncated: total_size as usize > limit,
        total_size,
    })
}

#[tauri::command]
pub fn load_app_json(name: String) -> Result<Option<String>, String> {
    let safe_name = match name.as_str() {
        "session.json" | "favorites.json" | "pinned_folders.json" | "workspaces.json"
        | "settings.json" => name,
        _ => return Err("不支持的配置文件名".to_string()),
    };
    let path = app_data_dir()?.join(safe_name);
    if !path.exists() {
        return Ok(None);
    }
    let data = fs::read_to_string(&path).map_err(|e| format!("读取配置失败: {e}"))?;
    Ok(Some(data))
}

#[tauri::command]
pub fn save_app_json(name: String, content: String) -> Result<(), String> {
    let safe_name = match name.as_str() {
        "session.json" | "favorites.json" | "pinned_folders.json" | "workspaces.json"
        | "settings.json" => name,
        _ => return Err("不支持的配置文件名".to_string()),
    };
    let path = app_data_dir()?.join(safe_name);
    fs::write(&path, content).map_err(|e| format!("保存配置失败: {e}"))?;
    Ok(())
}

#[tauri::command]
pub fn path_exists(path: String) -> bool {
    Path::new(&path).is_dir()
}

#[tauri::command]
pub fn search_files(root: String, query: String, max_results: Option<usize>) -> Vec<SearchResultItem> {
    let limit = max_results.unwrap_or(100);
    let q = query.trim().to_lowercase();
    if q.is_empty() {
        return Vec::new();
    }

    // 1. Try native Everything IPC (WM_COPYDATA) for instant indexed search
    if let Some(items) = crate::everything::query_everything_ipc(&root, &query, limit) {
        return items;
    }

    // 2. Try Everything CLI (`es.exe`) on PATH or common install locations
    if let Some(items) = crate::everything::query_everything_cli(&root, &query, limit) {
        return items;
    }

    // 3. Fallback: simple BFS directory walk (skip heavy build/dependency folders)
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
            if lower.contains(&q) {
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
                });
            }
            if is_dir && depth < max_depth {
                if lower != "node_modules" && lower != ".git" && lower != "target" && lower != "__pycache__" {
                    queue.push_back((p, depth + 1));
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
    fn test_list_drives_and_known_folders() {
        let drives = list_drives();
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
        let entries = list_dir(root_str.clone(), false).unwrap();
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
        let hits = search_files(root_str.clone(), "world".to_string(), Some(10));
        assert!(!hits.is_empty());

        // Cleanup permanent delete
        let del = delete_entries(vec![root_str], true).unwrap();
        assert!(del.errors.is_empty());
        assert!(!root.exists());
    }
}
