mod archive;
mod everything;
mod fs_ops;
mod file_tools;
mod git_ops;
mod models;
mod trash_ops;
mod transfer;
mod watcher;
mod win_shell;

use std::os::windows::process::CommandExt;
use std::process::Command;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, WindowEvent};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

const CREATE_NO_WINDOW: u32 = 0x08000000;
const AUTOSTART_REG_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
const AUTOSTART_VALUE_NAME: &str = "TabFiler";

#[tauri::command]
fn get_autostart() -> bool {
    Command::new("reg")
        .args(["query", AUTOSTART_REG_KEY, "/v", AUTOSTART_VALUE_NAME])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

#[tauri::command]
fn set_autostart(enabled: bool, start_minimized: bool) -> Result<bool, String> {
    if enabled {
        let exe = std::env::current_exe().map_err(|e| format!("获取程序路径失败: {e}"))?;
        let data = if start_minimized {
            format!("\"{}\" --minimized", exe.to_string_lossy())
        } else {
            format!("\"{}\"", exe.to_string_lossy())
        };
        let out = Command::new("reg")
            .args([
                "add",
                AUTOSTART_REG_KEY,
                "/v",
                AUTOSTART_VALUE_NAME,
                "/t",
                "REG_SZ",
                "/d",
                &data,
                "/f",
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("写入开机自启失败: {e}"))?;
        if !out.status.success() {
            return Err("写入注册表开机自启项失败".to_string());
        }
        Ok(true)
    } else {
        let _ = Command::new("reg")
            .args(["delete", AUTOSTART_REG_KEY, "/v", AUTOSTART_VALUE_NAME, "/f"])
            .creation_flags(CREATE_NO_WINDOW)
            .output();
        Ok(false)
    }
}

fn toggle_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let visible = win.is_visible().unwrap_or(false);
        let minimized = win.is_minimized().unwrap_or(false);
        if visible && !minimized && win.is_focused().unwrap_or(false) {
            let _ = win.hide();
        } else {
            let _ = win.show();
            let _ = win.unminimize();
            let _ = win.set_focus();
            // Force Windows foreground activation (bypasses focus-stealing lock after hotkey)
            if let Ok(hwnd) = win.hwnd() {
                use windows::Win32::Foundation::HWND;
                use windows::Win32::UI::WindowsAndMessaging::{
                    BringWindowToTop, SetForegroundWindow, ShowWindow, SW_RESTORE, SW_SHOW,
                };
                let h = HWND(hwnd.0 as *mut std::ffi::c_void);
                unsafe {
                    let _ = ShowWindow(h, if minimized { SW_RESTORE } else { SW_SHOW });
                    let _ = BringWindowToTop(h);
                    let _ = SetForegroundWindow(h);
                }
            }
        }
    }
}

fn apply_rounded_region(window: &tauri::WebviewWindow) {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::Graphics::Dwm::{
        DwmSetWindowAttribute, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_DONOTROUND, DWMWCP_ROUND,
    };
    use windows::Win32::UI::WindowsAndMessaging::{IsIconic, IsZoomed};

    let Ok(hwnd) = window.hwnd() else { return };
    let hwnd = HWND(hwnd.0 as *mut std::ffi::c_void);

    unsafe {
        let pref = if IsZoomed(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
            DWMWCP_DONOTROUND
        } else {
            DWMWCP_ROUND
        };
        // Native Windows 11 smooth anti-aliased rounded corners (silently ignored on Win10)
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_WINDOW_CORNER_PREFERENCE,
            &pref as *const _ as *const std::ffi::c_void,
            std::mem::size_of_val(&pref) as u32,
        );
    }
}

#[tauri::command]
fn hide_window(app: AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let w = win.clone();
        let _ = win.run_on_main_thread(move || {
            if let Ok(hwnd) = w.hwnd() {
                use windows::Win32::Foundation::HWND;
                use windows::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_HIDE};
                unsafe {
                    let _ = ShowWindow(HWND(hwnd.0 as *mut std::ffi::c_void), SW_HIDE);
                }
            } else {
                let _ = w.hide();
            }
        });
    }
}

#[tauri::command]
fn minimize_window(app: AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let w = win.clone();
        let _ = win.run_on_main_thread(move || {
            if let Ok(hwnd) = w.hwnd() {
                use windows::Win32::Foundation::HWND;
                use windows::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_MINIMIZE};
                unsafe {
                    let _ = ShowWindow(HWND(hwnd.0 as *mut std::ffi::c_void), SW_MINIMIZE);
                }
            }
        });
    }
}

#[tauri::command]
fn toggle_maximize_window(app: AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let w = win.clone();
        let _ = win.run_on_main_thread(move || {
            if let Ok(hwnd) = w.hwnd() {
                use windows::Win32::Foundation::HWND;
                use windows::Win32::UI::WindowsAndMessaging::{
                    IsZoomed, ShowWindow, SW_MAXIMIZE, SW_RESTORE,
                };
                let h = HWND(hwnd.0 as *mut std::ffi::c_void);
                unsafe {
                    let zoomed = IsZoomed(h).as_bool();
                    let _ = ShowWindow(h, if zoomed { SW_RESTORE } else { SW_MAXIMIZE });
                }
                apply_rounded_region(&w);
            }
        });
    }
}

#[tauri::command]
fn quit_app(app: AppHandle) {
    app.exit(0);
}

/// Enables or disables the Alt+E summon hotkey without restarting.
#[tauri::command]
fn set_global_hotkey(app: AppHandle, enabled: bool) -> Result<bool, String> {
    let shortcut = Shortcut::new(Some(Modifiers::ALT), Code::KeyE);
    let result = if enabled {
        app.global_shortcut().register(shortcut)
    } else {
        app.global_shortcut().unregister(shortcut)
    };
    match result {
        Ok(()) => Ok(enabled),
        Err(e) => Err(format!("切换全局热键失败: {e}")),
    }
}

/// Reads settings.json directly so the native close handler respects the tray preference.
fn close_to_tray_enabled() -> bool {
    let Some(base) = dirs::config_dir() else { return true };
    let path = base.join("TabFiler").join("settings.json");
    let Ok(raw) = std::fs::read_to_string(path) else { return true };
    let Ok(value) = serde_json::from_str::<serde_json::Value>(&raw) else { return true };
    value.get("closeToTray").and_then(|v| v.as_bool()).unwrap_or(true)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let shortcut = Shortcut::new(Some(Modifiers::ALT), Code::KeyE);

    tauri::Builder::default()
        .manage(watcher::WatchState::default())
        .manage(fs_ops::TransferState::default())
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(win) = app.get_webview_window("main") {
                let w = win.clone();
                let _ = win.run_on_main_thread(move || {
                    if let Ok(hwnd) = w.hwnd() {
                        use windows::Win32::Foundation::HWND;
                        use windows::Win32::UI::WindowsAndMessaging::{
                            BringWindowToTop, IsIconic, SetForegroundWindow, ShowWindow,
                            SW_RESTORE, SW_SHOW,
                        };
                        let h = HWND(hwnd.0 as *mut std::ffi::c_void);
                        unsafe {
                            let _ = ShowWindow(h, if IsIconic(h).as_bool() { SW_RESTORE } else { SW_SHOW });
                            let _ = BringWindowToTop(h);
                            let _ = SetForegroundWindow(h);
                        }
                    } else {
                        let _ = w.show();
                        let _ = w.unminimize();
                        let _ = w.set_focus();
                    }
                });
            }
        }))
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(move |app, sc, event| {
                    if sc == &shortcut && event.state() == ShortcutState::Pressed {
                        toggle_main_window(app);
                    }
                })
                .build(),
        )
        .setup(move |app| {
            // Register Alt+E global hotkey (ignore error if another app occupies it)
            let _ = app.global_shortcut().register(shortcut);

            // Clip native window corners cleanly (eliminates white corners on Win10/11)
            if let Some(win) = app.get_webview_window("main") {
                apply_rounded_region(&win);

                // Only hide to tray when launched with --minimized (e.g. Windows autostart).
                // Manual double-click should ALWAYS show the main window immediately.
                let arg_minimized = std::env::args().any(|a| a == "--minimized");
                if arg_minimized {
                    let _ = win.hide();
                }
            }

            // Build minimal tray menu
            let show_item = MenuItem::with_id(app, "show", "显示 / 隐藏 (Alt+E)", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "彻底退出 QuickTab", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show_item, &quit_item])?;

            if let Some(icon) = app.default_window_icon().cloned() {
                let _ = TrayIconBuilder::new()
                    .icon(icon)
                    .tooltip("QuickTab (Alt+E 唤出)")
                    .menu(&menu)
                    .show_menu_on_left_click(false)
                    .on_menu_event(|app, event| match event.id.as_ref() {
                        "show" => toggle_main_window(app),
                        "quit" => app.exit(0),
                        _ => {}
                    })
                    .on_tray_icon_event(|tray, event| {
                        if let TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Up,
                            ..
                        } = event
                        {
                            toggle_main_window(tray.app_handle());
                        }
                    })
                    .build(app)?;
            }

            Ok(())
        })
        .on_window_event(|window, event| match event {
            WindowEvent::CloseRequested { api, .. } => {
                if window.label() == "main" && !close_to_tray_enabled() {
                    window.app_handle().exit(0);
                    return;
                }
                // Hide to tray instead of quitting so Alt+E is instant
                api.prevent_close();
                let _ = window.hide();
            }
            WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. } => {
                if let Some(ww) = window.get_webview_window("main") {
                    apply_rounded_region(&ww);
                }
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            file_tools::batch_rename,
            file_tools::allow_preview,
            file_tools::thumbnail_source,
            file_tools::shell_thumbnail,
            fs_ops::list_dir,
            fs_ops::list_drives,
            fs_ops::get_known_folders,
            fs_ops::get_disk_free,
            fs_ops::open_path,
            fs_ops::reveal_in_explorer,
            fs_ops::open_terminal,
            fs_ops::open_in_vscode,
            fs_ops::create_dir,
            fs_ops::create_file,
            fs_ops::rename_entry,
            fs_ops::delete_entries,
            fs_ops::copy_or_move_entries,
            transfer::restore_move,
            fs_ops::copy_or_move_with_progress,
            fs_ops::cancel_transfer,
            fs_ops::pause_transfer,
            fs_ops::check_conflicts,
            fs_ops::open_with_path,
            fs_ops::get_entry_details,
            fs_ops::set_entry_attributes,
            fs_ops::read_text_preview,
            fs_ops::load_app_json,
            fs_ops::save_app_json,
            fs_ops::path_exists,
            fs_ops::search_files,
            fs_ops::get_folder_size,
            fs_ops::path_exists_any,
            fs_ops::write_text_file,
            fs_ops::power_action,
            fs_ops::find_duplicates,
            archive::archive_list,
            archive::archive_extract,
            archive::archive_create,
            archive::office_preview,
            watcher::watch_dir,
            watcher::unwatch_dir,
            win_shell::show_native_context_menu,
            win_shell::set_clipboard_files,
            win_shell::get_clipboard_files,
            win_shell::clear_clipboard_files,
            win_shell::open_recycle_bin,
            trash_ops::list_trash,
            trash_ops::restore_trash,
            trash_ops::purge_trash,
            trash_ops::restore_recent_trash,
            trash_ops::empty_trash,
            git_ops::get_git_status,
            git_ops::open_git_changes_terminal,
            everything::is_everything_running,
            get_autostart,
            set_autostart,
            hide_window,
            minimize_window,
            toggle_maximize_window,
            set_global_hotkey,
            quit_app
        ])
        .run(tauri::generate_context!())
        .expect("error while running QuickTab");
}
