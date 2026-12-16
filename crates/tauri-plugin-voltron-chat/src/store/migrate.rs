//! One-time import of Forge's chats, events and connections.

use std::collections::HashSet;
use std::path::Path;

use rusqlite::{params, Connection, OpenFlags, OptionalExtension};

use super::chats::ChatStatus;
use super::{ChatStore, Result, StoreError};

/// The setting that records the copy from Forge was made (its value: when).
/// It lives in this store, so deleting the store makes the copy run again.
pub const MIGRATED_FROM_FORGE: &str = "forge.migrated";
/// Forge connections the copy couldn't read (a JSON list), kept here rather
/// than in the live `connections` list, where one bad entry would hide the
/// rest.
pub const UNREADABLE_FORGE_CONNECTIONS: &str = "forge.connections.unreadable";

impl ChatStore {
    /// Copies Forge's chats (with their events) and the `connections` setting
    /// into this store. Opens Forge's database read-only and never writes to
    /// it. Runs once: the copy sets [`MIGRATED_FROM_FORGE`] in the same
    /// transaction, and later calls return 0, even after every chat was
    /// deleted. A failed copy leaves nothing behind, so it runs again next
    /// time, even if chats were made in between: a chat already in this store
    /// (same id) is kept as it is, with its own events, and the rest are
    /// copied. Connections are merged by id the same way (this store's entry
    /// wins a clash). Folders are left empty (the app's hooks supply them) and
    /// Forge's PR fields move into `extra`. Returns the number of chats
    /// copied.
    pub fn migrate_from_forge(&self, forge_db: &Path) -> Result<usize> {
        // `open_with_flags` without CREATE fails on a missing file.
        let forge = Connection::open_with_flags(
            forge_db,
            OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )?;
        let have = columns(&forge, "chats")?;
        let col = |name: &str| {
            if have.contains(name) {
                name.to_string()
            } else {
                format!("NULL AS {name}")
            }
        };
        let sql = format!(
            "SELECT id, workspace_id, title, runtime, runtime_session_id, model, {}, status, updated_at, {}, {}, {}, created_at FROM chats ORDER BY created_at, id",
            col("connection"),
            col("pr_number"),
            col("pr_url"),
            col("pr_state"),
        );

        let mut conn = self.conn();
        let tx = conn.transaction()?;
        let marked: Option<String> = tx
            .query_row(
                "SELECT value FROM settings WHERE key = ?1",
                [MIGRATED_FROM_FORGE],
                |r| r.get(0),
            )
            .optional()?;
        if marked.is_some() {
            return Ok(0);
        }
        let mark = |tx: &rusqlite::Transaction| {
            tx.execute(
                "INSERT INTO settings(key, value) VALUES (?1, ?2)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                params![MIGRATED_FROM_FORGE, chrono::Utc::now().to_rfc3339()],
            )
        };
        // Chats already here (made after a failed copy, or copied by an
        // earlier build) are kept as they are, with their own events.
        let mut copied: HashSet<String> = HashSet::new();
        let mut stmt = forge.prepare(&sql)?;
        let mut rows = stmt.query([])?;
        while let Some(r) = rows.next()? {
            let status: String = r.get(7)?;
            let mut extra = serde_json::Map::new();
            if let Some(n) = r.get::<_, Option<i64>>(9)? {
                extra.insert("prNumber".into(), n.into());
            }
            if let Some(u) = r.get::<_, Option<String>>(10)? {
                extra.insert("prUrl".into(), u.into());
            }
            if let Some(s) = r.get::<_, Option<String>>(11)? {
                extra.insert("prState".into(), s.into());
            }
            let id: String = r.get(0)?;
            let inserted = tx.execute(
                "INSERT OR IGNORE INTO chats(id, scope, title, runtime, runtime_session_id, model, connection, status, extra, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
                params![
                    id,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, Option<String>>(4)?,
                    r.get::<_, Option<String>>(5)?,
                    r.get::<_, Option<String>>(6)?,
                    ChatStatus::parse(&status).as_str(),
                    serde_json::Value::Object(extra).to_string(),
                    r.get::<_, String>(12)?,
                    r.get::<_, String>(8)?,
                ],
            )?;
            if inserted > 0 {
                copied.insert(id);
            }
        }

        if columns(&forge, "chat_events")?.contains("event") {
            let mut stmt = forge
                .prepare("SELECT chat_id, seq, at, event FROM chat_events ORDER BY chat_id, seq")?;
            let mut rows = stmt.query([])?;
            while let Some(r) = rows.next()? {
                // Only the chats copied now (a chat already here keeps its
                // own events); orphans are skipped too.
                let chat_id: String = r.get(0)?;
                if !copied.contains(&chat_id) {
                    continue;
                }
                tx.execute(
                    "INSERT INTO chat_events(chat_id, seq, at, event) VALUES (?1, ?2, ?3, ?4)",
                    params![
                        chat_id,
                        r.get::<_, i64>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, String>(3)?,
                    ],
                )?;
            }
        }

        if !columns(&forge, "settings")?.is_empty() {
            let connections: Option<String> = forge
                .query_row(
                    "SELECT value FROM settings WHERE key = 'connections'",
                    [],
                    |r| r.get(0),
                )
                .optional()?;
            if let Some(legacy) = connections {
                // Forge's readable connections join this store's (on an id
                // clash, this store's wins); unreadable ones are kept aside.
                let current: Option<String> = tx
                    .query_row(
                        "SELECT value FROM settings WHERE key = 'connections'",
                        [],
                        |r| r.get(0),
                    )
                    .optional()?;
                let (live, aside) = merge_connections(current.as_deref(), &legacy);
                let put = |key: &str, value: String| {
                    tx.execute(
                        "INSERT INTO settings(key, value) VALUES (?1, ?2)
                         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                        params![key, value],
                    )
                };
                if let Some(value) = live {
                    put("connections", value)?;
                }
                if !aside.is_empty() {
                    put(
                        UNREADABLE_FORGE_CONNECTIONS,
                        serde_json::Value::Array(aside).to_string(),
                    )?;
                }
            }
        }

        mark(&tx)?;
        tx.commit()
            .map_err(|e| StoreError::Invalid(format!("migration failed: {e}")))?;
        Ok(copied.len())
    }
}

/// Merges Forge's `legacy` connections into this store's `current` list.
/// Returns the new live list (`None`: leave it as it is) and the legacy
/// entries that aren't readable `Connection`s, which never join the live
/// list. A readable legacy entry is added unless `current` has its id; when
/// `current` exists but isn't a list, nothing is merged and Forge's entries
/// are all kept aside.
fn merge_connections(
    current: Option<&str>,
    legacy: &str,
) -> (Option<String>, Vec<serde_json::Value>) {
    use serde_json::Value;
    let readable =
        |v: &Value| serde_json::from_value::<crate::connections::Connection>(v.clone()).is_ok();
    let legacy: Vec<Value> = match serde_json::from_str::<Value>(legacy) {
        Ok(Value::Array(entries)) => entries,
        Ok(other) => return (None, vec![other]),
        Err(_) => return (None, vec![Value::String(legacy.to_string())]),
    };
    let (good, mut aside): (Vec<Value>, Vec<Value>) = legacy.into_iter().partition(readable);
    let mut live = match current.map(serde_json::from_str::<Value>) {
        None => Vec::new(),
        Some(Ok(Value::Array(entries))) => entries,
        Some(_) => {
            aside.extend(good);
            return (None, aside);
        }
    };
    let before = live.len();
    for entry in good {
        let id = entry.get("id").and_then(Value::as_str);
        if !live
            .iter()
            .any(|m| m.get("id").and_then(Value::as_str) == id)
        {
            live.push(entry);
        }
    }
    let changed = current.is_none() || live.len() > before;
    (changed.then(|| Value::Array(live).to_string()), aside)
}

fn columns(conn: &Connection, table: &str) -> Result<HashSet<String>> {
    let mut stmt = conn.prepare(&format!("PRAGMA table_info({table})"))?;
    let names = stmt
        .query_map([], |r| r.get::<_, String>(1))?
        .collect::<rusqlite::Result<HashSet<_>>>()?;
    Ok(names)
}
