//! SQLite bridge: open + pragmas, migrations, `db_query`, `db_batch`.
//! No business logic lives here — repositories in TypeScript build the SQL.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use rusqlite::types::{Value as SqlValue, ValueRef};
use rusqlite::{params_from_iter, Connection};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Number, Value};
use tauri::State;

use crate::error::{AppError, AppResult};

/// Append-only list of migrations. Never edit a shipped file; add a new one.
pub const MIGRATIONS: &[(i64, &str)] = &[
    (1, include_str!("../migrations/0001_init.sql")),
    (2, include_str!("../migrations/0002_customer_vip.sql")),
    (3, include_str!("../migrations/0003_sync_log.sql")),
    (4, include_str!("../migrations/0004_product_indication.sql")),
    (5, include_str!("../migrations/0005_search_keys.sql")),
    (6, include_str!("../migrations/0006_mfs.sql")),
    (7, include_str!("../migrations/0007_mfs_agents.sql")),
    (8, include_str!("../migrations/0008_mfs_providers.sql")),
    (9, include_str!("../migrations/0009_recharge.sql")),
    (10, include_str!("../migrations/0010_phone_bridge.sql")),
    (11, include_str!("../migrations/0011_indexes.sql")),
    (12, include_str!("../migrations/0012_shop_costs.sql")),
    (13, include_str!("../migrations/0013_mfs_dial.sql")),
    (14, include_str!("../migrations/0014_loose_price.sql")),
];

pub struct DbState {
    pub conn: Mutex<Option<Connection>>,
    pub db_path: PathBuf,
    pub data_dir: PathBuf,
}

#[derive(Debug, Deserialize)]
pub struct Statement {
    pub sql: String,
    #[serde(default)]
    pub params: Vec<Value>,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct BatchResult {
    pub changes: usize,
    pub last_insert_rowid: i64,
}

pub fn apply_pragmas(conn: &Connection) -> AppResult<()> {
    conn.pragma_update(None, "journal_mode", "WAL")?;
    conn.pragma_update(None, "synchronous", "NORMAL")?;
    // OFF on purpose: synced rows can arrive out of order (PLAN §4.2).
    conn.pragma_update(None, "foreign_keys", "OFF")?;
    conn.busy_timeout(std::time::Duration::from_millis(5000))?;
    Ok(())
}

pub fn run_migrations(conn: &mut Connection) -> AppResult<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS schema_migrations \
         (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);",
    )?;
    // A database last used by a NEWER version of the app has tables and columns this version
    // does not understand. Running on it would quietly mishandle them, so refuse to open.
    let newest_known = MIGRATIONS.last().map(|m| m.0).unwrap_or(0);
    let newest_here: i64 = conn.query_row(
        "SELECT COALESCE(MAX(version), 0) FROM schema_migrations",
        [],
        |r| r.get(0),
    )?;
    if newest_here > newest_known {
        return Err(AppError::new(
            "newer_database",
            "this data was last used by a newer version of the app; install the latest version",
        ));
    }
    for (version, sql) in MIGRATIONS {
        let done: bool = conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM schema_migrations WHERE version = ?1)",
            [version],
            |r| r.get(0),
        )?;
        if done {
            continue;
        }
        let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        tx.execute_batch(sql)
            .map_err(|e| AppError::new("migration", format!("migration {version}: {e}")))?;
        tx.execute(
            "INSERT INTO schema_migrations(version, applied_at) \
             VALUES (?1, strftime('%Y-%m-%dT%H:%M:%fZ','now'))",
            [version],
        )?;
        tx.commit()?;
    }
    Ok(())
}

pub fn open(path: &Path) -> AppResult<Connection> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let mut conn = Connection::open(path)?;
    apply_pragmas(&conn)?;
    run_migrations(&mut conn)?;
    Ok(conn)
}

fn to_sql(v: &Value) -> AppResult<SqlValue> {
    Ok(match v {
        Value::Null => SqlValue::Null,
        Value::Bool(b) => SqlValue::Integer(*b as i64),
        Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                SqlValue::Integer(i)
            } else if let Some(f) = n.as_f64() {
                SqlValue::Real(f)
            } else {
                return Err(AppError::new("bad_param", "number out of range"));
            }
        }
        Value::String(s) => SqlValue::Text(s.clone()),
        Value::Array(_) | Value::Object(_) => {
            return Err(AppError::new(
                "bad_param",
                "arrays and objects cannot be SQL parameters",
            ))
        }
    })
}

fn from_sql(v: ValueRef<'_>) -> Value {
    match v {
        ValueRef::Null => Value::Null,
        ValueRef::Integer(i) => Value::Number(i.into()),
        ValueRef::Real(f) => Number::from_f64(f).map(Value::Number).unwrap_or(Value::Null),
        ValueRef::Text(t) => Value::String(String::from_utf8_lossy(t).into_owned()),
        ValueRef::Blob(_) => Value::Null,
    }
}

fn bind(params: &[Value]) -> AppResult<Vec<SqlValue>> {
    params.iter().map(to_sql).collect()
}

/// Read-only query. Only SELECT / WITH statements that SQLite itself reports as read-only.
pub fn query(conn: &Connection, sql: &str, params: &[Value]) -> AppResult<Vec<Map<String, Value>>> {
    let head = sql.trim_start().to_ascii_uppercase();
    if !(head.starts_with("SELECT") || head.starts_with("WITH")) {
        return Err(AppError::new(
            "not_select",
            "db_query only accepts SELECT statements",
        ));
    }
    let mut stmt = conn.prepare(sql)?;
    if !stmt.readonly() {
        return Err(AppError::new("not_select", "db_query cannot modify data"));
    }
    let names: Vec<String> = stmt.column_names().iter().map(|s| s.to_string()).collect();
    let mut rows = stmt.query(params_from_iter(bind(params)?))?;
    let mut out = Vec::new();
    while let Some(row) = rows.next()? {
        let mut map = Map::with_capacity(names.len());
        for (i, name) in names.iter().enumerate() {
            map.insert(name.clone(), from_sql(row.get_ref(i)?));
        }
        out.push(map);
    }
    Ok(out)
}

/// Runs every statement in one `BEGIN IMMEDIATE … COMMIT`. Any error rolls everything back.
pub fn batch(conn: &mut Connection, stmts: &[Statement]) -> AppResult<Vec<BatchResult>> {
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let mut results = Vec::with_capacity(stmts.len());
    for (i, s) in stmts.iter().enumerate() {
        let changes = tx
            .execute(&s.sql, params_from_iter(bind(&s.params)?))
            .map_err(|e| AppError::new("db", format!("statement {i}: {e}")))?;
        results.push(BatchResult {
            changes,
            last_insert_rowid: tx.last_insert_rowid(),
        });
    }
    tx.commit()?;
    Ok(results)
}

pub fn with_conn<T>(
    state: &DbState,
    f: impl FnOnce(&mut Connection) -> AppResult<T>,
) -> AppResult<T> {
    let mut guard = state
        .conn
        .lock()
        .map_err(|_| AppError::new("lock", "database lock poisoned"))?;
    let conn = guard
        .as_mut()
        .ok_or_else(|| AppError::new("closed", "database is not open"))?;
    f(conn)
}

#[tauri::command]
pub async fn db_query(
    state: State<'_, DbState>,
    sql: String,
    params: Option<Vec<Value>>,
) -> AppResult<Vec<Map<String, Value>>> {
    with_conn(&state, |c| query(c, &sql, &params.unwrap_or_default()))
}

#[tauri::command]
pub async fn db_batch(
    state: State<'_, DbState>,
    stmts: Vec<Statement>,
) -> AppResult<Vec<BatchResult>> {
    with_conn(&state, |c| batch(c, &stmts))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn mem() -> Connection {
        let mut c = Connection::open_in_memory().unwrap();
        run_migrations(&mut c).unwrap();
        c
    }

    fn stmt(sql: &str, params: Vec<Value>) -> Statement {
        Statement {
            sql: sql.to_string(),
            params,
        }
    }

    #[test]
    fn migrations_are_idempotent() {
        let mut c = mem();
        run_migrations(&mut c).unwrap();
        run_migrations(&mut c).unwrap();
        let n: i64 = c
            .query_row("SELECT COUNT(*) FROM schema_migrations", [], |r| r.get(0))
            .unwrap();
        assert_eq!(n, MIGRATIONS.len() as i64);
        // A view from the schema exists and is queryable.
        let rows = query(&c, "SELECT * FROM v_product_stock", &[]).unwrap();
        assert!(rows.is_empty());
    }

    #[test]
    fn batch_commits_all_statements() {
        let mut c = mem();
        let res = batch(
            &mut c,
            &[
                stmt(
                    "INSERT INTO app_settings(key, value) VALUES (?1, ?2)",
                    vec![json!("language"), json!("bn")],
                ),
                stmt(
                    "INSERT INTO app_settings(key, value) VALUES (?1, ?2)",
                    vec![json!("digits"), json!("bn")],
                ),
            ],
        )
        .unwrap();
        assert_eq!(res.len(), 2);
        assert_eq!(res[0].changes, 1);
        let rows = query(&c, "SELECT key, value FROM app_settings ORDER BY key", &[]).unwrap();
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0]["key"], json!("digits"));
    }

    #[test]
    fn batch_rolls_back_on_error() {
        let mut c = mem();
        let err = batch(
            &mut c,
            &[
                stmt(
                    "INSERT INTO app_settings(key, value) VALUES ('a', '1')",
                    vec![],
                ),
                stmt("INSERT INTO no_such_table(x) VALUES (1)", vec![]),
            ],
        )
        .unwrap_err();
        assert_eq!(err.code, "db");
        let rows = query(&c, "SELECT * FROM app_settings", &[]).unwrap();
        assert!(rows.is_empty(), "first insert must be rolled back");
    }

    #[test]
    fn query_rejects_writes() {
        let c = mem();
        let e = query(&c, "DELETE FROM app_settings", &[]).unwrap_err();
        assert_eq!(e.code, "not_select");
        let e = query(
            &c,
            "WITH x AS (SELECT 1) INSERT INTO app_settings(key,value) SELECT 'k','v' FROM x",
            &[],
        )
        .unwrap_err();
        assert_eq!(e.code, "not_select");
    }

    #[test]
    fn params_and_types_round_trip() {
        let c = mem();
        let rows = query(
            &c,
            "SELECT ?1 AS i, ?2 AS t, ?3 AS n, ?4 AS b",
            &[json!(123456789012i64), json!("নাপা"), json!(null), json!(true)],
        )
        .unwrap();
        assert_eq!(rows[0]["i"], json!(123456789012i64));
        assert_eq!(rows[0]["t"], json!("নাপা"));
        assert_eq!(rows[0]["n"], json!(null));
        assert_eq!(rows[0]["b"], json!(1));
        assert!(query(&c, "SELECT ?1", &[json!([1, 2])]).is_err());
    }
}
