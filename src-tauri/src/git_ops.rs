use crate::models::GitStatusInfo;
use std::collections::HashMap;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;

const CREATE_NO_WINDOW: u32 = 0x08000000;
const CREATE_NEW_CONSOLE: u32 = 0x00000010;

fn status_priority(code: &str) -> u8 {
    match code {
        "!" => 6,
        "M" => 5,
        "D" => 4,
        "A" => 3,
        "R" => 2,
        "U" => 1,
        _ => 0,
    }
}

fn classify_xy(x: char, y: char) -> &'static str {
    if x == '?' && y == '?' {
        return "U";
    }
    if x == 'U' || y == 'U' || (x == 'A' && y == 'A') || (x == 'D' && y == 'D') {
        return "!";
    }
    if x == 'D' || y == 'D' {
        return "D";
    }
    if x == 'A' || y == 'A' {
        return "A";
    }
    if x == 'R' || y == 'R' {
        return "R";
    }
    "M"
}

fn parse_branch_header(header: &str) -> String {
    let raw = header.trim_start_matches("##").trim();
    if let Some(rest) = raw.strip_prefix("No commits yet on ") {
        return rest.split("...").next().unwrap_or(rest).trim().to_string();
    }
    if raw.starts_with("HEAD (no branch)") {
        return "HEAD".to_string();
    }
    raw.split("...")
        .next()
        .unwrap_or(raw)
        .split(' ')
        .next()
        .unwrap_or(raw)
        .trim()
        .to_string()
}

fn normalize_win(p: &str) -> String {
    p.replace('/', "\\").trim_end_matches('\\').to_string()
}

fn strip_git_quotes(raw: &str) -> String {
    let s = raw.trim();
    if s.len() >= 2 && s.starts_with('"') && s.ends_with('"') {
        s[1..s.len() - 1].replace("\\\"", "\"").replace("\\\\", "\\")
    } else {
        s.to_string()
    }
}

#[tauri::command]
pub async fn get_git_status(dir_path: String) -> Option<GitStatusInfo> {
    tauri::async_runtime::spawn_blocking(move || get_git_status_sync(&dir_path))
        .await
        .ok()
        .flatten()
}

fn find_git_root_fast(dir_path: &str) -> Option<String> {
    let mut cur = Path::new(dir_path);
    loop {
        if cur.join(".git").exists() {
            return Some(normalize_win(&cur.to_string_lossy()));
        }
        cur = cur.parent()?;
    }
}

fn get_git_status_sync(dir_path: &str) -> Option<GitStatusInfo> {
    if !Path::new(dir_path).is_dir() {
        return None;
    }

    // Pure-Rust upward `.git` lookup avoids spawning git.exe in non-repo folders
    let root = find_git_root_fast(dir_path)?;
    let root_key = root.to_lowercase();

    let status_out = Command::new("git")
        .args(["-C", &root, "status", "--porcelain=v1", "-b", "-unormal"])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .ok()?;
    if !status_out.status.success() {
        return None;
    }

    let stdout = String::from_utf8_lossy(&status_out.stdout);
    let mut branch = "HEAD".to_string();
    let mut dirty_count = 0usize;
    let mut statuses: HashMap<String, String> = HashMap::new();

    for line in stdout.lines() {
        if line.starts_with("##") {
            branch = parse_branch_header(line);
            continue;
        }
        if line.len() < 4 {
            continue;
        }
        let mut chars = line.chars();
        let x = chars.next().unwrap_or(' ');
        let y = chars.next().unwrap_or(' ');
        let code = classify_xy(x, y);
        let rel_part = &line[3..];
        let target_rel = if let Some((_, new_path)) = rel_part.split_once(" -> ") {
            strip_git_quotes(new_path)
        } else {
            strip_git_quotes(rel_part)
        };
        let target_rel = target_rel.trim_end_matches('/');
        if target_rel.is_empty() {
            continue;
        }

        dirty_count += 1;
        let abs = PathBuf::from(&root).join(target_rel.replace('/', "\\"));
        let abs_str = normalize_win(&abs.to_string_lossy());
        let key = abs_str.to_lowercase();
        let should_insert = statuses
            .get(&key)
            .map(|old| status_priority(code) > status_priority(old))
            .unwrap_or(true);
        if should_insert {
            statuses.insert(key, code.to_string());
        }

        // Propagate badge upward to ancestor folders inside the repo
        let mut cur = abs.parent();
        while let Some(parent) = cur {
            let p_str = normalize_win(&parent.to_string_lossy()).to_lowercase();
            if p_str == root_key || !p_str.starts_with(&root_key) {
                break;
            }
            let replace = statuses
                .get(&p_str)
                .map(|old| status_priority(code) > status_priority(old))
                .unwrap_or(true);
            if replace {
                statuses.insert(p_str, code.to_string());
            }
            cur = parent.parent();
        }
    }

    Some(GitStatusInfo {
        root,
        branch,
        dirty_count,
        statuses,
    })
}

#[tauri::command]
pub fn open_git_changes_terminal(repo_root: String, shell: Option<String>) -> Result<(), String> {
    let sh = shell.unwrap_or_else(|| "cmd".to_string());
    let mut cmd = match sh.as_str() {
        "powershell" => {
            let mut c = Command::new("powershell");
            c.args(["-NoExit", "-Command", "git status; git diff --stat"]);
            c
        }
        "wt" => {
            let mut c = Command::new("wt");
            c.args([
                "-d",
                &repo_root,
                "cmd",
                "/K",
                "git status && echo. && git diff --stat",
            ]);
            c
        }
        _ => {
            let mut c = Command::new("cmd");
            c.args(["/K", "git status && echo. && git diff --stat"]);
            c
        }
    };
    cmd.current_dir(&repo_root)
        .creation_flags(CREATE_NEW_CONSOLE)
        .spawn()
        .map_err(|e| format!("打开 Git 终端失败: {e}"))?;
    Ok(())
}
