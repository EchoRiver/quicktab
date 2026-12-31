use crate::fs_ops::TransferProgress;
use crate::models::{ConflictPolicy, OperationResult};
use std::os::windows::fs::MetadataExt;
use std::{
    fs, io,
    path::{Path, PathBuf},
    sync::atomic::{AtomicU8, Ordering},
    time::{Duration, Instant, SystemTime},
};
use windows::{
    core::HSTRING,
    Win32::{
        Foundation::{ERROR_NOT_SAME_DEVICE, HANDLE},
        Storage::FileSystem::{
            CopyFileExW, GetFileAttributesW, MoveFileExW, SetFileAttributesW,
            FILE_ATTRIBUTE_HIDDEN, FILE_ATTRIBUTE_REPARSE_POINT, FILE_FLAGS_AND_ATTRIBUTES,
            LPPROGRESS_ROUTINE_CALLBACK_REASON, MOVEFILE_REPLACE_EXISTING, MOVE_FILE_FLAGS,
        },
    },
};

/// Transfer job state shared with the UI: 0 = running, 1 = paused, 2 = cancelled.
pub const STATE_RUN: u8 = 0;
pub const STATE_PAUSED: u8 = 1;
pub const STATE_CANCELLED: u8 = 2;
pub type JobState = AtomicU8;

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

/// Marks staging directories as hidden so they never flash in the destination listing.
fn hide_path(path: &Path) {
    let wide = HSTRING::from(path);
    unsafe {
        let attrs = GetFileAttributesW(&wide);
        if attrs != u32::MAX {
            let _ = SetFileAttributesW(&wide, FILE_FLAGS_AND_ATTRIBUTES(attrs | FILE_ATTRIBUTE_HIDDEN.0));
        }
    }
}

struct Job<'a> {
    stop: &'a AtomicU8,
    progress: TransferProgress,
    emit: &'a mut dyn FnMut(TransferProgress),
    last: Instant,
    /// Bytes already finished in previous files of this job.
    base_bytes: u64,
}

impl Job<'_> {
    fn check(&mut self) -> io::Result<()> {
        loop {
            match self.stop.load(Ordering::Relaxed) {
                STATE_RUN => return Ok(()),
                STATE_PAUSED => {
                    if !self.progress.paused {
                        self.progress.paused = true;
                        self.report(true);
                    }
                    std::thread::sleep(Duration::from_millis(40));
                }
                _ => return Err(io::Error::new(io::ErrorKind::Interrupted, "已取消")),
            }
        }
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
    // Cooperative pause: block inside the callback until resumed or cancelled.
    loop {
        match job.stop.load(Ordering::Relaxed) {
            STATE_RUN => break,
            STATE_PAUSED => {
                job.progress.paused = true;
                job.report(true);
                std::thread::sleep(Duration::from_millis(40));
            }
            _ => return 1, // PROGRESS_CANCEL
        }
    }
    let resumed = job.progress.paused;
    job.progress.paused = false;
    job.progress.transferred_bytes = bytes as u64;
    job.progress.overall_bytes = job.base_bytes + bytes as u64;
    job.report(resumed);
    u32::from(job.stop.load(Ordering::Relaxed) == STATE_CANCELLED) // PROGRESS_CANCEL or PROGRESS_CONTINUE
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
fn scan(src: &Path, relative: &Path, entries: &mut Vec<Entry>, job: &mut Job) -> io::Result<()> {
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
        job.progress.overall_bytes = job.base_bytes;
        job.report(true);
        // COPY_FILE_FAIL_IF_EXISTS. Native copying also preserves file streams.
        let copied = unsafe {
            CopyFileExW(
                &HSTRING::from(from.as_path()),
                &HSTRING::from(to.as_path()),
                Some(on_copy),
                Some(std::ptr::from_mut(job).cast()),
                None,
                1,
            )
        }
        .map_err(win_error);
        job.check()?;
        if let Err(err) = copied {
            if job.stop.load(Ordering::Relaxed) == STATE_CANCELLED {
                return Err(io::Error::new(io::ErrorKind::Interrupted, "已取消"));
            }
            return Err(err);
        }
        job.base_bytes += e.before.len;
        job.progress.overall_bytes = job.base_bytes;
        job.progress.transferred_bytes = e.before.len;
        job.report(false);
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
    hide_path(tmp.path());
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

/// Sum of file sizes below a path (journals/reparse points skipped). Used for progress totals.
pub fn measure_path(path: &Path) -> u64 {
    let Ok(meta) = fs::symlink_metadata(path) else {
        return 0;
    };
    if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT.0 != 0 {
        return 0;
    }
    if !meta.is_dir() {
        return meta.len();
    }
    let mut total = 0u64;
    if let Ok(rd) = fs::read_dir(path) {
        for child in rd.flatten() {
            total = total.saturating_add(measure_path(&child.path()));
        }
    }
    total
}

enum Outcome {
    Skipped,
    Created(PathBuf),
    Merged,
}

fn merge_dirs(src: &Path, dst: &Path, policy: &ConflictPolicy, job: &mut Job) -> io::Result<()> {
    for child in fs::read_dir(src)? {
        let child = child?;
        let name = child.file_name();
        let target = dst.join(&name);
        match transfer(&child.path(), &target, policy, job)? {
            Outcome::Skipped => {}
            _ => {}
        }
    }
    if job.progress.is_move {
        fs::remove_dir(src)?;
    }
    Ok(())
}

fn transfer(
    src: &Path,
    dst: &Path,
    policy: &ConflictPolicy,
    job: &mut Job,
) -> io::Result<Outcome> {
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
            return Ok(Outcome::Skipped);
        }
        match policy {
            ConflictPolicy::Skip => return Ok(Outcome::Skipped),
            ConflictPolicy::Overwrite => {
                if same {
                    return Ok(Outcome::Skipped);
                }
                if source.dir && stamp(dst)?.dir {
                    // Merge folders in place; every colliding child follows the same policy.
                    job.check()?;
                    merge_dirs(src, dst, policy, job)?;
                    return Ok(Outcome::Merged);
                }
                if source.dir || stamp(dst)?.dir {
                    return Err(io::Error::other("无法用文件覆盖文件夹或用文件夹覆盖文件"));
                }
                replace = true;
            }
            ConflictPolicy::Rename => {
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
        // Measure before renaming: the source path no longer exists afterwards.
        let moved_bytes = if source.dir { measure_path(src) } else { source.len };
        match rename(src, &target, replace) {
            Ok(()) => {
                // Same-volume move has no byte stream to report; advance overall progress now.
                job.base_bytes += moved_bytes;
                job.progress.overall_bytes = job.base_bytes;
                job.report(false);
                return Ok(Outcome::Created(target));
            }
            Err(e) if e.raw_os_error() == Some(ERROR_NOT_SAME_DEVICE.0 as i32) => {}
            Err(e) => return Err(e),
        }
    }
    staged_transfer(src, &target, replace, job)?;
    Ok(Outcome::Created(target))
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
        paused: false,
        overall_bytes: 0,
        overall_total: 0,
    }
}

pub fn run(
    sources: Vec<String>,
    dest_dir: String,
    is_move: bool,
    policy: ConflictPolicy,
    stop: &JobState,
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
        base_bytes: 0,
    };
    // Measure the whole job up front so the UI can show real overall progress.
    let mut overall = 0u64;
    for s in &sources {
        overall = overall.saturating_add(measure_path(Path::new(s)));
    }
    job.progress.overall_total = overall;

    let mut result = OperationResult::default();
    for s in sources {
        if stop.load(Ordering::Relaxed) == STATE_CANCELLED {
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
            Ok(Outcome::Created(target)) => {
                result
                    .created_paths
                    .push(target.to_string_lossy().into_owned());
                result.succeeded.push(s);
            }
            Ok(Outcome::Merged) => {
                result.merged.push(s);
            }
            Ok(Outcome::Skipped) => result.skipped.push(s),
            Err(e) => {
                if stop.load(Ordering::Relaxed) == STATE_CANCELLED {
                    result.cancelled = true;
                    if e.kind() == io::ErrorKind::Interrupted || e.raw_os_error() == Some(1235) {
                        break;
                    }
                }
                result.errors.push(format!("{s}：{e}"));
                result.failed_paths.push(s);
            }
        }
        job.progress.done_count += 1;
    }
    job.progress.finished = true;
    job.progress.paused = false;
    job.progress.cancelled = result.cancelled;
    job.report(true);
    Ok(result)
}

#[tauri::command]
pub async fn restore_move(current: String, original: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let stop = JobState::new(STATE_RUN);
        let mut job = Job {
            stop: &stop,
            progress: progress(1, true),
            emit: &mut |_| {},
            last: Instant::now(),
            base_bytes: 0,
        };
        match transfer(
            Path::new(&current),
            Path::new(&original),
            &ConflictPolicy::Skip,
            &mut job,
        )
        .map_err(|e| e.to_string())?
        {
            Outcome::Created(_) => Ok(()),
            _ => Err("原路径已被占用".to_string()),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::windows::fs::OpenOptionsExt;
    use tempfile::tempdir;

    fn job<'a>(stop: &'a JobState, emit: &'a mut dyn FnMut(TransferProgress)) -> Job<'a> {
        Job {
            stop,
            progress: progress(1, true),
            emit,
            last: Instant::now() - Duration::from_secs(1),
            base_bytes: 0,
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
        assert!(matches!(
            transfer(
                &src,
                &dst,
                &ConflictPolicy::Rename,
                &mut job(&JobState::new(STATE_RUN), &mut |_| {}),
            )
            .unwrap(),
            Outcome::Created(_)
        ));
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
        let stop = JobState::new(STATE_RUN);
        let result = staged_transfer(
            &src,
            &dst,
            true,
            &mut job(&stop, &mut |_| stop.store(STATE_CANCELLED, Ordering::Relaxed)),
        );
        assert_eq!(stop.load(Ordering::Relaxed), STATE_CANCELLED);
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
            &mut job(&JobState::new(STATE_RUN), &mut |_| {})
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
            &mut job(&JobState::new(STATE_RUN), &mut |_| {}),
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
    fn existing_directory_is_merged_only_with_overwrite() {
        let dir = tempdir().unwrap();
        let a = dir.path().join("a");
        let b = dir.path().join("b");
        fs::create_dir_all(a.join("sub")).unwrap();
        fs::create_dir(&b).unwrap();
        fs::write(b.join("keep.txt"), b"old").unwrap();
        fs::write(a.join("keep.txt"), b"new").unwrap();
        fs::write(a.join("new.txt"), b"new").unwrap();
        fs::write(a.join("sub").join("deep.txt"), b"deep").unwrap();
        // Overwrite folders merge dirs and replace colliding files in place.
        let stop = JobState::new(STATE_RUN);
        let mut ignore = |_| {};
        let mut j = job(&stop, &mut ignore);
        j.progress.is_move = false;
        let outcome = transfer(&a, &b, &ConflictPolicy::Overwrite, &mut j).unwrap();
        assert!(matches!(outcome, Outcome::Merged));
        assert_eq!(fs::read(b.join("keep.txt")).unwrap(), b"new");
        assert!(b.join("new.txt").exists());
        assert_eq!(fs::read(b.join("sub").join("deep.txt")).unwrap(), b"deep");
        assert!(a.exists(), "copy keeps source");
    }

    #[test]
    fn collision_undo_restores_original_name_and_refuses_overwrite() {
        let dir = tempdir().unwrap();
        let a = dir.path().join("old.txt");
        let b = dir.path().join("old (1).txt");
        fs::write(&a, b"existing").unwrap();
        fs::write(&b, b"moved").unwrap();
        let stop = JobState::new(STATE_RUN);
        let mut ignore = |_| {};
        let mut j = job(&stop, &mut ignore);
        assert!(matches!(
            transfer(&b, &a, &ConflictPolicy::Skip, &mut j).unwrap(),
            Outcome::Skipped
        ));
        assert_eq!(fs::read(&a).unwrap(), b"existing");
        fs::remove_file(&a).unwrap();
        assert!(matches!(
            transfer(&b, &a, &ConflictPolicy::Skip, &mut j).unwrap(),
            Outcome::Created(_)
        ));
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
            &JobState::new(STATE_RUN),
            |p| events.push(p),
        )
        .unwrap();
        assert_eq!(res.errors.len(), 1);
        assert_eq!(res.failed_paths.len(), 1);
        assert_eq!(res.succeeded, [valid]);
        assert_eq!(res.created_paths, [dest.join("one").display().to_string()]);
        assert!(events.last().unwrap().finished);
        assert_eq!(events.last().unwrap().overall_total, 2);
    }

    #[test]
    fn pause_flag_blocks_copy_until_resumed() {
        let dir = tempdir().unwrap();
        let src = dir.path().join("big.bin");
        let dst = dir.path().join("out.bin");
        fs::write(&src, vec![7u8; 4 * 1024 * 1024]).unwrap();
        let stop = std::sync::Arc::new(JobState::new(STATE_PAUSED));
        let s2 = stop.clone();
        let dst_copy = dst.clone();
        let handle = std::thread::spawn(move || {
            let mut events = vec![];
            let res = staged_transfer(&src, &dst_copy, false, &mut job(&s2, &mut |p| events.push(p)));
            (res, events)
        });
        std::thread::sleep(Duration::from_millis(150));
        assert!(!dst.exists());
        stop.store(STATE_RUN, Ordering::Relaxed);
        let (result, events) = handle.join().unwrap();
        result.unwrap();
        assert!(dst.exists());
        assert!(events.iter().any(|p| p.paused), "pause state should be emitted");
    }
}
