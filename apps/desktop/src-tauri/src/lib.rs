mod freevideo;
mod git;
mod lmstudio;

use std::path::PathBuf;

const SIDECAR: &str = if cfg!(windows) {
    "pero-mcp.exe"
} else {
    "pero-mcp"
};

/// Путь к MCP-серверу (sidecar), который Tauri кладёт рядом с исполняемым файлом приложения.
///
/// В AppImage приложение запускается из временной точки монтирования, путь к которой меняется
/// при каждом запуске. Поэтому сервер копируется в постоянную папку данных приложения.
#[tauri::command]
fn sidecar_path(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let Some(dir) = exe.parent() else {
        return Ok(None);
    };
    let bundled = dir.join(SIDECAR);
    if !bundled.exists() {
        return Ok(None);
    }
    if std::env::var_os("APPIMAGE").is_some() {
        use tauri::Manager;
        let dest_dir: PathBuf = app
            .path()
            .app_local_data_dir()
            .map_err(|e| e.to_string())?
            .join("bin");
        std::fs::create_dir_all(&dest_dir).map_err(|e| e.to_string())?;
        let dest = dest_dir.join(SIDECAR);
        let fresh = match (std::fs::metadata(&bundled), std::fs::metadata(&dest)) {
            (Ok(a), Ok(b)) => a.len() == b.len() && a.modified().ok() <= b.modified().ok(),
            _ => false,
        };
        if !fresh {
            std::fs::copy(&bundled, &dest).map_err(|e| e.to_string())?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                std::fs::set_permissions(&dest, std::fs::Permissions::from_mode(0o755))
                    .map_err(|e| e.to_string())?;
            }
        }
        return Ok(Some(dest.to_string_lossy().into_owned()));
    }
    Ok(Some(bundled.to_string_lossy().into_owned()))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_http::init())
        .invoke_handler(tauri::generate_handler![
            sidecar_path,
            freevideo::freevideo_info,
            freevideo::freevideo_call,
            freevideo::freevideo_file,
            lmstudio::lmstudio_info,
            lmstudio::lmstudio_run,
            git::git_status,
            git::git_init,
            git::git_set_remote,
            git::git_sync
        ])
        .run(tauri::generate_context!())
        .expect("ошибка при запуске приложения Перо");
}
