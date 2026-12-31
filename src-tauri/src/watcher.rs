use notify::{Config, Event, RecommendedWatcher, RecursiveMode, Watcher};
use std::collections::HashMap;
use std::path::Path;
use std::sync::mpsc::{sync_channel, RecvTimeoutError};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, State};

#[derive(Default)]
pub struct WatchState {
    watchers: Mutex<HashMap<String, RecommendedWatcher>>,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct DirChangedPayload {
    pane_id: String,
    path: String,
}

#[tauri::command]
pub fn watch_dir(
    app: AppHandle,
    state: State<'_, WatchState>,
    pane_id: String,
    path: String,
) -> Result<(), String> {
    let mut map = state
        .watchers
        .lock()
        .map_err(|_| "监听器锁失败".to_string())?;
    map.remove(&pane_id);

    let dir_path = Path::new(&path);
    if !dir_path.is_dir() {
        return Ok(());
    }

    // One bounded queue per visible pane. Dropping the watcher disconnects its worker.
    let (tx, rx) = sync_channel(1);
    let payload = DirChangedPayload {
        pane_id: pane_id.clone(),
        path: path.clone(),
    };
    std::thread::Builder::new()
        .name("directory-refresh".into())
        .spawn(move || {
            while rx.recv().is_ok() {
                let start = std::time::Instant::now();
                loop {
                    match rx.recv_timeout(Duration::from_millis(180)) {
                        Ok(()) if start.elapsed() < Duration::from_secs(1) => continue,
                        Err(RecvTimeoutError::Disconnected) => return,
                        _ => break,
                    }
                }
                let _ = app.emit("dir-changed", payload.clone());
            }
        })
        .map_err(|e| e.to_string())?;
    let mut watcher = RecommendedWatcher::new(
        move |res: Result<Event, notify::Error>| {
            use notify::EventKind;
            if let Ok(event) = res {
                // Ignore our own transfer staging folders so they never flash in the list.
                let staging_only = !event.paths.is_empty()
                    && event.paths.iter().all(|p| {
                        p.file_name()
                            .map(|n| n.to_string_lossy().starts_with(".quicktab-"))
                            .unwrap_or(false)
                    });
                if staging_only {
                    return;
                }
                if matches!(
                    event.kind,
                    EventKind::Create(_) | EventKind::Remove(_) | EventKind::Modify(_)
                ) {
                    let _ = tx.try_send(());
                }
            }
        },
        Config::default(),
    )
    .map_err(|e| format!("创建目录监听失败: {e}"))?;

    watcher
        .watch(dir_path, RecursiveMode::NonRecursive)
        .map_err(|e| format!("监听目录失败: {e}"))?;

    map.insert(pane_id, watcher);
    Ok(())
}

#[tauri::command]
pub fn unwatch_dir(state: State<'_, WatchState>, pane_id: String) -> Result<(), String> {
    let mut map = state
        .watchers
        .lock()
        .map_err(|_| "监听器锁失败".to_string())?;
    map.remove(&pane_id);
    Ok(())
}
