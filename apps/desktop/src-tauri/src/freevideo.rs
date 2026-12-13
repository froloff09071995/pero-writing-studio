//! Подключение к FreeVideo (локальная программа для видео и картинок, ComfyUI + свой API).
//!
//! Запросы идут отсюда, а не из окна приложения: FreeVideo (как и ComfyUI) отклоняет запросы
//! с чужим заголовком Origin, а окно «Пера» для него чужое. Заодно токен FreeVideo не попадает
//! в окно: Rust читает его из папки FreeVideo и сам подставляет в запрос.
//!
//! Доступ ограничен: только адрес на этом компьютере, только `/freevideo/agent/v1/…`,
//! только чтение и создание (GET, POST, PATCH) — удалять через «Перо» ничего нельзя.

use serde::Serialize;
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri_plugin_http::reqwest;

const API: &str = "/freevideo/agent/v1";
/// Предел размера файла (картинка 16 МП в PNG укладывается с запасом).
const MAX_FILE: usize = 60 * 1024 * 1024;

#[derive(Debug, PartialEq)]
struct Conn {
    base: String,
    token: String,
}

/// Папка настроек лаунчера FreeVideo: `%LOCALAPPDATA%\FreeVideo-launcher`
/// (на macOS и Linux — `~/Library/Application Support` и `~/.local/share`).
fn launcher_dirs() -> Vec<PathBuf> {
    let mut out = Vec::new();
    if let Some(d) = std::env::var_os("LOCALAPPDATA") {
        out.push(PathBuf::from(d).join("FreeVideo-launcher"));
    }
    if let Some(h) = std::env::var_os("HOME") {
        let h = PathBuf::from(h);
        out.push(h.join("Library/Application Support/FreeVideo-launcher"));
        out.push(h.join(".local/share/FreeVideo-launcher"));
    }
    out
}

/// Адрес на этом компьютере: `http://127.0.0.1:<порт>` или `http://localhost:<порт>`, без пути.
fn local_base(url: &str) -> Option<String> {
    let url = url.trim().trim_end_matches('/');
    let rest = url.strip_prefix("http://")?;
    let (host, port) = rest.split_once(':')?;
    if !(host == "127.0.0.1" || host == "localhost") {
        return None;
    }
    if port.is_empty() || !port.chars().all(|c| c.is_ascii_digit()) || port.len() > 5 {
        return None;
    }
    Some(format!("http://{host}:{port}"))
}

/// Из `comfy-launcher.json`: адрес FreeVideo и папка движка (в ней лежит `agent/token`).
fn parse_launcher(json: &str) -> Option<(String, PathBuf)> {
    let v: Value = serde_json::from_str(json).ok()?;
    let pick = |key: &str| {
        v.get("installation")
            .and_then(|i| i.get(key))
            .or_else(|| v.get(key))
            .and_then(Value::as_str)
            .filter(|s| !s.trim().is_empty())
            .map(str::to_owned)
    };
    let base = local_base(&pick("url")?)?;
    Some((base, PathBuf::from(pick("engine")?)))
}

fn read_conn(dirs: &[PathBuf]) -> Result<Conn, String> {
    let found = dirs
        .iter()
        .map(|d| d.join("comfy-launcher.json"))
        .find(|p| p.is_file())
        .ok_or("freevideo:not_installed")?;
    let text = std::fs::read_to_string(&found).map_err(|_| "freevideo:not_installed")?;
    let (base, engine) = parse_launcher(&text).ok_or("freevideo:not_installed")?;
    let token = read_token(&engine).ok_or("freevideo:no_token")?;
    Ok(Conn { base, token })
}

fn read_token(engine: &Path) -> Option<String> {
    let t = std::fs::read_to_string(engine.join("agent").join("token")).ok()?;
    let t = t.trim();
    (!t.is_empty() && t.len() < 512 && t.chars().all(|c| c.is_ascii_graphic()))
        .then(|| t.to_owned())
}

/// Путь запроса внутри API: `/jobs`, `/cast/c…/generate`, `/jobs/j…?wait=25`.
fn api_path(path: &str) -> Option<String> {
    let ok = path.starts_with('/')
        && !path.contains("..")
        && !path.contains("//")
        && path.len() < 512
        && path
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "/_-.?=&%:".contains(c));
    ok.then(|| format!("{API}{path}"))
}

/// Ссылка на файл из ответа FreeVideo (`result.url`, `media.url`) — только медиа и библиотека.
fn file_path(url: &str) -> Option<String> {
    let rest = url.strip_prefix(API)?;
    let ok = (rest.starts_with("/media/") || rest.starts_with("/library/"))
        && !rest.contains("..")
        && rest.len() < 1024
        && !rest
            .chars()
            .any(|c| c.is_control() || c == '\\' || c == ' ');
    ok.then(|| url.to_owned())
}

fn client(timeout: Duration) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(timeout)
        .no_proxy()
        .build()
        .map_err(|e| e.to_string())
}

fn send_error(e: reqwest::Error) -> String {
    if e.is_connect() || e.is_timeout() {
        "freevideo:not_running".into()
    } else {
        e.to_string()
    }
}

#[derive(Serialize)]
pub struct Answer {
    status: u16,
    body: Value,
}

#[derive(Serialize)]
pub struct Info {
    installed: bool,
    running: bool,
}

/// Установлен ли FreeVideo и отвечает ли он сейчас.
#[tauri::command]
pub async fn freevideo_info() -> Info {
    let Ok(conn) = read_conn(&launcher_dirs()) else {
        return Info {
            installed: false,
            running: false,
        };
    };
    let running = match client(Duration::from_secs(3)) {
        Ok(c) => c
            .get(format!("{}{API}/capabilities", conn.base))
            .bearer_auth(&conn.token)
            .header("X-FreeVideo-Client", "pero")
            .send()
            .await
            .map(|r| r.status().is_success())
            .unwrap_or(false),
        Err(_) => false,
    };
    Info {
        installed: true,
        running,
    }
}

/// Запрос к API FreeVideo. Ответ с ошибкой (4xx, 5xx) возвращается как есть — разбирает приложение.
#[tauri::command]
pub async fn freevideo_call(
    method: String,
    path: String,
    body: Option<Value>,
) -> Result<Answer, String> {
    let conn = read_conn(&launcher_dirs())?;
    let full = api_path(&path).ok_or("freevideo:bad_path")?;
    let c = client(Duration::from_secs(60))?;
    let url = format!("{}{full}", conn.base);
    let req = match method.as_str() {
        "GET" => c.get(url),
        "POST" => c.post(url),
        "PATCH" => c.patch(url),
        _ => return Err("freevideo:bad_method".into()),
    };
    let mut req = req
        .bearer_auth(&conn.token)
        .header("X-FreeVideo-Client", "pero");
    if let Some(b) = body {
        req = req
            .header("Content-Type", "application/json")
            .body(serde_json::to_vec(&b).map_err(|e| e.to_string())?);
    }
    let res = req.send().await.map_err(send_error)?;
    let status = res.status().as_u16();
    let bytes = res.bytes().await.map_err(send_error)?;
    let body = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    Ok(Answer { status, body })
}

/// Скачать картинку по ссылке из ответа FreeVideo; приходит в окно как ArrayBuffer.
#[tauri::command]
pub async fn freevideo_file(url: String) -> Result<tauri::ipc::Response, String> {
    let conn = read_conn(&launcher_dirs())?;
    let path = file_path(&url).ok_or("freevideo:bad_path")?;
    let res = client(Duration::from_secs(120))?
        .get(format!("{}{path}", conn.base))
        .bearer_auth(&conn.token)
        .header("X-FreeVideo-Client", "pero")
        .send()
        .await
        .map_err(send_error)?;
    if !res.status().is_success() {
        return Err(format!("FreeVideo: HTTP {}", res.status().as_u16()));
    }
    let bytes = res.bytes().await.map_err(send_error)?;
    if bytes.len() > MAX_FILE {
        return Err("FreeVideo: файл слишком большой".into());
    }
    Ok(tauri::ipc::Response::new(bytes.to_vec()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_local_addresses() {
        assert_eq!(
            local_base("http://127.0.0.1:8188/").as_deref(),
            Some("http://127.0.0.1:8188")
        );
        assert_eq!(
            local_base("http://localhost:8188").as_deref(),
            Some("http://localhost:8188")
        );
        assert_eq!(local_base("http://192.168.1.5:8188"), None);
        assert_eq!(local_base("https://127.0.0.1:8188"), None);
        assert_eq!(local_base("http://127.0.0.1:8188/x"), None);
        assert_eq!(local_base("http://127.0.0.1.evil.com:8188"), None);
    }

    #[test]
    fn reads_launcher_config_and_token() {
        let dir = std::env::temp_dir().join(format!("pero-fv-{}", std::process::id()));
        let engine = dir.join("engine");
        std::fs::create_dir_all(engine.join("agent")).unwrap();
        std::fs::write(engine.join("agent").join("token"), "abc123\n").unwrap();
        let cfg = serde_json::json!({
            "url": "http://127.0.0.1:9999",
            "installation": { "url": "http://127.0.0.1:8188", "engine": engine.to_string_lossy() }
        });
        std::fs::write(dir.join("comfy-launcher.json"), cfg.to_string()).unwrap();
        let conn = read_conn(&[dir.join("нет"), dir.clone()]).unwrap();
        assert_eq!(
            conn,
            Conn {
                base: "http://127.0.0.1:8188".into(),
                token: "abc123".into()
            }
        );

        std::fs::remove_file(engine.join("agent").join("token")).unwrap();
        assert_eq!(read_conn(&[dir.clone()]).unwrap_err(), "freevideo:no_token");
        assert_eq!(
            read_conn(&[dir.join("нет")]).unwrap_err(),
            "freevideo:not_installed"
        );
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn paths_stay_inside_the_api() {
        assert_eq!(
            api_path("/jobs").as_deref(),
            Some("/freevideo/agent/v1/jobs")
        );
        assert!(api_path("/jobs/j0123456789ab?wait=25").is_some());
        assert!(api_path("/cast/c0123456789ab/generate").is_some());
        assert!(api_path("jobs").is_none());
        assert!(api_path("/../../system_stats").is_none());
        assert!(api_path("//evil").is_none());
        assert!(api_path("/jobs#x").is_none());

        assert!(file_path("/freevideo/agent/v1/media/input/freevideo-image/a.jpg/file").is_some());
        assert!(file_path("/freevideo/agent/v1/library/2026-12-13/r1/file").is_some());
        assert!(file_path("/freevideo/agent/v1/jobs").is_none());
        assert!(file_path("/view?filename=x").is_none());
        assert!(file_path("/freevideo/agent/v1/media/../../x").is_none());
        assert!(file_path("http://evil/freevideo/agent/v1/media/x").is_none());
    }
}
