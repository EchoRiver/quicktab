use crate::{models::OperationResult, transfer::rename};
use std::{
    collections::HashSet,
    fs,
    io::Read,
    path::{Path, PathBuf},
};
use tauri::Manager;

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Change {
    path: String,
    new_name: String,
}

fn apply_changes(changes: Vec<Change>) -> Result<OperationResult, String> {
    let mut destinations = HashSet::new();
    let mut sources = HashSet::new();
    let mut plan = Vec::new();
    let mut result = OperationResult::default();
    let mut root = None;
    for change in changes {
        crate::fs_ops::validate_entry_name(&change.new_name)?;
        let src = PathBuf::from(&change.path);
        let parent = src.parent().ok_or("无法重命名根目录")?;
        if !src.is_absolute() || root.get_or_insert_with(|| parent.to_owned()) != parent {
            return Err("请选择同一目录中的项目".into());
        }
        if !sources.insert(change.path.to_lowercase())
            || !destinations.insert(change.new_name.to_lowercase())
        {
            return Err(format!("重复的源或目标名称：{}", change.new_name));
        }
        fs::symlink_metadata(&src).map_err(|e| format!("{}：{e}", src.display()))?;
        let dst = parent.join(&change.new_name);
        if src == dst {
            result.skipped.push(change.path);
            continue;
        }
        if !src
            .file_name()
            .unwrap()
            .to_string_lossy()
            .eq_ignore_ascii_case(&change.new_name)
            && dst.try_exists().map_err(|e| e.to_string())?
        {
            return Err(format!("名称已占用：{}", change.new_name));
        }
        plan.push((src, dst));
    }
    // Never replace a target that appeared between validation and execution.
    for (src, dst) in plan {
        match rename(&src, &dst, false) {
            Ok(()) => {
                result.succeeded.push(src.display().to_string());
                result.created_paths.push(dst.display().to_string());
            }
            Err(e) => result.errors.push(format!("{}：{e}", src.display())),
        }
    }
    Ok(result)
}

#[tauri::command]
pub async fn batch_rename(changes: Vec<Change>) -> Result<OperationResult, String> {
    tauri::async_runtime::spawn_blocking(move || apply_changes(changes))
        .await
        .map_err(|e| e.to_string())?
}

fn media_path(path: &str, images_only: bool) -> Result<PathBuf, String> {
    let p = Path::new(path);
    if !p.is_absolute() || !p.is_file() {
        return Err("文件不可用".into());
    }
    let real = p.canonicalize().map_err(|e| e.to_string())?;
    let ext = real
        .extension()
        .unwrap_or_default()
        .to_string_lossy()
        .to_lowercase();
    if p.extension() != real.extension()
        || !(matches!(
            ext.as_str(),
            "png" | "jpg" | "jpeg" | "gif" | "webp" | "bmp" | "ico" | "svg"
        ) || (!images_only
            && matches!(
                ext.as_str(),
                "pdf"
                    | "mp4"
                    | "webm"
                    | "mov"
                    | "mkv"
                    | "avi"
                    | "mp3"
                    | "wav"
                    | "ogg"
                    | "m4a"
                    | "flac"
            )))
    {
        return Err("此格式无法作为媒体加载".into());
    }
    Ok(real)
}

#[tauri::command]
pub fn allow_preview(app: tauri::AppHandle, path: String) -> Result<(), String> {
    let real = media_path(&path, false)?;
    app.asset_protocol_scope()
        .allow_file(real)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn thumbnail_source(path: String) -> Result<tauri::ipc::Response, String> {
    tauri::async_runtime::spawn_blocking(move || {
        const LIMIT: u64 = 16 * 1024 * 1024;
        let file = fs::File::open(media_path(&path, true)?).map_err(|e| e.to_string())?;
        if file.metadata().map_err(|e| e.to_string())?.len() > LIMIT {
            return Err("图片过大".into());
        }
        let mut bytes = vec![];
        file.take(LIMIT + 1)
            .read_to_end(&mut bytes)
            .map_err(|e| e.to_string())?;
        if bytes.len() > LIMIT as usize {
            return Err("图片过大".into());
        }
        Ok(tauri::ipc::Response::new(bytes))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn batch_preflight_and_partial_results() {
        let temp = tempfile::tempdir().unwrap();
        let change = |src: &str, dst: &str| Change {
            path: temp.path().join(src).display().to_string(),
            new_name: dst.into(),
        };
        for name in ["a", "b", "occupied"] {
            fs::write(temp.path().join(name), name).unwrap();
        }
        for invalid in ["occupied", "X", "../outside", "con.txt", "bad.", "a:b"] {
            assert!(apply_changes(vec![change("a", "x"), change("b", invalid)]).is_err());
            assert!(temp.path().join("a").exists());
        }
        use std::os::windows::fs::OpenOptionsExt;
        let _lock = fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(temp.path().join("b"))
            .unwrap();
        let result = apply_changes(vec![change("a", "x"), change("b", "y")]).unwrap();
        assert_eq!(result.succeeded.len(), 1);
        assert_eq!(result.errors.len(), 1);
        assert_eq!(fs::read(temp.path().join("x")).unwrap(), b"a");
        assert!(temp.path().join("b").exists());
    }
    #[test]
    fn preview_restricts_extensions() {
        let t = tempfile::tempdir().unwrap();
        for (name, preview, thumb) in [
            ("img.png", true, true),
            ("doc.pdf", true, false),
            ("file.html", false, false),
            ("config.json", false, false),
        ] {
            let path = t.path().join(name);
            fs::write(&path, "").unwrap();
            assert_eq!(media_path(path.to_str().unwrap(), false).is_ok(), preview);
            assert_eq!(media_path(path.to_str().unwrap(), true).is_ok(), thumb);
        }
    }
}
