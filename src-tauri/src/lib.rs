pub mod backup;
pub mod bridge;
pub mod db;
pub mod error;
pub mod paths;

use std::sync::Mutex;

use tauri::Manager;
use tauri_plugin_window_state::StateFlags;

/// Opens the system print dialog for the current page (memo, statement).
#[tauri::command]
fn print_page(window: tauri::WebviewWindow) -> Result<(), error::AppError> {
    window
        .print()
        .map_err(|e| error::AppError::new("print", e.to_string()))
}

/// Reads a text file the user picked (CSV import). Refuses anything over 20 MB.
#[tauri::command]
async fn read_text_file(path: String) -> Result<String, error::AppError> {
    let size = std::fs::metadata(&path)?.len();
    if size > 20 * 1024 * 1024 {
        return Err(error::AppError::new("too_large", "file is larger than 20 MB"));
    }
    Ok(std::fs::read_to_string(&path)?)
}

/// Writes a text file where the user chose to save it (report CSV export).
#[tauri::command]
async fn write_text_file(path: String, contents: String) -> Result<(), error::AppError> {
    Ok(std::fs::write(&path, contents)?)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Must be the first plugin: a second launch only focuses the existing window,
        // so two processes never open the same database.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }))
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(StateFlags::all() & !StateFlags::VISIBLE)
                .build(),
        )
        // Opens WhatsApp and phone links in the system's own apps, only when the user clicks.
        .plugin(tauri_plugin_opener::init())
        // Folder and file pickers for backup and restore.
        .plugin(tauri_plugin_dialog::init())
        // One daily summary of today's alerts.
        .plugin(tauri_plugin_notification::init())
        // Optional: open the app when the computer starts.
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        // Signed updates from GitHub Releases, only when the owner presses the button.
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            let db_path = data_dir.join(paths::DB_FILE_NAME);
            let conn = db::open(&db_path)?;
            app.manage(bridge::BridgeState::default());
            app.manage(db::DbState {
                conn: Mutex::new(Some(conn)),
                db_path,
                data_dir,
            });
            // The window is shown only after the database is open and migrated.
            if let Some(w) = app.get_webview_window("main") {
                w.show()?;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            db::db_query,
            db::db_batch,
            backup::db_backup,
            backup::db_validate_backup,
            backup::db_restore,
            backup::db_reset,
            backup::backup_list,
            backup::backup_prune,
            backup::db_export_csv,
            paths::app_paths,
            bridge::bridge_start,
            bridge::bridge_stop,
            bridge::bridge_push,
            bridge::bridge_take_sms,
            bridge::bridge_status,
            print_page,
            read_text_file,
            write_text_file,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Barakah Store");
}
