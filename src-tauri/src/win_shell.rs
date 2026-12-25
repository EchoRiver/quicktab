use std::path::Path;
use windows::core::{Interface, PCSTR, PCWSTR};
use windows::Win32::Foundation::{HWND, POINT};
use windows::Win32::System::Com::{CoInitializeEx, COINIT_APARTMENTTHREADED};
use windows::Win32::UI::Shell::Common::ITEMIDLIST;
use windows::Win32::UI::Shell::{
    IContextMenu, IShellFolder, SHBindToParent, SHParseDisplayName, CMF_NORMAL,
    CMINVOKECOMMANDINFO,
};
use windows::Win32::UI::WindowsAndMessaging::{
    CreatePopupMenu, DestroyMenu, GetCursorPos, SetForegroundWindow, TrackPopupMenuEx,
    TPM_RETURNCMD, TPM_RIGHTBUTTON,
};

fn to_wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

/// Pops up the native Windows Shell IContextMenu at the current cursor position
/// for one or multiple file/folder paths (triggered via Shift + Right-Click).
/// Runs on the main UI thread that owns the HWND to prevent foreign-thread popup glitches.
#[tauri::command]
pub fn show_native_context_menu(
    window: tauri::Window,
    path: String,
    paths: Option<Vec<String>>,
) -> Result<(), String> {
    let raw_list = match paths {
        Some(list) if !list.is_empty() => list,
        _ => vec![path],
    };
    let valid_paths: Vec<String> = raw_list
        .into_iter()
        .filter(|p| Path::new(p).exists())
        .collect();
    if valid_paths.is_empty() {
        return Err("路径不存在".to_string());
    }
    let hwnd_raw = window
        .hwnd()
        .map_err(|e| format!("获取窗口句柄失败: {e}"))?
        .0 as isize;

    window
        .run_on_main_thread(move || unsafe {
            let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            let hwnd = HWND(hwnd_raw as *mut std::ffi::c_void);

            let mut full_pidls: Vec<*mut ITEMIDLIST> = Vec::new();
            let mut child_pidls: Vec<*const ITEMIDLIST> = Vec::new();
            let mut parent_folder: Option<IShellFolder> = None;

            for (i, p) in valid_paths.iter().enumerate() {
                let wide = to_wide(p);
                let mut pidl: *mut ITEMIDLIST = std::ptr::null_mut();
                if SHParseDisplayName(PCWSTR(wide.as_ptr()), None, &mut pidl, 0, None).is_err()
                    || pidl.is_null()
                {
                    continue;
                }
                let mut child_pidl: *mut ITEMIDLIST = std::ptr::null_mut();
                if let Ok(folder) = SHBindToParent::<IShellFolder>(pidl, Some(&mut child_pidl)) {
                    if i == 0 || parent_folder.is_none() {
                        parent_folder = Some(folder);
                    }
                    child_pidls.push(child_pidl as *const ITEMIDLIST);
                    full_pidls.push(pidl);
                } else {
                    windows::Win32::UI::Shell::ILFree(Some(pidl));
                }
            }

            if let (Some(folder), false) = (parent_folder, child_pidls.is_empty()) {
                if let Ok(ctx_menu) =
                    folder.GetUIObjectOf::<_, IContextMenu>(hwnd, &child_pidls, None)
                {
                    if let Ok(hmenu) = CreatePopupMenu() {
                        if ctx_menu
                            .QueryContextMenu(hmenu, 0, 1, 0x7FFF, CMF_NORMAL)
                            .is_ok()
                        {
                            let mut pt = POINT { x: 0, y: 0 };
                            let _ = GetCursorPos(&mut pt);
                            let _ = SetForegroundWindow(hwnd);
                            let cmd = TrackPopupMenuEx(
                                hmenu,
                                (TPM_RETURNCMD | TPM_RIGHTBUTTON).0,
                                pt.x,
                                pt.y,
                                hwnd,
                                None,
                            );
                            if cmd.0 > 0 {
                                let verb = (cmd.0 - 1) as usize;
                                let info = CMINVOKECOMMANDINFO {
                                    cbSize: std::mem::size_of::<CMINVOKECOMMANDINFO>() as u32,
                                    fMask: 0,
                                    hwnd,
                                    lpVerb: PCSTR(verb as *const u8),
                                    lpParameters: PCSTR::null(),
                                    lpDirectory: PCSTR::null(),
                                    nShow: 1, // SW_SHOWNORMAL
                                    dwHotKey: 0,
                                    hIcon: Default::default(),
                                };
                                let _ = ctx_menu.InvokeCommand(&info);
                            }
                        }
                        let _ = DestroyMenu(hmenu);
                    }
                }
            }

            for pidl in full_pidls {
                windows::Win32::UI::Shell::ILFree(Some(pidl));
            }
        })
        .map_err(|e| format!("弹出系统菜单失败: {e}"))?;

    Ok(())
}

#[allow(dead_code)]
fn _keep_interface_used() {
    let _ = std::any::type_name::<dyn std::fmt::Debug>();
    let _ = IContextMenu::IID;
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardFiles {
    pub paths: Vec<String>,
    pub is_cut: bool,
}

const CF_HDROP_FORMAT: u32 = 15;
const DROPEFFECT_COPY: u32 = 1;
const DROPEFFECT_MOVE: u32 = 2;

/// Writes file paths into the Windows system clipboard as CF_HDROP + Preferred DropEffect,
/// enabling Ctrl+C / Ctrl+X -> Ctrl+V directly into Windows Explorer, Desktop, WeChat, etc.
#[tauri::command]
pub fn set_clipboard_files(window: tauri::Window, paths: Vec<String>, is_cut: bool) -> Result<(), String> {
    use windows::Win32::Foundation::{GlobalFree, HGLOBAL};
    use windows::Win32::System::DataExchange::{
        CloseClipboard, EmptyClipboard, OpenClipboard, RegisterClipboardFormatW, SetClipboardData,
    };
    use windows::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE};
    use windows::Win32::UI::Shell::DROPFILES;

    if paths.is_empty() {
        return Ok(());
    }

    let hwnd = window
        .hwnd()
        .map(|h| HWND(h.0 as *mut std::ffi::c_void))
        .unwrap_or_default();

    // Build UTF-16 double-null-terminated buffer
    let mut wide_list: Vec<u16> = Vec::new();
    for p in &paths {
        wide_list.extend(p.encode_utf16());
        wide_list.push(0);
    }
    wide_list.push(0);

    let drop_size = std::mem::size_of::<DROPFILES>();
    let byte_len = drop_size + wide_list.len() * 2;

    unsafe {
        OpenClipboard(hwnd).map_err(|e| format!("打开系统剪贴板失败: {e}"))?;
        let _ = EmptyClipboard();

        let hmem: HGLOBAL = GlobalAlloc(GMEM_MOVEABLE, byte_len).map_err(|e| {
            let _ = CloseClipboard();
            format!("分配剪贴板内存失败: {e}")
        })?;
        let ptr = GlobalLock(hmem) as *mut u8;
        if ptr.is_null() {
            let _ = GlobalFree(hmem);
            let _ = CloseClipboard();
            return Err("锁定剪贴板内存失败".to_string());
        }

        let df = DROPFILES {
            pFiles: drop_size as u32,
            pt: POINT { x: 0, y: 0 },
            fNC: windows::Win32::Foundation::FALSE,
            fWide: windows::Win32::Foundation::TRUE,
        };
        std::ptr::copy_nonoverlapping(&df as *const DROPFILES as *const u8, ptr, drop_size);
        std::ptr::copy_nonoverlapping(
            wide_list.as_ptr() as *const u8,
            ptr.add(drop_size),
            wide_list.len() * 2,
        );
        let _ = GlobalUnlock(hmem);

        if SetClipboardData(
            CF_HDROP_FORMAT,
            windows::Win32::Foundation::HANDLE(hmem.0),
        )
        .is_err()
        {
            let _ = GlobalFree(hmem);
        }

        // Set Preferred DropEffect so Explorer/apps know copy vs cut
        let fmt_name = to_wide("Preferred DropEffect");
        let effect_fmt = RegisterClipboardFormatW(PCWSTR(fmt_name.as_ptr()));
        if effect_fmt != 0 {
            if let Ok(heffect) = GlobalAlloc(GMEM_MOVEABLE, 4) {
                let eptr = GlobalLock(heffect) as *mut u32;
                if !eptr.is_null() {
                    *eptr = if is_cut { DROPEFFECT_MOVE } else { DROPEFFECT_COPY };
                    let _ = GlobalUnlock(heffect);
                    if SetClipboardData(
                        effect_fmt,
                        windows::Win32::Foundation::HANDLE(heffect.0),
                    )
                    .is_err()
                    {
                        let _ = GlobalFree(heffect);
                    }
                } else {
                    let _ = GlobalFree(heffect);
                }
            }
        }

        let _ = CloseClipboard();
    }

    Ok(())
}

/// Reads CF_HDROP file paths from the Windows system clipboard so Ctrl+V works
/// with files copied from Explorer, Desktop, or other Windows applications.
#[tauri::command]
pub fn get_clipboard_files() -> Result<ClipboardFiles, String> {
    use windows::Win32::Foundation::HGLOBAL;
    use windows::Win32::System::DataExchange::{
        CloseClipboard, GetClipboardData, IsClipboardFormatAvailable, OpenClipboard,
        RegisterClipboardFormatW,
    };
    use windows::Win32::System::Memory::{GlobalLock, GlobalUnlock};
    use windows::Win32::UI::Shell::{DragQueryFileW, HDROP};

    unsafe {
        if IsClipboardFormatAvailable(CF_HDROP_FORMAT).is_err() {
            return Ok(ClipboardFiles {
                paths: Vec::new(),
                is_cut: false,
            });
        }

        OpenClipboard(HWND::default()).map_err(|e| format!("打开系统剪贴板失败: {e}"))?;
        let mut paths = Vec::new();
        let mut is_cut = false;

        if let Ok(handle) = GetClipboardData(CF_HDROP_FORMAT) {
            let hdrop = HDROP(handle.0);
            let count = DragQueryFileW(hdrop, 0xFFFF_FFFF, None);
            for i in 0..count {
                let len = DragQueryFileW(hdrop, i, None);
                if len > 0 {
                    let mut buf = vec![0u16; len as usize + 1];
                    let written = DragQueryFileW(hdrop, i, Some(&mut buf));
                    if written > 0 {
                        paths.push(String::from_utf16_lossy(&buf[..written as usize]));
                    }
                }
            }
        }

        let fmt_name = to_wide("Preferred DropEffect");
        let effect_fmt = RegisterClipboardFormatW(PCWSTR(fmt_name.as_ptr()));
        if effect_fmt != 0 {
            if let Ok(ehandle) = GetClipboardData(effect_fmt) {
                let ptr = GlobalLock(HGLOBAL(ehandle.0)) as *const u32;
                if !ptr.is_null() {
                    is_cut = (*ptr & DROPEFFECT_MOVE) != 0;
                    let _ = GlobalUnlock(HGLOBAL(ehandle.0));
                }
            }
        }

        let _ = CloseClipboard();
        Ok(ClipboardFiles { paths, is_cut })
    }
}

/// Clears the Windows system clipboard after a cut-move completes so stale moved paths
/// are not pasted again by a subsequent Ctrl+V.
#[tauri::command]
pub fn clear_clipboard_files(window: tauri::Window) -> Result<(), String> {
    use windows::Win32::System::DataExchange::{CloseClipboard, EmptyClipboard, OpenClipboard};

    let hwnd = window
        .hwnd()
        .map(|h| HWND(h.0 as *mut std::ffi::c_void))
        .unwrap_or_default();

    unsafe {
        if OpenClipboard(hwnd).is_ok() {
            let _ = EmptyClipboard();
            let _ = CloseClipboard();
        }
    }
    Ok(())
}

/// Opens the native Windows Recycle Bin folder in File Explorer.
#[tauri::command]
pub fn open_recycle_bin() -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x08000000;
    std::process::Command::new("explorer.exe")
        .arg("shell:RecycleBinFolder")
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| format!("打开回收站失败: {e}"))?;
    Ok(())
}
