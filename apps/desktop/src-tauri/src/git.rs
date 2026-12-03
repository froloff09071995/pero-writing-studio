//! Синхронизация проекта через Git: только команды приложения, ни core, ни MCP-сервер в сеть не ходят.
//! Вызывается установленный в системе `git`; вход в GitHub/GitLab — через его менеджер учётных данных.

use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::{Command, Output};

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct GitStatus {
    installed: bool,
    repo: bool,
    branch: Option<String>,
    remote: Option<String>,
    changes: u32,
    ahead: u32,
    behind: u32,
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct GitSyncResult {
    committed: bool,
    pulled: bool,
    pushed: bool,
    /// Файлы, правленные и здесь, и на другом устройстве: оставлена здешняя версия,
    /// чужая лежит рядом копией «(conflicted copy git)» — её разбирает приложение.
    conflicts: Vec<String>,
}

fn project_root(root: &str) -> Result<PathBuf, String> {
    let p = PathBuf::from(root);
    if !p.is_absolute() || !p.join("project.json").is_file() {
        return Err("Папка не похожа на проект Пера".into());
    }
    Ok(p)
}

fn git(root: &Path, args: &[&str]) -> Result<Output, String> {
    let mut cmd = Command::new("git");
    cmd.current_dir(root)
        .args(["-c", "core.quotepath=false"])
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW: без мигающей консоли
    }
    cmd.output()
        .map_err(|e| format!("Не удалось запустить git: {e}"))
}

fn ok(root: &Path, args: &[&str]) -> Result<String, String> {
    let out = git(root, args)?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    } else {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        Err(if err.is_empty() {
            format!("git {} завершился с ошибкой", args.join(" "))
        } else {
            err
        })
    }
}

fn status_of(root: &Path) -> GitStatus {
    let mut st = GitStatus::default();
    let Ok(out) = git(root, &["--version"]) else {
        return st;
    };
    st.installed = out.status.success();
    if !st.installed {
        return st;
    }
    // Репозиторий должен начинаться в самой папке проекта, а не где-то выше.
    match ok(root, &["rev-parse", "--show-toplevel"]) {
        Ok(top) => {
            let same = std::fs::canonicalize(top.trim()).ok() == std::fs::canonicalize(root).ok();
            if !same {
                return st;
            }
        }
        Err(_) => return st,
    }
    st.repo = true;
    if let Ok(text) = ok(root, &["status", "--porcelain=v2", "--branch"]) {
        for line in text.lines() {
            if let Some(b) = line.strip_prefix("# branch.head ") {
                st.branch = Some(b.to_string());
            } else if let Some(ab) = line.strip_prefix("# branch.ab ") {
                for part in ab.split_whitespace() {
                    if let Some(n) = part.strip_prefix('+') {
                        st.ahead = n.parse().unwrap_or(0);
                    } else if let Some(n) = part.strip_prefix('-') {
                        st.behind = n.parse().unwrap_or(0);
                    }
                }
            } else if !line.starts_with('#') && !line.is_empty() {
                st.changes += 1;
            }
        }
    }
    st.remote = ok(root, &["remote", "get-url", "origin"])
        .ok()
        .map(|s| s.trim().to_string());
    st
}

#[tauri::command]
pub async fn git_status(root: String) -> Result<GitStatus, String> {
    let root = project_root(&root)?;
    Ok(status_of(&root))
}

#[tauri::command]
pub async fn git_init(root: String) -> Result<GitStatus, String> {
    let root = project_root(&root)?;
    ok(&root, &["init"])?;
    // Старые git создают master; ветку называем main, пока в ней нет коммитов.
    let _ = ok(&root, &["symbolic-ref", "HEAD", "refs/heads/main"]);
    Ok(status_of(&root))
}

fn valid_remote(url: &str) -> bool {
    let u = url.trim();
    !u.is_empty()
        && !u.starts_with('-')
        && !u.chars().any(|c| c.is_whitespace() || c.is_control())
        && (u.starts_with("https://") || u.starts_with("ssh://") || u.starts_with("git@"))
}

#[tauri::command]
pub async fn git_set_remote(root: String, url: String) -> Result<GitStatus, String> {
    let root = project_root(&root)?;
    let url = url.trim().to_string();
    if !valid_remote(&url) {
        return Err("Адрес репозитория должен начинаться с https://, ssh:// или git@".into());
    }
    if ok(&root, &["remote", "get-url", "origin"]).is_ok() {
        ok(&root, &["remote", "set-url", "origin", &url])?;
    } else {
        ok(&root, &["remote", "add", "origin", &url])?;
    }
    Ok(status_of(&root))
}

/// Коммит с именем автора из настроек git; если их нет — от имени «Перо».
fn commit(root: &Path, message: &str) -> Result<(), String> {
    let has_identity = ok(root, &["config", "user.email"])
        .map(|s| !s.trim().is_empty())
        .unwrap_or(false);
    let mut args: Vec<&str> = Vec::new();
    if !has_identity {
        args.extend(["-c", "user.name=Перо", "-c", "user.email=pero@localhost"]);
    }
    args.extend(["commit", "--no-verify", "-q", "-m", message]);
    ok(root, &args).map(|_| ())
}

fn conflict_copy_name(path: &str) -> String {
    let (dir, name) = match path.rfind('/') {
        Some(i) => (&path[..=i], &path[i + 1..]),
        None => ("", path),
    };
    let (stem, ext) = match name.rfind('.') {
        Some(i) if i > 0 => (&name[..i], &name[i..]),
        _ => (name, ""),
    };
    format!("{dir}{stem} (conflicted copy git){ext}")
}

fn stage_blob(root: &Path, stage: u8, path: &str) -> Option<Vec<u8>> {
    let spec = format!(":{stage}:{path}");
    git(root, &["show", &spec])
        .ok()
        .filter(|o| o.status.success())
        .map(|o| o.stdout)
}

/// Слияние с конфликтами: здешняя версия остаётся на месте, чужая — копией рядом.
fn keep_both(root: &Path) -> Result<Vec<String>, String> {
    let list = ok(root, &["diff", "--name-only", "--diff-filter=U", "-z"])?;
    let files: Vec<String> = list
        .split('\0')
        .filter(|s| !s.is_empty())
        .map(String::from)
        .collect();
    for f in &files {
        let target = root.join(f);
        let ours = stage_blob(root, 2, f);
        let theirs = stage_blob(root, 3, f);
        match (&ours, &theirs) {
            (Some(o), Some(t)) => {
                std::fs::write(&target, o).map_err(|e| e.to_string())?;
                std::fs::write(root.join(conflict_copy_name(f)), t).map_err(|e| e.to_string())?;
            }
            (None, Some(t)) => std::fs::write(&target, t).map_err(|e| e.to_string())?,
            (Some(o), None) => std::fs::write(&target, o).map_err(|e| e.to_string())?,
            (None, None) => {}
        }
    }
    ok(root, &["add", "-A"])?;
    commit(
        root,
        "Перо: слияние (версии с другого устройства — копиями рядом)",
    )?;
    Ok(files)
}

#[tauri::command]
pub async fn git_sync(root: String, message: String) -> Result<GitSyncResult, String> {
    let root = project_root(&root)?;
    let st = status_of(&root);
    if !st.installed {
        return Err("Git не установлен".into());
    }
    if !st.repo {
        return Err("В папке проекта нет репозитория Git".into());
    }
    let mut res = GitSyncResult::default();
    ok(&root, &["add", "-A"])?;
    let staged = git(&root, &["diff", "--cached", "--quiet"])?;
    if !staged.status.success() {
        let msg = if message.trim().is_empty() {
            "Перо: изменения"
        } else {
            message.trim()
        };
        commit(&root, msg)?;
        res.committed = true;
    }
    if st.remote.is_none() {
        return Ok(res);
    }
    let branch = st
        .branch
        .filter(|b| b != "(detached)")
        .unwrap_or_else(|| "main".into());
    ok(&root, &["fetch", "origin"])?;
    let remote_ref = format!("origin/{branch}");
    let has_remote_branch = git(&root, &["rev-parse", "--verify", "--quiet", &remote_ref])?
        .status
        .success();
    if has_remote_branch {
        let merge = git(
            &root,
            &[
                "merge",
                "--no-edit",
                "--no-verify",
                "--allow-unrelated-histories",
                &remote_ref,
            ],
        )?;
        if !merge.status.success() {
            let conflicts = keep_both(&root);
            match conflicts {
                Ok(list) if !list.is_empty() => res.conflicts = list,
                Ok(_) | Err(_) => {
                    let _ = git(&root, &["merge", "--abort"]);
                    let err = String::from_utf8_lossy(&merge.stderr).trim().to_string();
                    return Err(if err.is_empty() {
                        "Не удалось объединить изменения".into()
                    } else {
                        err
                    });
                }
            }
        }
        res.pulled = true;
    }
    ok(&root, &["push", "-u", "origin", &branch])?;
    res.pushed = true;
    Ok(res)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn copy_name() {
        assert_eq!(
            conflict_copy_name("scenes/s_a.md"),
            "scenes/s_a (conflicted copy git).md"
        );
        assert_eq!(
            conflict_copy_name("project.json"),
            "project (conflicted copy git).json"
        );
        assert_eq!(conflict_copy_name("README"), "README (conflicted copy git)");
    }

    #[test]
    fn remotes() {
        assert!(valid_remote("https://github.com/a/b.git"));
        assert!(valid_remote("git@github.com:a/b.git"));
        assert!(!valid_remote("--upload-pack=x"));
        assert!(!valid_remote("file:///c/x"));
        assert!(!valid_remote("https://a b"));
    }

    /// Два «устройства» с общим репозиторием правят одну сцену: обе версии сохраняются.
    #[test]
    fn two_devices_keep_both() {
        if git(Path::new("."), &["--version"])
            .map(|o| !o.status.success())
            .unwrap_or(true)
        {
            return; // git не установлен
        }
        let base = std::env::temp_dir().join(format!("pero-git-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let remote = base.join("remote.git");
        let (a, b) = (base.join("a"), base.join("b"));
        std::fs::create_dir_all(a.join("scenes")).unwrap();
        std::fs::create_dir_all(&remote).unwrap();
        ok(&remote, &["init", "--bare", "-q"]).unwrap();
        std::fs::write(a.join("project.json"), "{}").unwrap();
        std::fs::write(a.join("scenes/s1.md"), "один\n").unwrap();
        let run = |f: std::pin::Pin<
            Box<dyn std::future::Future<Output = Result<GitSyncResult, String>>>,
        >| { tauri::async_runtime::block_on(f) };
        let sa = a.to_string_lossy().into_owned();
        let sb = b.to_string_lossy().into_owned();
        tauri::async_runtime::block_on(git_init(sa.clone())).unwrap();
        ok(&a, &["remote", "add", "origin", &remote.to_string_lossy()]).unwrap();
        let r = run(Box::pin(git_sync(sa.clone(), "первый".into()))).unwrap();
        assert!(r.committed && r.pushed && !r.pulled);

        ok(
            &base,
            &["clone", "-q", "-b", "main", &remote.to_string_lossy(), "b"],
        )
        .unwrap();
        std::fs::write(b.join("scenes/s1.md"), "один — с ноутбука\n").unwrap();
        let r = run(Box::pin(git_sync(sb.clone(), "ноутбук".into()))).unwrap();
        assert!(r.committed && r.pulled && r.pushed && r.conflicts.is_empty());

        std::fs::write(a.join("scenes/s1.md"), "один — с компьютера\n").unwrap();
        let r = run(Box::pin(git_sync(sa.clone(), "компьютер".into()))).unwrap();
        assert_eq!(r.conflicts, vec!["scenes/s1.md".to_string()]);
        assert!(r.pushed);
        assert_eq!(
            std::fs::read_to_string(a.join("scenes/s1.md")).unwrap(),
            "один — с компьютера\n"
        );
        assert_eq!(
            std::fs::read_to_string(a.join("scenes/s1 (conflicted copy git).md")).unwrap(),
            "один — с ноутбука\n"
        );
        let st = status_of(&a);
        assert_eq!((st.changes, st.ahead), (0, 0));
        let _ = std::fs::remove_dir_all(&base);
    }
}
