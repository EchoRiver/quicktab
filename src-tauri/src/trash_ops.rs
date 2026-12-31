use serde::Serialize;
use std::collections::HashSet;
use std::path::Path;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashEntry {
    pub id: String,
    pub name: String,
    pub original_parent: String,
    pub original_path: String,
    pub deleted_ms: i64,
    pub is_dir: bool,
}

#[tauri::command]
pub async fn list_trash() -> Result<Vec<TrashEntry>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let mut items = trash::os_limited::list().map_err(|e| format!("读取回收站失败: {e}"))?;
        items.sort_by(|a, b| b.time_deleted.cmp(&a.time_deleted));

        let entries = items
            .into_iter()
            .map(|item| {
                let id = item.id.to_string_lossy().to_string();
                let name = item.name.to_string_lossy().to_string();
                let original_parent = item.original_parent.to_string_lossy().to_string();
                let original_path = item.original_path().to_string_lossy().to_string();
                let is_dir = Path::new(&id).is_dir();
                TrashEntry {
                    id,
                    name,
                    original_parent,
                    original_path,
                    deleted_ms: item.time_deleted * 1000,
                    is_dir,
                }
            })
            .collect();

        Ok(entries)
    })
    .await
    .map_err(|e| format!("任务执行失败: {e}"))?
}

#[tauri::command]
pub async fn restore_trash(ids: Vec<String>) -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let id_set: HashSet<String> = ids.into_iter().collect();
        if id_set.is_empty() {
            return Ok(0);
        }
        let items = trash::os_limited::list().map_err(|e| format!("读取回收站失败: {e}"))?;
        let matched: Vec<_> = items
            .into_iter()
            .filter(|it| id_set.contains(&it.id.to_string_lossy().to_string()))
            .collect();
        let count = matched.len();
        if count > 0 {
            trash::os_limited::restore_all(matched)
                .map_err(|e| format!("还原失败: {e}"))?;
        }
        Ok(count)
    })
    .await
    .map_err(|e| format!("任务执行失败: {e}"))?
}

/// Undo helper: restores the most recent recycle-bin entry for each original path.
#[tauri::command]
pub async fn restore_recent_trash(original_paths: Vec<String>) -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if original_paths.is_empty() {
            return Ok(0);
        }
        let wanted: HashSet<String> = original_paths
            .iter()
            .map(|p| p.trim_end_matches(['\\', '/']).to_lowercase())
            .collect();
        let mut items = trash::os_limited::list().map_err(|e| format!("读取回收站失败: {e}"))?;
        // Newest first, take at most one entry per original path.
        items.sort_by(|a, b| b.time_deleted.cmp(&a.time_deleted));
        let mut picked: Vec<trash::TrashItem> = Vec::new();
        let mut seen: HashSet<String> = HashSet::new();
        for item in items {
            let key = item
                .original_path()
                .to_string_lossy()
                .trim_end_matches(['\\', '/'])
                .to_lowercase();
            if wanted.contains(&key) && seen.insert(key) {
                picked.push(item);
            }
        }
        let count = picked.len();
        if count > 0 {
            trash::os_limited::restore_all(picked).map_err(|e| format!("还原失败: {e}"))?;
        }
        Ok(count)
    })
    .await
    .map_err(|e| format!("任务执行失败: {e}"))?
}

#[tauri::command]
pub async fn purge_trash(ids: Vec<String>) -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let id_set: HashSet<String> = ids.into_iter().collect();
        if id_set.is_empty() {
            return Ok(0);
        }
        let items = trash::os_limited::list().map_err(|e| format!("读取回收站失败: {e}"))?;
        let matched: Vec<_> = items
            .into_iter()
            .filter(|it| id_set.contains(&it.id.to_string_lossy().to_string()))
            .collect();
        let count = matched.len();
        if count > 0 {
            trash::os_limited::purge_all(matched)
                .map_err(|e| format!("彻底删除失败: {e}"))?;
        }
        Ok(count)
    })
    .await
    .map_err(|e| format!("任务执行失败: {e}"))?
}

#[tauri::command]
pub async fn empty_trash() -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let items = trash::os_limited::list().map_err(|e| format!("读取回收站失败: {e}"))?;
        let count = items.len();
        if count > 0 {
            trash::os_limited::purge_all(items)
                .map_err(|e| format!("清空回收站失败: {e}"))?;
        }
        Ok(count)
    })
    .await
    .map_err(|e| format!("任务执行失败: {e}"))?
}
