//! Backup (VACUUM INTO), validation and restore. The live file is never copied directly.

use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::{Connection, OpenFlags};
use serde::Serialize;
use sha2::{Digest, Sha256};
use tauri::State;

use crate::db::{self, DbState};
use crate::error::{AppError, AppResult};

#[derive(Debug, Serialize)]
pub struct BackupInfo {
    pub path: String,
    pub size: u64,
    pub sha256: String,
}

#[derive(Debug, Serialize)]
pub struct BackupValidation {
    pub ok: bool,
    pub schema_version: Option<i64>,
    pub shop_name: Option<String>,
    pub created_at: Option<String>,
    pub products: i64,
    pub customers: i64,
    pub sales: i64,
}

fn sha256_file(path: &Path) -> AppResult<String> {
    let mut file = std::fs::File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hasher
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect())
}

/// Consistent copy of the open database into `dest` (which must not exist yet).
pub fn backup(conn: &Connection, dest: &Path) -> AppResult<BackupInfo> {
    if dest.exists() {
        return Err(AppError::new("exists", "backup file already exists"));
    }
    if let Some(parent) = dest.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let dest_str = dest
        .to_str()
        .ok_or_else(|| AppError::new("bad_path", "backup path is not valid UTF-8"))?;
    // Written under a temporary name and renamed when complete: if the app is closed or the
    // power goes half-way, no half-written file is ever left looking like a good backup
    // (".db.part" is not a backup name, so it is never listed, restored or counted).
    let part = sidecar(dest, ".part");
    let part_str = part
        .to_str()
        .ok_or_else(|| AppError::new("bad_path", "backup path is not valid UTF-8"))?;
    let _ = std::fs::remove_file(&part);
    if let Err(e) = conn.execute("VACUUM INTO ?1", [part_str]) {
        let _ = std::fs::remove_file(&part);
        return Err(e.into());
    }
    std::fs::rename(&part, dest)?;
    Ok(BackupInfo {
        path: dest_str.to_string(),
        size: std::fs::metadata(dest)?.len(),
        sha256: sha256_file(dest)?,
    })
}

/// Opens the file read-only and checks that it is a healthy Barakah Store database.
pub fn validate(path: &Path) -> AppResult<BackupValidation> {
    let bad = BackupValidation {
        ok: false,
        schema_version: None,
        shop_name: None,
        created_at: None,
        products: 0,
        customers: 0,
        sales: 0,
    };
    if !path.is_file() {
        return Err(AppError::new("not_found", "backup file not found"));
    }
    let conn = match Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY) {
        Ok(c) => c,
        Err(_) => return Ok(bad),
    };
    let integrity: Result<String, _> = conn.query_row("PRAGMA integrity_check", [], |r| r.get(0));
    if integrity.as_deref() != Ok("ok") {
        return Ok(bad);
    }
    let schema_version: Option<i64> = conn
        .query_row("SELECT MAX(version) FROM schema_migrations", [], |r| {
            r.get(0)
        })
        .unwrap_or(None);
    if schema_version.is_none() {
        return Ok(bad);
    }
    let shop_name: Option<String> = conn
        .query_row(
            "SELECT name FROM shop_profile WHERE id = 'shop' AND deleted = 0",
            [],
            |r| r.get(0),
        )
        .ok();
    let created_at: Option<String> = conn
        .query_row(
            "SELECT value FROM app_settings WHERE key = 'last_backup_at'",
            [],
            |r| r.get(0),
        )
        .ok();
    let count = |table: &str| -> i64 {
        conn.query_row(
            &format!("SELECT COUNT(*) FROM {table} WHERE deleted = 0"),
            [],
            |r| r.get(0),
        )
        .unwrap_or(0)
    };
    Ok(BackupValidation {
        ok: true,
        schema_version,
        shop_name,
        created_at,
        products: count("products"),
        customers: count("customers"),
        sales: count("sales"),
    })
}

/// Keeps the newest `keep` "pre-restore-<seconds>.db" safety copies; each is a full database.
fn prune_safety_copies(data_dir: &Path, keep: usize) {
    let Ok(entries) = std::fs::read_dir(data_dir) else {
        return;
    };
    let mut found: Vec<(u64, PathBuf)> = entries
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            let secs = name.strip_prefix("pre-restore-")?.strip_suffix(".db")?.parse().ok()?;
            Some((secs, e.path()))
        })
        .collect();
    found.sort_by_key(|f| std::cmp::Reverse(f.0));
    for (_, path) in found.into_iter().skip(keep) {
        let _ = std::fs::remove_file(path);
    }
}

fn sidecar(db_path: &Path, suffix: &str) -> PathBuf {
    let mut s = db_path.as_os_str().to_owned();
    s.push(suffix);
    PathBuf::from(s)
}

/// Replaces the live database with the backup at `src`.
/// The current database is first saved as `pre-restore-<unix seconds>.db` in the data folder.
pub fn restore(state: &DbState, src: &Path) -> AppResult<String> {
    let check = validate(src)?;
    if !check.ok {
        return Err(AppError::new("invalid_backup", "backup file is damaged"));
    }
    let newest = db::MIGRATIONS.last().map(|m| m.0).unwrap_or(0);
    if check.schema_version.unwrap_or(0) > newest {
        return Err(AppError::new(
            "newer_backup",
            "backup was made by a newer version of the app",
        ));
    }

    // Restoring the live database onto itself would empty it.
    if let (Ok(a), Ok(b)) = (src.canonicalize(), state.db_path.canonicalize()) {
        if a == b {
            return Err(AppError::new(
                "invalid_backup",
                "this is the database in use, not a backup file",
            ));
        }
    }

    let mut guard = state
        .conn
        .lock()
        .map_err(|_| AppError::new("lock", "database lock poisoned"))?;

    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let safety = state.data_dir.join(format!("pre-restore-{ts}.db"));
    if let Some(conn) = guard.as_ref() {
        backup(conn, &safety)?;
    } else if state.db_path.exists() {
        std::fs::copy(&state.db_path, &safety)?;
    }

    // The backup is first copied next to the live file and flushed to disk. The live file is
    // only replaced by a rename, which either happens completely or not at all: a power cut
    // during a restore can no longer leave a half-copied database.
    let staged = sidecar(&state.db_path, ".restore-tmp");
    let stage = || -> AppResult<()> {
        std::fs::copy(src, &staged)?;
        std::fs::File::open(&staged)?.sync_all()?;
        Ok(())
    };
    if let Err(e) = stage() {
        let _ = std::fs::remove_file(&staged);
        return Err(e);
    }

    // Close the connection before touching the files.
    *guard = None;
    let swap = || -> AppResult<()> {
        for suffix in ["-wal", "-shm"] {
            let p = sidecar(&state.db_path, suffix);
            if p.exists() {
                std::fs::remove_file(p)?;
            }
        }
        std::fs::rename(&staged, &state.db_path)?;
        Ok(())
    };
    let reopened = swap().and_then(|_| db::open(&state.db_path));
    let _ = std::fs::remove_file(&staged);
    match reopened {
        Ok(conn) => {
            *guard = Some(conn);
            prune_safety_copies(&state.data_dir, 3);
            Ok(safety.to_string_lossy().into_owned())
        }
        Err(e) => {
            // Put the previous data back so the shop is never left without a database.
            if safety.exists() {
                let _ = std::fs::copy(&safety, &state.db_path);
            }
            *guard = db::open(&state.db_path).ok();
            Err(e)
        }
    }
}

// ───────── backup files in a folder ─────────

pub const BACKUP_PREFIX: &str = "barakahstore_";

#[derive(Debug, Serialize)]
pub struct BackupFile {
    pub name: String,
    pub path: String,
    pub size: u64,
}

/// Splits "barakahstore_<CODE>_<YYYY-MM-DD>_<HHmm[ss]>.db" into (code, "date_time").
/// Anything that does not match exactly is NOT one of our files and is never touched.
pub fn parse_backup_name(name: &str) -> Option<(String, String)> {
    let rest = name.strip_prefix(BACKUP_PREFIX)?.strip_suffix(".db")?;
    let mut parts = rest.split('_');
    let (code, date, time) = (parts.next()?, parts.next()?, parts.next()?);
    if parts.next().is_some() {
        return None;
    }
    let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    let date_ok = date.len() == 10
        && date.as_bytes()[4] == b'-'
        && date.as_bytes()[7] == b'-'
        && digits(&date[0..4])
        && digits(&date[5..7])
        && digits(&date[8..10]);
    let time_ok = (time.len() == 4 || time.len() == 6) && digits(time);
    let code_ok = !code.is_empty() && code.bytes().all(|b| b.is_ascii_alphabetic());
    if date_ok && time_ok && code_ok {
        Some((code.to_string(), format!("{date}_{time}")))
    } else {
        None
    }
}

/// Our backup files in `dir`, newest first. With `device_code`, only that device's files.
pub fn list_backups(dir: &Path, device_code: Option<&str>) -> AppResult<Vec<BackupFile>> {
    if !dir.is_dir() {
        return Ok(Vec::new());
    }
    let mut found: Vec<(String, BackupFile)> = Vec::new();
    for entry in std::fs::read_dir(dir)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        let Some((code, stamp)) = parse_backup_name(&name) else {
            continue;
        };
        if device_code.is_some_and(|c| c != code) || !entry.path().is_file() {
            continue;
        }
        found.push((
            stamp,
            BackupFile {
                name,
                path: entry.path().to_string_lossy().into_owned(),
                size: entry.metadata().map(|m| m.len()).unwrap_or(0),
            },
        ));
    }
    found.sort_by(|a, b| b.0.cmp(&a.0));
    Ok(found.into_iter().map(|(_, f)| f).collect())
}

/// Keeps the newest `keep` backups of this device and deletes the older ones.
pub fn prune_backups(dir: &Path, device_code: &str, keep: usize) -> AppResult<usize> {
    let mut deleted = 0;
    for file in list_backups(dir, Some(device_code))?.iter().skip(keep.max(1)) {
        std::fs::remove_file(&file.path)?;
        deleted += 1;
    }
    Ok(deleted)
}

// ───────── CSV export ─────────

fn csv_cell(v: rusqlite::types::ValueRef<'_>) -> String {
    use rusqlite::types::ValueRef;
    let text = match v {
        ValueRef::Null | ValueRef::Blob(_) => String::new(),
        ValueRef::Integer(i) => i.to_string(),
        ValueRef::Real(f) => f.to_string(),
        ValueRef::Text(t) => String::from_utf8_lossy(t).into_owned(),
    };
    if text.contains(|c| matches!(c, ',' | '"' | '\n' | '\r')) {
        format!("\"{}\"", text.replace('"', "\"\""))
    } else {
        text
    }
}

/// One CSV per table, zipped. Each file starts with a UTF-8 mark so Excel shows Bangla correctly.
pub fn export_csv_zip(conn: &Connection, dest: &Path, tables: &[String]) -> AppResult<BackupInfo> {
    use std::io::Write;
    if let Some(parent) = dest.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let zip_err = |e: zip::result::ZipError| AppError::new("zip", e.to_string());
    let mut zip = zip::ZipWriter::new(std::fs::File::create(dest)?);
    let options = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated);
    for table in tables {
        if table.is_empty() || !table.bytes().all(|b| b.is_ascii_lowercase() || b == b'_') {
            return Err(AppError::new("bad_table", format!("bad table name: {table}")));
        }
        let mut stmt = conn.prepare(&format!("SELECT * FROM {table}"))?;
        let header = stmt.column_names().join(",");
        let columns = stmt.column_count();
        zip.start_file(format!("{table}.csv"), options).map_err(zip_err)?;
        zip.write_all("\u{feff}".as_bytes())?;
        zip.write_all(header.as_bytes())?;
        zip.write_all(b"\r\n")?;
        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            let mut cells = Vec::with_capacity(columns);
            for i in 0..columns {
                cells.push(csv_cell(row.get_ref(i)?));
            }
            zip.write_all(cells.join(",").as_bytes())?;
            zip.write_all(b"\r\n")?;
        }
    }
    zip.finish().map_err(zip_err)?;
    Ok(BackupInfo {
        path: dest.to_string_lossy().into_owned(),
        size: std::fs::metadata(dest)?.len(),
        sha256: sha256_file(dest)?,
    })
}

#[tauri::command]
pub async fn backup_list(dir: String, device_code: Option<String>) -> AppResult<Vec<BackupFile>> {
    list_backups(Path::new(&dir), device_code.as_deref())
}

#[tauri::command]
pub async fn backup_prune(dir: String, device_code: String, keep: usize) -> AppResult<usize> {
    prune_backups(Path::new(&dir), &device_code, keep)
}

#[tauri::command]
pub async fn db_export_csv(
    state: State<'_, DbState>,
    dest_path: String,
    tables: Vec<String>,
) -> AppResult<BackupInfo> {
    db::with_conn(&state, |c| export_csv_zip(c, Path::new(&dest_path), &tables))
}

#[tauri::command]
pub async fn db_backup(state: State<'_, DbState>, dest_path: String) -> AppResult<BackupInfo> {
    db::with_conn(&state, |c| backup(c, Path::new(&dest_path)))
}

#[tauri::command]
pub async fn db_validate_backup(path: String) -> AppResult<BackupValidation> {
    validate(Path::new(&path))
}

/// "অ্যাপ রিসেট": erases every record on this computer. The database file is deleted and a new,
/// empty one is created, so the app starts again from the setup wizard. Backup files are not
/// touched, and nothing is kept behind: taking a backup first is the caller's choice.
pub fn reset(state: &DbState) -> AppResult<()> {
    let mut guard = state
        .conn
        .lock()
        .map_err(|_| AppError::new("lock", "database lock poisoned"))?;
    // Close the connection before touching the files.
    *guard = None;
    let wipe = || -> AppResult<()> {
        for path in [
            state.db_path.clone(),
            sidecar(&state.db_path, "-wal"),
            sidecar(&state.db_path, "-shm"),
        ] {
            if path.exists() {
                std::fs::remove_file(path)?;
            }
        }
        Ok(())
    };
    let wiped = wipe();
    // Whatever happened (a file held by an antivirus, say), the app must not be left without
    // a database connection.
    *guard = Some(db::open(&state.db_path)?);
    wiped
}

#[tauri::command]
pub async fn db_reset(state: State<'_, DbState>) -> AppResult<()> {
    reset(&state)
}

#[tauri::command]
pub async fn db_restore(state: State<'_, DbState>, path: String) -> AppResult<String> {
    restore(&state, Path::new(&path))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    fn state_in(dir: &Path) -> DbState {
        let db_path = dir.join("barakahstore.db");
        let conn = db::open(&db_path).unwrap();
        DbState {
            conn: Mutex::new(Some(conn)),
            db_path,
            data_dir: dir.to_path_buf(),
        }
    }

    fn set(state: &DbState, key: &str, value: &str) {
        db::with_conn(state, |c| {
            c.execute(
                "INSERT INTO app_settings(key, value) VALUES (?1, ?2) \
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                [key, value],
            )?;
            Ok(())
        })
        .unwrap();
    }

    fn get(state: &DbState, key: &str) -> Option<String> {
        db::with_conn(state, |c| {
            Ok(c.query_row("SELECT value FROM app_settings WHERE key = ?1", [key], |r| {
                r.get(0)
            })
            .ok())
        })
        .unwrap()
    }

    #[test]
    fn reset_leaves_an_empty_working_database() {
        let dir = tempfile::tempdir().unwrap();
        let state = state_in(dir.path());
        set(&state, "shop", "old");
        reset(&state).unwrap();
        // The data is gone, the schema is back, and the app can write again.
        assert_eq!(get(&state, "shop"), None);
        let migrations: i64 = db::with_conn(&state, |c| {
            Ok(c.query_row("SELECT COUNT(*) FROM schema_migrations", [], |r| r.get(0))?)
        })
        .unwrap();
        assert_eq!(migrations, db::MIGRATIONS.len() as i64);
        set(&state, "shop", "new");
        assert_eq!(get(&state, "shop").as_deref(), Some("new"));
    }

    #[test]
    fn backup_validate_restore_round_trip() {
        let dir = tempfile::tempdir().unwrap();
        let state = state_in(dir.path());
        set(&state, "marker", "before");
        set(&state, "last_backup_at", "2026-11-26T10:00:00.000+06:00");

        let dest = dir.path().join("backups").join("b1.db");
        let info = db::with_conn(&state, |c| backup(c, &dest)).unwrap();
        assert!(info.size > 0);
        assert_eq!(info.sha256.len(), 64);
        // Never overwrite an existing backup file.
        assert!(db::with_conn(&state, |c| backup(c, &dest)).is_err());

        let v = validate(&dest).unwrap();
        assert!(v.ok);
        assert_eq!(v.schema_version, Some(db::MIGRATIONS.len() as i64));
        assert_eq!(v.created_at.as_deref(), Some("2026-11-26T10:00:00.000+06:00"));

        set(&state, "marker", "after");
        let safety = restore(&state, &dest).unwrap();
        assert_eq!(get(&state, "marker").as_deref(), Some("before"));

        // The safety copy holds what was there just before the restore.
        let old = Connection::open(&safety).unwrap();
        let m: String = old
            .query_row("SELECT value FROM app_settings WHERE key='marker'", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(m, "after");
    }

    #[test]
    fn restoring_the_live_file_onto_itself_is_refused_and_no_part_file_is_left() {
        let dir = tempfile::tempdir().unwrap();
        let state = state_in(dir.path());
        set(&state, "marker", "kept");
        let live = state.db_path.clone();
        assert!(restore(&state, &live).is_err());
        assert_eq!(get(&state, "marker").as_deref(), Some("kept"));

        let dest = dir.path().join("barakahstore_A_2026-11-29_1200.db");
        {
            let guard = state.conn.lock().unwrap();
            backup(guard.as_ref().unwrap(), &dest).unwrap();
        }
        assert!(dest.is_file());
        assert!(!sidecar(&dest, ".part").exists());
        assert!(validate(&dest).unwrap().ok);
    }

    #[test]
    fn prune_only_deletes_this_devices_old_backups() {
        let dir = tempfile::tempdir().unwrap();
        let names = [
            "barakahstore_A_2026-11-20_0900.db",
            "barakahstore_A_2026-11-21_0900.db",
            "barakahstore_A_2026-11-22_090030.db",
            "barakahstore_B_2026-11-01_0900.db", // another device
            "barakahstore_A_notes.db",           // looks similar, is not ours
            "family-photos.db",
            "barakahstore_A_2026-11-19_0900.db.bak",
        ];
        for n in names {
            std::fs::write(dir.path().join(n), b"x").unwrap();
        }
        assert_eq!(list_backups(dir.path(), None).unwrap().len(), 4);
        assert_eq!(prune_backups(dir.path(), "A", 2).unwrap(), 1);
        let left: Vec<String> = list_backups(dir.path(), Some("A"))
            .unwrap()
            .into_iter()
            .map(|f| f.name)
            .collect();
        assert_eq!(
            left,
            ["barakahstore_A_2026-11-22_090030.db", "barakahstore_A_2026-11-21_0900.db"]
        );
        // Everything that is not this device's backup is untouched.
        for n in &names[3..] {
            assert!(dir.path().join(n).exists(), "{n} must not be deleted");
        }
        assert!(parse_backup_name("barakahstore_A_2026-11-22_0900.db").is_some());
        assert!(parse_backup_name("barakahstore_A_2026-1-2_0900.db").is_none());
    }

    #[test]
    fn exports_tables_as_csv_in_a_zip() {
        let dir = tempfile::tempdir().unwrap();
        let state = state_in(dir.path());
        set(&state, "note", "নাপা, \"৫০০\"");
        let dest = dir.path().join("export.zip");
        let tables = vec!["app_settings".to_string(), "products".to_string()];
        let info = db::with_conn(&state, |c| export_csv_zip(c, &dest, &tables)).unwrap();
        assert!(info.size > 0);

        let mut zip = zip::ZipArchive::new(std::fs::File::open(&dest).unwrap()).unwrap();
        assert_eq!(zip.len(), 2);
        let mut text = String::new();
        zip.by_name("app_settings.csv").unwrap().read_to_string(&mut text).unwrap();
        assert!(text.starts_with("\u{feff}key,value\r\n"));
        assert!(text.contains("note,\"নাপা, \"\"৫০০\"\"\"\r\n"));
        let bad = vec!["products; DROP TABLE x".to_string()];
        assert!(db::with_conn(&state, |c| export_csv_zip(c, &dest, &bad)).is_err());
    }

    #[test]
    fn damaged_file_is_rejected_and_data_is_kept() {
        let dir = tempfile::tempdir().unwrap();
        let state = state_in(dir.path());
        set(&state, "marker", "safe");

        let junk = dir.path().join("junk.db");
        std::fs::write(&junk, b"this is not a database at all").unwrap();
        assert!(!validate(&junk).unwrap().ok);
        assert_eq!(restore(&state, &junk).unwrap_err().code, "invalid_backup");
        assert_eq!(get(&state, "marker").as_deref(), Some("safe"));

        assert_eq!(
            validate(&dir.path().join("missing.db")).unwrap_err().code,
            "not_found"
        );
    }
}
