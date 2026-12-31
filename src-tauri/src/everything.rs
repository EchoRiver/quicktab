use crate::models::SearchResultItem;
use std::cell::RefCell;
use std::fs;
use std::os::windows::process::CommandExt;
use std::path::Path;
use std::process::Command;
use std::sync::Once;
use windows::core::PCWSTR;
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::System::DataExchange::COPYDATASTRUCT;
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, FindWindowW, PeekMessageW,
    RegisterClassW, SendMessageTimeoutW, TranslateMessage, HWND_MESSAGE, MSG, PM_REMOVE,
    SMTO_ABORTIFHUNG, WM_COPYDATA, WNDCLASSW,
};

const CREATE_NO_WINDOW: u32 = 0x08000000;
const EVERYTHING_IPC_COPYDATAQUERYW: usize = 2;
const EVERYTHING_IPC_REPLY_ID: u32 = 1;
const EVERYTHING_IPC_FOLDER: u32 = 0x0000_0001;

thread_local! {
    static IPC_RESULTS: RefCell<Option<Vec<SearchResultItem>>> = const { RefCell::new(None) };
    static IPC_GOT_REPLY: RefCell<bool> = const { RefCell::new(false) };
}

static REGISTER_CLASS: Once = Once::new();

fn to_wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn ipc_class_name() -> Vec<u16> {
    to_wide("TabFilerEverythingIpcClass")
}

#[repr(C, packed)]
struct EverythingIpcQueryW {
    reply_hwnd: u32,
    reply_copydata_message: u32,
    search_flags: u32,
    offset: u32,
    max_results: u32,
}

#[repr(C, packed)]
struct EverythingIpcListW {
    totfolders: u32,
    totfiles: u32,
    totitems: u32,
    numfolders: u32,
    numfiles: u32,
    numitems: u32,
    offset: u32,
}

#[repr(C, packed)]
struct EverythingIpcItemW {
    flags: u32,
    filename_offset: u32,
    path_offset: u32,
}

unsafe fn read_wide_at(base: *const u8, len: usize, offset: usize) -> Option<String> {
    if offset >= len {
        return None;
    }
    let mut ptr = base.add(offset) as *const u16;
    let max_u16 = (len - offset) / 2;
    let mut units = Vec::new();
    for _ in 0..max_u16 {
        let ch = *ptr;
        if ch == 0 {
            break;
        }
        units.push(ch);
        ptr = ptr.add(1);
    }
    Some(String::from_utf16_lossy(&units))
}

unsafe extern "system" fn ipc_wnd_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    if msg == WM_COPYDATA {
        let cds = &*(lparam.0 as *const COPYDATASTRUCT);
        if cds.dwData == EVERYTHING_IPC_REPLY_ID as usize
            && !cds.lpData.is_null()
            && cds.cbData as usize >= std::mem::size_of::<EverythingIpcListW>()
        {
            let base = cds.lpData as *const u8;
            let total_len = cds.cbData as usize;
            let list = std::ptr::read_unaligned(base as *const EverythingIpcListW);
            let num_items = list.numitems as usize;
            let header_size = std::mem::size_of::<EverythingIpcListW>();
            let item_size = std::mem::size_of::<EverythingIpcItemW>();
            let mut items = Vec::with_capacity(num_items);

            for i in 0..num_items {
                let item_off = header_size + i * item_size;
                if item_off + item_size > total_len {
                    break;
                }
                let item = std::ptr::read_unaligned(base.add(item_off) as *const EverythingIpcItemW);
                let is_dir = (item.flags & EVERYTHING_IPC_FOLDER) != 0;
                let Some(name) = read_wide_at(base, total_len, item.filename_offset as usize) else {
                    continue;
                };
                let Some(dir) = read_wide_at(base, total_len, item.path_offset as usize) else {
                    continue;
                };
                let full_path = if dir.ends_with('\\') {
                    format!("{dir}{name}")
                } else {
                    format!("{dir}\\{name}")
                };
                let size = if is_dir {
                    0
                } else {
                    fs::metadata(&full_path).map(|m| m.len()).unwrap_or(0)
                };
                items.push(SearchResultItem {
                    name,
                    path: full_path,
                    is_dir,
                    size,
                    line: None,
                    snippet: None,
                });
            }

            IPC_RESULTS.with(|cell| {
                *cell.borrow_mut() = Some(items);
            });
            IPC_GOT_REPLY.with(|cell| {
                *cell.borrow_mut() = true;
            });
            return LRESULT(1);
        }
    }
    DefWindowProcW(hwnd, msg, wparam, lparam)
}

fn find_everything_window() -> Option<HWND> {
    let classes = [
        "EVERYTHING_TASKBAR_NOTIFICATION",
        "EVERYTHING_TASKBAR_NOTIFICATION_(1.5a)",
    ];
    for cls in classes {
        let wide = to_wide(cls);
        unsafe {
            if let Ok(h) = FindWindowW(PCWSTR(wide.as_ptr()), None) {
                if !h.0.is_null() {
                    return Some(h);
                }
            }
        }
    }
    None
}

#[tauri::command]
pub fn is_everything_running() -> bool {
    find_everything_window().is_some()
}

/// Queries the running Everything instance directly via WM_COPYDATA IPC.
/// Returns Some(results) if Everything answered, or None if not running / timed out.
pub fn query_everything_ipc(root: &str, query: &str, limit: usize) -> Option<Vec<SearchResultItem>> {
    let target = find_everything_window()?;

    let cls_name = ipc_class_name();
    REGISTER_CLASS.call_once(|| unsafe {
        let wc = WNDCLASSW {
            lpfnWndProc: Some(ipc_wnd_proc),
            lpszClassName: PCWSTR(cls_name.as_ptr()),
            ..Default::default()
        };
        let _ = RegisterClassW(&wc);
    });

    let reply_hwnd = unsafe {
        CreateWindowExW(
            Default::default(),
            PCWSTR(cls_name.as_ptr()),
            PCWSTR::null(),
            Default::default(),
            0,
            0,
            0,
            0,
            HWND_MESSAGE,
            None,
            None,
            None,
        )
        .ok()?
    };

    IPC_RESULTS.with(|c| *c.borrow_mut() = None);
    IPC_GOT_REPLY.with(|c| *c.borrow_mut() = false);

    // Scope search to root path when provided; Everything syntax supports path:"..."
    let scoped_query = if root.trim().is_empty() {
        query.to_string()
    } else {
        format!("path:\"{}\" {}", root.trim_end_matches('\\'), query)
    };
    let q_wide = to_wide(&scoped_query);
    let header_size = std::mem::size_of::<EverythingIpcQueryW>();
    let mut buf = vec![0u8; header_size + q_wide.len() * 2];

    let header = EverythingIpcQueryW {
        reply_hwnd: reply_hwnd.0 as usize as u32,
        reply_copydata_message: EVERYTHING_IPC_REPLY_ID,
        search_flags: 0,
        offset: 0,
        max_results: limit as u32,
    };

    unsafe {
        std::ptr::write_unaligned(buf.as_mut_ptr() as *mut EverythingIpcQueryW, header);
        std::ptr::copy_nonoverlapping(
            q_wide.as_ptr() as *const u8,
            buf.as_mut_ptr().add(header_size),
            q_wide.len() * 2,
        );

        let cds = COPYDATASTRUCT {
            dwData: EVERYTHING_IPC_COPYDATAQUERYW,
            cbData: buf.len() as u32,
            lpData: buf.as_mut_ptr() as *mut std::ffi::c_void,
        };

        let mut _res = 0usize;
        let sent = SendMessageTimeoutW(
            target,
            WM_COPYDATA,
            WPARAM(reply_hwnd.0 as usize),
            LPARAM(&cds as *const COPYDATASTRUCT as isize),
            SMTO_ABORTIFHUNG,
            1500,
            Some(&mut _res),
        );

        if sent.0 != 0 {
            let start = std::time::Instant::now();
            let mut msg = MSG::default();
            while start.elapsed().as_millis() < 1500 {
                while PeekMessageW(&mut msg, reply_hwnd, 0, 0, PM_REMOVE).as_bool() {
                    let _ = TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }
                if IPC_GOT_REPLY.with(|c| *c.borrow()) {
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(5));
            }
        }

        let _ = DestroyWindow(reply_hwnd);
    }

    IPC_RESULTS.with(|c| c.borrow_mut().take())
}

/// Fallback: tries Everything CLI (`es.exe`) on PATH or common install locations.
pub fn query_everything_cli(root: &str, query: &str, limit: usize) -> Option<Vec<SearchResultItem>> {
    let candidates = [
        "es.exe",
        r"C:\Program Files\Everything\es.exe",
        r"C:\Program Files (x86)\Everything\es.exe",
    ];
    for bin in candidates {
        if bin != "es.exe" && !Path::new(bin).exists() {
            continue;
        }
        let Ok(output) = Command::new(bin)
            .args(["-n", &limit.to_string(), "-path", root, query])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
        else {
            continue;
        };
        if !output.status.success() {
            continue;
        }
        let stdout = String::from_utf8_lossy(&output.stdout);
        let mut items = Vec::new();
        for line in stdout.lines() {
            let p = line.trim();
            if p.is_empty() {
                continue;
            }
            let path = Path::new(p);
            let name = path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or(p)
                .to_string();
            let meta = fs::metadata(path).ok();
            let is_dir = meta.as_ref().map(|m| m.is_dir()).unwrap_or(false);
            let size = if is_dir {
                0
            } else {
                meta.map(|m| m.len()).unwrap_or(0)
            };
            items.push(SearchResultItem {
                name,
                path: p.to_string(),
                is_dir,
                size,
                line: None,
                snippet: None,
            });
            if items.len() >= limit {
                break;
            }
        }
        return Some(items);
    }
    None
}
