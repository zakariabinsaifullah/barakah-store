use serde::Serialize;
use tauri::{AppHandle, Manager, State};

use crate::db::DbState;
use crate::error::AppResult;

pub const DB_FILE_NAME: &str = "barakahstore.db";
pub const BACKUP_DIR_NAME: &str = "BarakahStore-Backup";

#[derive(Debug, Serialize)]
pub struct AppPaths {
    pub data_dir: String,
    pub db_path: String,
    pub default_backup_dir: String,
}

#[tauri::command]
pub async fn app_paths(app: AppHandle, state: State<'_, DbState>) -> AppResult<AppPaths> {
    let docs = app
        .path()
        .document_dir()
        .unwrap_or_else(|_| state.data_dir.clone());
    Ok(AppPaths {
        data_dir: state.data_dir.to_string_lossy().into_owned(),
        db_path: state.db_path.to_string_lossy().into_owned(),
        default_backup_dir: docs.join(BACKUP_DIR_NAME).to_string_lossy().into_owned(),
    })
}
