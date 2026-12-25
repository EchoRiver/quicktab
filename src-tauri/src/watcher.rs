use notify::{Config, Event, RecommendedWatcher, RecursiveMode, Watcher};
use std::collections::HashMap;
use std::path::Path;
use std::sync::Mutex;
use std::time::{Duration, Instant};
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
    let mut map = state.watchers.lock().map_err(|_| "监听器锁失败".to_string())?;
    map.remove(&pane_id);

    let dir_path = Path::new(&path);
    if !dir_path.is_dir() {
        return Ok(());
    }

    let last_emit = Mutex::new(Instant::now() - Duration::from_secs(1));
    let pane_id_clone = pane_id.clone();
    let path_clone = path.clone();

    let mut watcher = RecommendedWatcher::new(
        move |res: Result<Event, notify::Error>| {
            if let Ok(event) = res {
                use notify::EventKind;
                let relevant = matches!(
                    event.kind,
                    EventKind::Create(_) | EventKind::Remove(_) | EventKind::Modify(_)
                );
                if relevant {
                    let should_emit = if let Ok(mut last) = last_emit.lock() {
                        if last.elapsed() >= Duration::from_millis(180) {
                            *last = Instant::now();
                            true
                        } else {
                            false
                        }
                    } else {
                        false
                    };
                    if should_emit {
                        let _ = app.emit(
                            "dir-changed",
                            DirChangedPayload {
                                pane_id: pane_id_clone.clone(),
                                path: path_clone.clone(),
                            },
                        );
                    }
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
    let mut map = state.watchers.lock().map_err(|_| "监听器锁失败".to_string())?;
    map.remove(&pane_id);
    Ok(())
}
