use crate::fs_ops::TransferProgress;
use crate::models::{ConflictPolicy, OperationResult};
use std::os::windows::fs::MetadataExt;
use std::{
    fs, io,
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
    time::{Instant, SystemTime},
};
use windows::{
    core::HSTRING,
    Win32::{
        Foundation::{ERROR_NOT_SAME_DEVICE, HANDLE},
        Storage::FileSystem::{
            CopyFileExW, MoveFileExW, FILE_ATTRIBUTE_REPARSE_POINT,
            LPPROGRESS_ROUTINE_CALLBACK_REASON, MOVEFILE_REPLACE_EXISTING, MOVE_FILE_FLAGS,
        },
    },
};

// windows-rs wraps Win32 codes in HRESULT_FROM_WIN32. std::io expects the raw code.
fn win_error(error: windows::core::Error) -> io::Error {
    let code = error.code().0 as u32;
    if code >> 16 == 0x8007 {
        io::Error::from_raw_os_error((code & 0xffff) as i32)
    } else {
        io::Error::other(error.to_string())
    }
}

pub(crate) fn rename(src: &Path, dst: &Path, replace: bool) -> io::Result<()> {
    let flags = if replace {
        MOVEFILE_REPLACE_EXISTING
    } else {
        MOVE_FILE_FLAGS(0)
    };
    // Do not allow implicit cross-volume copies or replacing a newly arrived file.
    unsafe { MoveFileExW(&HSTRING::from(src), &HSTRING::from(dst), flags) }.map_err(win_error)
}

struct Job<'a> {
    stop: &'a AtomicBool,
    progress: TransferProgress,
    emit: &'a mut dyn FnMut(TransferProgress),
    last: Instant,
}

impl Job<'_> {
    fn check(&self) -> io::Result<()> {
        if self.stop.load(Ordering::Relaxed) {
            return Err(io::Error::new(io::ErrorKind::Interrupted, "已取消"));
        }
        Ok(())
    }
    fn report(&mut self, force: bool) {
        if force || self.last.elapsed().as_millis() >= 80 {
            self.last = Instant::now();
            (self.emit)(self.progress.clone());
        }
    }
}

unsafe extern "system" fn on_copy(
    _: i64,
    bytes: i64,
    _: i64,
    _: i64,
    _: u32,
    _: LPPROGRESS_ROUTINE_CALLBACK_REASON,
    _: HANDLE,
    _: HANDLE,
    data: *const std::ffi::c_void,
) -> u32 {
    // CopyFileExW calls this synchronously while the job is alive.
    let job = unsafe { &mut *(data as *mut Job<'_>) };
    job.progress.transferred_bytes = bytes as u64;
    job.report(false);
    u32::from(job.stop.load(Ordering::Relaxed)) // PROGRESS_CANCEL or PROGRESS_CONTINUE
}

#[derive(PartialEq, Debug)]
struct Stamp {
    dir: bool,
    len: u64,
    modified: SystemTime,
    created: SystemTime,
}
fn stamp(p: &Path) -> io::Result<Stamp> {
    let m = fs::symlink_metadata(p)?;
    if m.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT.0 != 0 {
        return Err(io::Error::other(format!(
            "无法安全复制链接或重解析点：{}",
            p.display()
        )));
    }
    Ok(Stamp {
        dir: m.is_dir(),
        len: m.len(),
        modified: m.modified()?,
        created: m.created()?,
    })
}

struct Entry {
    relative: PathBuf,
    before: Stamp,
}
fn scan(src: &Path, relative: &Path, entries: &mut Vec<Entry>, job: &Job) -> io::Result<()> {
    job.check()?;
    let here = if relative.as_os_str().is_empty() {
        src.to_owned()
    } else {
        src.join(relative)
    };
    let before = stamp(&here)?;
    if before.dir {
        for child in fs::read_dir(&here)? {
            let child = child?;
            scan(src, &relative.join(child.file_name()), entries, job)?;
        }
    }
    entries.push(Entry {
        relative: relative.to_owned(),
        before,
    });
    Ok(())
}

fn at(root: &Path, e: &Entry) -> PathBuf {
    if e.relative.as_os_str().is_empty() {
        root.to_owned()
    } else {
        root.join(&e.relative)
    }
}
fn unchanged(src: &Path, e: &Entry) -> io::Result<()> {
    if stamp(src)? != e.before {
        return Err(io::Error::other(format!(
            "传输时源已变化：{}",
            src.display()
        )));
    }
    Ok(())
}

fn stage(src: &Path, dst: &Path, entries: &[Entry], job: &mut Job) -> io::Result<()> {
    for e in entries.iter().rev() {
        job.check()?;
        let from = at(src, e);
        let to = at(dst, e);
        unchanged(&from, e)?;
        if e.before.dir {
            fs::create_dir(&to)?;
            continue;
        }
        job.progress.current_file = from
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned();
        job.progress.transferred_bytes = 0;
        job.progress.total_bytes = e.before.len;
        // COPY_FILE_FAIL_IF_EXISTS. Native copying also preserves file streams.
        unsafe {
            CopyFileExW(
                &HSTRING::from(from.as_path()),
                &HSTRING::from(to.as_path()),
                Some(on_copy),
                Some(std::ptr::from_mut(job).cast()),
                None,
                1,
            )
        }
        .map_err(win_error)?;
    }
    for e in entries {
        job.check()?;
        unchanged(&at(src, e), e)?;
        let copy = stamp(&at(dst, e))?;
        if copy.dir != e.before.dir || (!copy.dir && copy.len != e.before.len) {
            return Err(io::Error::other("目标文件大小或类型校验失败"));
        }
    }
    job.check()
}

fn cleanup_source(src: &Path, entries: &[Entry]) -> io::Result<()> {
    // Postorder, never recursively delete files that appeared during the copy.
    for e in entries {
        let path = at(src, e);
        if e.before.dir {
            fs::remove_dir(path)?;
        } else {
            unchanged(&path, e)?;
            fs::remove_file(path)?;
        }
    }
    Ok(())
}

fn staged_transfer(src: &Path, dst: &Path, replace: bool, job: &mut Job) -> io::Result<()> {
    let mut entries = Vec::new();
    scan(src, Path::new(""), &mut entries, job)?;
    let tmp = tempfile::Builder::new()
        .prefix(".quicktab-")
        .tempdir_in(dst.parent().unwrap())?;
    let staged = tmp.path().join("payload");
    let result = stage(src, &staged, &entries, job).and_then(|_| rename(&staged, dst, replace));
    let cleanup = tmp.close();
    if let Err(err) = cleanup {
        return Err(io::Error::other(format!(
            "临时目录清理失败，源已保留：{err}"
        )));
    }
    result?;
    if job.progress.is_move {
        cleanup_source(src, &entries).map_err(|e| {
            io::Error::other(format!("目标已保存到 {}，源清理未完成：{e}", dst.display()))
        })?;
    }
    Ok(())
}

fn transfer(
    src: &Path,
    dst: &Path,
    policy: &ConflictPolicy,
    job: &mut Job,
) -> io::Result<Option<PathBuf>> {
    job.check()?;
    let source = stamp(src)?;
    let parent = dst
        .parent()
        .ok_or_else(|| io::Error::other("无效目标路径"))?;
    let resolved = src.canonicalize()?;
    let dest_parent = parent.canonicalize()?;
    if source.dir && dest_parent.starts_with(&resolved) {
        return Err(io::Error::other("不能将文件夹复制或移动到自身或子目录"));
    }
    let mut target = dst.to_owned();
    let mut replace = false;
    if dst.try_exists()? {
        let same = dst.canonicalize()? == resolved;
        if same && job.progress.is_move {
            return Ok(None);
        }
        match policy {
            ConflictPolicy::Skip => return Ok(None),
            ConflictPolicy::Overwrite if !same => {
                if source.dir || stamp(dst)?.dir {
                    return Err(io::Error::other("不支持覆盖整个目录，请选择重命名"));
                }
                replace = true;
            }
            _ => {
                let stem = dst.file_stem().unwrap().to_string_lossy();
                let ext = dst
                    .extension()
                    .map(|x| format!(".{}", x.to_string_lossy()))
                    .unwrap_or_default();
                for i in 1..=10000 {
                    job.check()?;
                    target = parent.join(format!("{stem} ({i}){ext}"));
                    if !target.try_exists()? {
                        break;
                    }
                    if i == 10000 {
                        return Err(io::Error::other("找不到可用的目标名称"));
                    }
                }
            }
        }
    }
    if job.progress.is_move {
        match rename(src, &target, replace) {
            Ok(()) => return Ok(Some(target)),
            Err(e) if e.raw_os_error() == Some(ERROR_NOT_SAME_DEVICE.0 as i32) => {}
            Err(e) => return Err(e),
        }
    }
    staged_transfer(src, &target, replace, job)?;
    Ok(Some(target))
}

fn progress(count: usize, is_move: bool) -> TransferProgress {
    TransferProgress {
        job_id: String::new(),
        current_file: String::new(),
        transferred_bytes: 0,
        total_bytes: 0,
        done_count: 0,
        total_count: count,
        is_move,
        finished: false,
        cancelled: false,
    }
}

pub fn run(
    sources: Vec<String>,
    dest_dir: String,
    is_move: bool,
    policy: ConflictPolicy,
    stop: &AtomicBool,
    mut emit: impl FnMut(TransferProgress),
) -> Result<OperationResult, String> {
    let dir = Path::new(&dest_dir);
    if !dir.is_dir() {
        return Err("目标目录不存在".into());
    }
    let mut job = Job {
        stop,
        progress: progress(sources.len(), is_move),
        emit: &mut emit,
        last: Instant::now(),
    };
    let mut result = OperationResult::default();
    for s in sources {
        if stop.load(Ordering::Relaxed) {
            result.cancelled = true;
            break;
        }
        let src = Path::new(&s);
        job.progress.current_file = s.clone();
        job.progress.total_bytes = 0;
        job.progress.transferred_bytes = 0;
        job.report(true);
        let outcome = src
            .file_name()
            .ok_or_else(|| io::Error::other("无法操作根目录"))
            .and_then(|name| transfer(src, &dir.join(name), &policy, &mut job));
        match outcome {
            Ok(Some(target)) => {
                result
                    .created_paths
                    .push(target.to_string_lossy().into_owned());
                result.succeeded.push(s);
            }
            Ok(None) => result.skipped.push(s),
            Err(e) => {
                if stop.load(Ordering::Relaxed) {
                    result.cancelled = true;
                    if e.kind() == io::ErrorKind::Interrupted || e.raw_os_error() == Some(1235) {
                        break;
                    }
                }
                result.errors.push(format!("{s}：{e}"));
            }
        }
        job.progress.done_count += 1;
    }
    job.progress.finished = true;
    job.progress.cancelled = result.cancelled;
    job.report(true);
    Ok(result)
}

#[tauri::command]
pub async fn restore_move(current: String, original: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut job = Job {
            stop: &AtomicBool::new(false),
            progress: progress(1, true),
            emit: &mut |_| {},
            last: Instant::now(),
        };
        transfer(
            Path::new(&current),
            Path::new(&original),
            &ConflictPolicy::Skip,
            &mut job,
        )
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "原路径已被占用".to_string())?;
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::windows::fs::OpenOptionsExt;
    use tempfile::tempdir;

    fn job<'a>(stop: &'a AtomicBool, emit: &'a mut dyn FnMut(TransferProgress)) -> Job<'a> {
        Job {
            stop,
            progress: progress(1, true),
            emit,
            last: Instant::now() - std::time::Duration::from_secs(1),
        }
    }

    #[test]
    fn move_nested_tree_between_temp_and_workspace() {
        let source = tempdir().unwrap();
        let dest = tempfile::tempdir_in(std::env::current_dir().unwrap()).unwrap();
        let src = source.path().join("目录🌱");
        fs::create_dir_all(src.join("empty")).unwrap();
        fs::write(src.join("中文.txt"), b"data").unwrap();
        let dst = dest.path().join("new");
        transfer(
            &src,
            &dst,
            &ConflictPolicy::Rename,
            &mut job(&AtomicBool::new(false), &mut |_| {}),
        )
        .unwrap();
        assert!(!src.exists());
        assert!(dst.join("empty").is_dir());
        assert_eq!(fs::read(dst.join("中文.txt")).unwrap(), b"data");
    }

    #[test]
    fn cancel_during_native_copy_preserves_both_files() {
        let dir = tempdir().unwrap();
        let src = dir.path().join("source");
        let dst = dir.path().join("old");
        fs::write(&src, vec![1; 1024 * 1024]).unwrap();
        fs::write(&dst, b"original").unwrap();
        let stop = AtomicBool::new(false);
        let result = staged_transfer(
            &src,
            &dst,
            true,
            &mut job(&stop, &mut |_| stop.store(true, Ordering::Relaxed)),
        );
        assert!(stop.load(Ordering::Relaxed));
        assert!(result.is_err());
        assert_eq!(fs::read(&dst).unwrap(), b"original");
        assert_eq!(fs::metadata(&src).unwrap().len(), 1024 * 1024);
        assert_eq!(dir.path().read_dir().unwrap().count(), 2);
    }

    #[test]
    fn locked_child_aborts_move_without_partial_destination() {
        let dir = tempdir().unwrap();
        let src = dir.path().join("tree");
        fs::create_dir(&src).unwrap();
        fs::write(src.join("ok"), b"ok").unwrap();
        let _lock = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .share_mode(0)
            .open(src.join("busy"))
            .unwrap();
        let dst = dir.path().join("dest");
        assert!(staged_transfer(
            &src,
            &dst,
            false,
            &mut job(&AtomicBool::new(false), &mut |_| {})
        )
        .is_err());
        assert!(!dst.exists());
        assert_eq!(src.read_dir().unwrap().count(), 2);
        assert_eq!(dir.path().read_dir().unwrap().count(), 1);
    }

    #[test]
    fn cleanup_never_removes_new_or_changed_files() {
        let dir = tempdir().unwrap();
        let src = dir.path().join("tree");
        fs::create_dir(&src).unwrap();
        fs::write(src.join("a"), b"old").unwrap();
        let mut entries = vec![];
        scan(
            &src,
            Path::new(""),
            &mut entries,
            &job(&AtomicBool::new(false), &mut |_| {}),
        )
        .unwrap();
        fs::write(src.join("b"), b"new").unwrap();
        fs::write(src.join("a"), b"edited").unwrap();
        assert!(cleanup_source(&src, &entries).is_err());
        assert_eq!(fs::read(src.join("a")).unwrap(), b"edited");
        assert!(cleanup_source(&src, &entries[1..]).is_err());
        assert_eq!(fs::read(src.join("b")).unwrap(), b"new");
    }

    #[test]
    fn existing_directory_is_never_replaced() {
        let dir = tempdir().unwrap();
        let a = dir.path().join("a");
        let b = dir.path().join("b");
        fs::create_dir(&a).unwrap();
        fs::create_dir(&b).unwrap();
        fs::write(b.join("keep"), b"old").unwrap();
        assert!(transfer(
            &a,
            &b,
            &ConflictPolicy::Overwrite,
            &mut job(&AtomicBool::new(false), &mut |_| {})
        )
        .is_err());
        assert!(a.exists() && b.join("keep").exists());
    }

    #[test]
    fn collision_undo_restores_original_name_and_refuses_overwrite() {
        let dir = tempdir().unwrap();
        let a = dir.path().join("old.txt");
        let b = dir.path().join("old (1).txt");
        fs::write(&a, b"existing").unwrap();
        fs::write(&b, b"moved").unwrap();
        let stop = AtomicBool::new(false);
        let mut ignore = |_| {};
        let mut j = job(&stop, &mut ignore);
        assert!(transfer(&b, &a, &ConflictPolicy::Skip, &mut j)
            .unwrap()
            .is_none());
        assert_eq!(fs::read(&a).unwrap(), b"existing");
        fs::remove_file(&a).unwrap();
        assert_eq!(
            transfer(&b, &a, &ConflictPolicy::Skip, &mut j).unwrap(),
            Some(a.clone())
        );
        assert_eq!(fs::read(&a).unwrap(), b"moved");
    }

    #[test]
    fn mixed_results_keep_created_paths_aligned() {
        let dir = tempdir().unwrap();
        let src = dir.path().join("one");
        let dest = dir.path().join("dest");
        fs::create_dir(&dest).unwrap();
        fs::write(&src, b"ok").unwrap();
        let valid = src.to_string_lossy().into_owned();
        let mut events = vec![];
        let res = run(
            vec![
                dir.path().join("missing").display().to_string(),
                valid.clone(),
            ],
            dest.display().to_string(),
            false,
            ConflictPolicy::Rename,
            &AtomicBool::new(false),
            |p| events.push(p),
        )
        .unwrap();
        assert_eq!(res.errors.len(), 1);
        assert_eq!(res.succeeded, [valid]);
        assert_eq!(res.created_paths, [dest.join("one").display().to_string()]);
        assert!(events.last().unwrap().finished);
    }
}
