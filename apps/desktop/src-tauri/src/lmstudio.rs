//! Управление LM Studio из панели помощника: запустить сервер, загрузить модель, выгрузить модели.
//!
//! Команды идут через официальный CLI LM Studio (`~/.lmstudio/bin/lms`). Набор действий
//! закрыт: окно передаёт только название действия, порт и ключ модели — оба проверяются здесь,
//! произвольные аргументы и другие программы запустить нельзя.

use serde::Serialize;
use std::path::PathBuf;
use std::process::Command;

/// Контекст модели при загрузке: системная инструкция помощника с инструментами занимает
/// несколько тысяч токенов, а у многих моделей по умолчанию всего 4096.
const CONTEXT: &str = "32768";

fn lms_path() -> Option<PathBuf> {
    let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME"))?;
    let exe = if cfg!(windows) { "lms.exe" } else { "lms" };
    let p = PathBuf::from(home).join(".lmstudio").join("bin").join(exe);
    p.is_file().then_some(p)
}

/// Ключ модели LM Studio: `google/gemma-4-12b`, `qwen2.5-7b-instruct@q4_k_m` и т. п.
fn valid_model(m: &str) -> bool {
    !m.is_empty()
        && m.len() <= 200
        && !m.starts_with('-')
        && m.chars()
            .all(|c| c.is_ascii_alphanumeric() || "._-/@:".contains(c))
}

/// Аргументы `lms` для действия; None — неизвестное действие или неверные данные.
fn args_for(action: &str, model: Option<&str>, port: Option<u16>) -> Option<Vec<String>> {
    let s = |x: &str| x.to_string();
    match action {
        "server_start" => {
            let port = port.filter(|p| *p > 0)?;
            Some(vec![s("server"), s("start"), s("--port"), port.to_string()])
        }
        "load" => {
            let model = model.filter(|m| valid_model(m))?;
            Some(vec![
                s("load"),
                s(model),
                s("-y"),
                s("--context-length"),
                s(CONTEXT),
                s("--gpu"),
                s("max"),
            ])
        }
        "unload" => Some(vec![s("unload"), s("--all")]),
        _ => None,
    }
}

/// Убирает цветовые коды терминала из вывода `lms`.
fn strip_ansi(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\u{1b}' {
            if chars.peek() == Some(&'[') {
                chars.next();
                for n in chars.by_ref() {
                    if n.is_ascii_alphabetic() {
                        break;
                    }
                }
            }
            continue;
        }
        out.push(c);
    }
    out
}

/// Последние строки вывода — для подсказки автору, без простыней.
fn tail(text: &str) -> String {
    let lines: Vec<&str> = text
        .lines()
        .map(str::trim_end)
        .filter(|l| !l.trim().is_empty())
        .collect();
    let from = lines.len().saturating_sub(6);
    lines[from..].join("\n")
}

#[derive(Serialize)]
pub struct LmsInfo {
    installed: bool,
}

#[tauri::command]
pub fn lmstudio_info() -> LmsInfo {
    LmsInfo {
        installed: lms_path().is_some(),
    }
}

/// Выполняет действие и возвращает конец вывода `lms`. Ошибки: `lmstudio:not_installed`,
/// `lmstudio:bad_request`, или текст ошибки самой программы.
#[tauri::command]
pub async fn lmstudio_run(
    action: String,
    model: Option<String>,
    port: Option<u16>,
) -> Result<String, String> {
    let exe = lms_path().ok_or("lmstudio:not_installed")?;
    let args = args_for(&action, model.as_deref(), port).ok_or("lmstudio:bad_request")?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut cmd = Command::new(exe);
        cmd.args(&args);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000); // без окна консоли
        }
        let out = cmd.output().map_err(|e| e.to_string())?;
        let text = strip_ansi(&format!(
            "{}\n{}",
            String::from_utf8_lossy(&out.stdout),
            String::from_utf8_lossy(&out.stderr)
        ));
        if out.status.success() {
            Ok(tail(&text))
        } else {
            Err(tail(&text))
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_known_actions_with_checked_arguments() {
        assert_eq!(
            args_for("server_start", None, Some(1234)).unwrap(),
            ["server", "start", "--port", "1234"]
        );
        assert!(args_for("server_start", None, None).is_none());
        assert!(args_for("server_start", None, Some(0)).is_none());
        let load = args_for("load", Some("google/gemma-4-12b"), None).unwrap();
        assert_eq!(&load[..3], ["load", "google/gemma-4-12b", "-y"]);
        assert!(args_for("load", None, None).is_none());
        assert!(args_for("load", Some("--yes"), None).is_none());
        assert!(args_for("load", Some("a b"), None).is_none());
        assert!(args_for("load", Some("x&calc"), None).is_none());
        assert_eq!(
            args_for("unload", Some("ignored"), None).unwrap(),
            ["unload", "--all"]
        );
        assert!(args_for("rm", None, None).is_none());
    }

    #[test]
    fn output_is_cleaned() {
        assert_eq!(strip_ansi("\u{1b}[38;5;166mOK\u{1b}[0m done"), "OK done");
        assert_eq!(tail("a\n\nb\nc\nd\ne\nf\ng\n"), "b\nc\nd\ne\nf\ng");
    }
}
