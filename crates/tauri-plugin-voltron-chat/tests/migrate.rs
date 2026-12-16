use std::path::{Path, PathBuf};

use rusqlite::{params, Connection};
use tauri_plugin_voltron_chat::connections::{list, save, Connection as ChatConnection};
use tauri_plugin_voltron_chat::events::ChatEvent;
use tauri_plugin_voltron_chat::secrets::MemorySecrets;
use tauri_plugin_voltron_chat::settings::SettingsStore;
use tauri_plugin_voltron_chat::store::{
    ChatStatus, ChatStore, MIGRATED_FROM_FORGE, UNREADABLE_FORGE_CONNECTIONS,
};

/// Forge's schema (its migrations 001-004), copied for the fixture.
const FORGE_SCHEMA: &str = "
CREATE TABLE workspaces (id TEXT PRIMARY KEY, name TEXT NOT NULL, model_override TEXT NULL,
  dev_command TEXT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0);
CREATE TABLE chats (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  runtime TEXT NOT NULL DEFAULT 'claude-code',
  runtime_session_id TEXT NULL,
  model TEXT NULL,
  status TEXT NOT NULL DEFAULT 'idle',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE chat_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL, at TEXT NOT NULL, event TEXT NOT NULL,
  UNIQUE(chat_id, seq)
);
ALTER TABLE chats ADD COLUMN pr_number INTEGER NULL;
ALTER TABLE chats ADD COLUMN pr_url TEXT NULL;
ALTER TABLE chats ADD COLUMN pr_state TEXT NULL;
ALTER TABLE chats ADD COLUMN connection TEXT;
";

/// A connection as stored (valid `Connection` JSON).
fn conn(id: &str, name: &str) -> serde_json::Value {
    serde_json::json!({
        "id": id, "name": name, "style": "anthropic",
        "baseUrl": "https://example.com", "signIn": "none"
    })
}

fn forge_fixture(dir: &Path) -> PathBuf {
    let path = dir.join("forge.db");
    let c = Connection::open(&path).unwrap();
    c.execute_batch(FORGE_SCHEMA).unwrap();
    c.execute(
        "INSERT INTO workspaces(id,name,created_at,updated_at) VALUES ('w1','W','t','t')",
        [],
    )
    .unwrap();
    c.execute(
        "INSERT INTO chats(id,workspace_id,title,runtime,runtime_session_id,model,status,created_at,updated_at,pr_number,pr_url,pr_state,connection)
         VALUES ('c1','w1','First','claude-code','sess-gone','opus','idle','t','2026-01-01T00:00:00.000Z',142,'https://x/pull/142','Open','conn-1')",
        [],
    )
    .unwrap();
    c.execute(
        "INSERT INTO chats(id,workspace_id,title,runtime,runtime_session_id,model,status,created_at,updated_at)
         VALUES ('c2','w1','Second','codex',NULL,NULL,'error','t','2026-02-01T00:00:00.000Z')",
        [],
    )
    .unwrap();
    for (chat, seq, t) in [
        ("c1", 1, "a"),
        ("c1", 2, "b"),
        ("c1", 3, "c"),
        ("c2", 1, "z"),
    ] {
        let json = serde_json::to_string(&ChatEvent::TextDone { text: t.into() }).unwrap();
        c.execute(
            "INSERT INTO chat_events(chat_id,seq,at,event) VALUES (?1,?2,'at',?3)",
            params![chat, seq, json],
        )
        .unwrap();
    }
    c.execute(
        "INSERT INTO settings(key,value) VALUES ('connections', ?1), ('chatTextSize','15')",
        [serde_json::json!([conn("conn-1", "Forge's")]).to_string()],
    )
    .unwrap();
    path
}

fn new_store(dir: &Path) -> ChatStore {
    ChatStore::open(&dir.join("chat.db")).unwrap()
}

#[test]
fn copies_chats_events_and_connections() {
    let dir = tempfile::tempdir().unwrap();
    let forge = forge_fixture(dir.path());
    let store = new_store(dir.path());
    assert_eq!(store.migrate_from_forge(&forge).unwrap(), 2);

    let c1 = store.get_chat("c1").unwrap();
    assert_eq!(c1.scope, "w1");
    assert_eq!(c1.title, "First");
    assert_eq!(c1.runtime, "claude-code");
    assert_eq!(c1.runtime_session_id.as_deref(), Some("sess-gone"));
    assert_eq!(c1.model.as_deref(), Some("opus"));
    assert_eq!(c1.connection.as_deref(), Some("conn-1"));
    assert_eq!(c1.status, ChatStatus::Idle);
    assert_eq!(c1.updated_at, "2026-01-01T00:00:00.000Z");
    assert_eq!(c1.primary_folder, None);
    assert!(c1.folders.is_empty());
    assert_eq!(c1.extra["prNumber"], 142);
    assert_eq!(c1.extra["prUrl"], "https://x/pull/142");
    assert_eq!(c1.extra["prState"], "Open");

    let c2 = store.get_chat("c2").unwrap();
    assert_eq!(c2.runtime, "codex");
    assert_eq!(c2.status, ChatStatus::Error);
    assert_eq!(c2.extra, serde_json::json!({}));

    let texts: Vec<_> = store
        .events_after("c1", 0)
        .unwrap()
        .into_iter()
        .map(|e| (e.seq, e.event))
        .collect();
    assert_eq!(
        texts,
        vec![
            (1, ChatEvent::TextDone { text: "a".into() }),
            (2, ChatEvent::TextDone { text: "b".into() }),
            (3, ChatEvent::TextDone { text: "c".into() }),
        ]
    );
    assert_eq!(store.events_after("c2", 0).unwrap().len(), 1);
    assert_eq!(
        connections(&store),
        serde_json::json!([conn("conn-1", "Forge's")])
    );
    assert_eq!(store.get("chatTextSize"), None);
}

#[test]
fn second_run_copies_nothing() {
    let dir = tempfile::tempdir().unwrap();
    let forge = forge_fixture(dir.path());
    let store = new_store(dir.path());
    assert_eq!(store.migrate_from_forge(&forge).unwrap(), 2);
    assert_eq!(store.migrate_from_forge(&forge).unwrap(), 0);
    assert_eq!(store.list_chats("w1").unwrap().len(), 2);
    assert_eq!(store.events_after("c1", 0).unwrap().len(), 3);
}

#[test]
fn a_store_with_a_new_chat_and_no_marker_still_gets_forges_chats() {
    let dir = tempfile::tempdir().unwrap();
    let forge = forge_fixture(dir.path());
    let store = new_store(dir.path());
    let mine = store.create_chat("mine", "claude-code", None, &[]).unwrap();
    assert_eq!(store.migrate_from_forge(&forge).unwrap(), 2);
    assert_eq!(store.get_chat(&mine.id).unwrap().scope, "mine");
    assert_eq!(store.get_chat("c1").unwrap().title, "First");
    assert_eq!(store.events_after("c1", 0).unwrap().len(), 3);
    assert_eq!(
        connections(&store),
        serde_json::json!([conn("conn-1", "Forge's")])
    );
    assert!(store.get(MIGRATED_FROM_FORGE).is_some());
}

#[test]
fn a_failed_first_copy_is_retried_even_after_a_chat_was_made() {
    let dir = tempfile::tempdir().unwrap();
    let forge = forge_fixture(dir.path());
    let store = new_store(dir.path());
    assert!(store
        .migrate_from_forge(&dir.path().join("nope.db"))
        .is_err());
    // The app keeps running and the user starts a chat.
    let mine = store.create_chat("w1", "claude-code", None, &[]).unwrap();
    assert_eq!(store.migrate_from_forge(&forge).unwrap(), 2);
    let ids: Vec<String> = store
        .list_chats("w1")
        .unwrap()
        .into_iter()
        .map(|c| c.id)
        .collect();
    assert_eq!(ids.len(), 3);
    assert!(ids.contains(&mine.id));
}

#[test]
fn chats_already_in_the_store_are_not_duplicated_and_their_events_not_doubled() {
    let dir = tempfile::tempdir().unwrap();
    let forge = forge_fixture(dir.path());
    let store = new_store(dir.path());
    // c1 is already here (e.g. copied by an earlier build without the
    // marker), with its own history.
    {
        let raw = Connection::open(dir.path().join("chat.db")).unwrap();
        raw.execute(
            "INSERT INTO chats(id, scope, title, runtime, status, extra, created_at, updated_at)
             VALUES ('c1', 'w1', 'Mine now', 'claude-code', 'idle', '{}', 't', 'u')",
            [],
        )
        .unwrap();
    }
    store
        .append_event(
            "c1",
            &ChatEvent::TextDone {
                text: "kept".into(),
            },
        )
        .unwrap();
    assert_eq!(store.migrate_from_forge(&forge).unwrap(), 1);
    assert_eq!(store.list_chats("w1").unwrap().len(), 2);
    let c1 = store.get_chat("c1").unwrap();
    assert_eq!(c1.title, "Mine now");
    let events: Vec<_> = store
        .events_after("c1", 0)
        .unwrap()
        .into_iter()
        .map(|e| e.event)
        .collect();
    assert_eq!(
        events,
        vec![ChatEvent::TextDone {
            text: "kept".into()
        }]
    );
    assert_eq!(store.events_after("c2", 0).unwrap().len(), 1);
}

#[test]
fn a_missing_forge_database_is_an_error_and_is_not_created() {
    let dir = tempfile::tempdir().unwrap();
    let store = new_store(dir.path());
    let missing = dir.path().join("nope.db");
    assert!(store.migrate_from_forge(&missing).is_err());
    assert!(!missing.exists());
}

#[test]
fn the_forge_database_is_left_untouched() {
    let dir = tempfile::tempdir().unwrap();
    let forge = forge_fixture(dir.path());
    let before = std::fs::read(&forge).unwrap();
    new_store(dir.path()).migrate_from_forge(&forge).unwrap();
    assert_eq!(std::fs::read(&forge).unwrap(), before);
}

#[test]
fn an_older_forge_schema_without_pr_or_connection_columns_migrates() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("old.db");
    let c = Connection::open(&path).unwrap();
    c.execute_batch(
        "CREATE TABLE chats (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, title TEXT NOT NULL,
           runtime TEXT NOT NULL DEFAULT 'claude-code', runtime_session_id TEXT NULL, model TEXT NULL,
           status TEXT NOT NULL DEFAULT 'idle', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
         CREATE TABLE chat_events (id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id TEXT NOT NULL,
           seq INTEGER NOT NULL, at TEXT NOT NULL, event TEXT NOT NULL);
         CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
         INSERT INTO chats(id,workspace_id,title,created_at,updated_at) VALUES ('o','w','Old','t','u');",
    )
    .unwrap();
    drop(c);
    let store = new_store(dir.path());
    assert_eq!(store.migrate_from_forge(&path).unwrap(), 1);
    let chat = store.get_chat("o").unwrap();
    assert_eq!(chat.connection, None);
    assert_eq!(chat.extra, serde_json::json!({}));
}

/// Review Focus 1: Forge's session ids can point at sessions the new runtime
/// no longer has. The chat must still open with its history, and the
/// supervisor must be able to drop the dead session so the next send starts
/// a fresh one.
#[test]
fn a_migrated_chat_with_a_missing_session_opens_and_can_start_a_new_one() {
    let dir = tempfile::tempdir().unwrap();
    let forge = forge_fixture(dir.path());
    let store = new_store(dir.path());
    store.migrate_from_forge(&forge).unwrap();

    let chat = store.get_chat("c1").unwrap();
    assert_eq!(chat.runtime_session_id.as_deref(), Some("sess-gone"));
    assert_eq!(store.events_after("c1", 0).unwrap().len(), 3);

    // The runtime reports the session is gone: clear it, then record the new one.
    store.set_session("c1", None).unwrap();
    assert_eq!(store.get_chat("c1").unwrap().runtime_session_id, None);
    store.set_session("c1", Some("sess-new")).unwrap();
    assert_eq!(
        store.get_chat("c1").unwrap().runtime_session_id.as_deref(),
        Some("sess-new")
    );
    // History survives and new events continue the sequence.
    assert_eq!(
        store
            .append_event("c1", &ChatEvent::TextDone { text: "d".into() })
            .unwrap(),
        4
    );
}

fn set_forge_connections(forge: &Path, value: serde_json::Value) {
    Connection::open(forge)
        .unwrap()
        .execute(
            "UPDATE settings SET value = ?1 WHERE key = 'connections'",
            [value.to_string()],
        )
        .unwrap();
}

fn connections(store: &ChatStore) -> serde_json::Value {
    serde_json::from_str(&store.get("connections").unwrap()).unwrap()
}

#[test]
fn retry_after_new_connection_imports_nonconflicting_legacy_connections() {
    // The first copy failed, then the user saved a connection: the retry keeps
    // it and still brings Forge's, so the copied chats can run on theirs.
    let dir = tempfile::tempdir().unwrap();
    let forge = forge_fixture(dir.path());
    let store = new_store(dir.path());
    assert!(store
        .migrate_from_forge(&dir.path().join("nope.db"))
        .is_err());
    store
        .set(
            "connections",
            &serde_json::json!([conn("mine", "Mine")]).to_string(),
        )
        .unwrap();
    assert_eq!(store.migrate_from_forge(&forge).unwrap(), 2);
    let ids: Vec<_> = list(&store).into_iter().map(|c| c.id).collect();
    assert_eq!(ids, ["mine", "conn-1"]);
    assert_eq!(
        store.get_chat("c1").unwrap().connection.as_deref(),
        Some("conn-1")
    );
}

#[test]
fn conflicting_id_keeps_current_entry() {
    let dir = tempfile::tempdir().unwrap();
    let forge = forge_fixture(dir.path());
    set_forge_connections(
        &forge,
        serde_json::json!([conn("conn-1", "Forge's"), conn("conn-2", "Other")]),
    );
    let store = new_store(dir.path());
    store
        .set(
            "connections",
            &serde_json::json!([conn("conn-1", "Mine")]).to_string(),
        )
        .unwrap();
    assert_eq!(store.migrate_from_forge(&forge).unwrap(), 2);
    assert_eq!(
        connections(&store),
        serde_json::json!([conn("conn-1", "Mine"), conn("conn-2", "Other")])
    );
}

#[test]
fn malformed_legacy_connections_are_kept_aside_and_a_save_keeps_everything() {
    // Review I-1: one bad legacy entry must never reach the live list, where
    // it would make every connection unreadable and the next save wipe them.
    let dir = tempfile::tempdir().unwrap();
    let forge = forge_fixture(dir.path());
    let bad = serde_json::json!({ "id": "broken", "name": "No style" });
    set_forge_connections(&forge, serde_json::json!([conn("conn-1", "Forge's"), bad]));
    let store = new_store(dir.path());
    store
        .set(
            "connections",
            &serde_json::json!([conn("mine", "Mine")]).to_string(),
        )
        .unwrap();
    assert_eq!(store.migrate_from_forge(&forge).unwrap(), 2);
    let ids: Vec<_> = list(&store).into_iter().map(|c| c.id).collect();
    assert_eq!(ids, ["mine", "conn-1"]);
    let aside: serde_json::Value =
        serde_json::from_str(&store.get(UNREADABLE_FORGE_CONNECTIONS).unwrap()).unwrap();
    assert_eq!(aside, serde_json::json!([bad]));
    // A later save keeps every connection.
    let new: ChatConnection = serde_json::from_value(conn("", "New")).unwrap();
    save(&store, &MemorySecrets::default(), new, None).unwrap();
    let names: Vec<_> = list(&store).into_iter().map(|c| c.name).collect();
    assert_eq!(names, ["Mine", "Forge's", "New"]);
}

#[test]
fn connections_survive_a_later_run_when_forge_had_no_chats() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("empty-forge.db");
    let c = Connection::open(&path).unwrap();
    c.execute_batch(FORGE_SCHEMA).unwrap();
    c.execute(
        "INSERT INTO settings(key,value) VALUES ('connections', ?1)",
        [serde_json::json!([conn("old", "Old")]).to_string()],
    )
    .unwrap();
    drop(c);
    let store = new_store(dir.path());
    assert_eq!(store.migrate_from_forge(&path).unwrap(), 0);
    // The user replaces the list in the plugin, then relaunches.
    let mine = serde_json::json!([conn("new", "New")]);
    store.set("connections", &mine.to_string()).unwrap();
    assert_eq!(store.migrate_from_forge(&path).unwrap(), 0);
    assert_eq!(connections(&store), mine);
}

#[test]
fn migrates_from_a_wal_mode_forge_database() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("wal.db");
    {
        let c = Connection::open(&path).unwrap();
        c.pragma_update(None, "journal_mode", "WAL").unwrap();
        c.execute_batch(FORGE_SCHEMA).unwrap();
        c.execute_batch(
            "INSERT INTO workspaces(id,name,created_at,updated_at) VALUES ('ws','W','t','t');
             INSERT INTO chats(id,workspace_id,title,created_at,updated_at) VALUES ('w','ws','Wal','t','u');
             INSERT INTO settings(key,value) VALUES ('connections','[{\"id\":\"w1\",\"name\":\"W\",\"style\":\"anthropic\",\"baseUrl\":\"https://example.com\",\"signIn\":\"none\"}]');",
        )
        .unwrap();
        let json = serde_json::to_string(&ChatEvent::TextDone { text: "x".into() }).unwrap();
        c.execute(
            "INSERT INTO chat_events(chat_id,seq,at,event) VALUES ('w',1,'a',?1)",
            [json],
        )
        .unwrap();
    }
    // Simulate Forge having exited: no -wal/-shm left beside the database.
    let store = new_store(dir.path());
    assert_eq!(store.migrate_from_forge(&path).unwrap(), 1);
    assert_eq!(store.events_after("w", 0).unwrap().len(), 1);
    assert_eq!(connections(&store), serde_json::json!([conn("w1", "W")]));
}

#[test]
fn migrates_from_a_wal_database_while_forge_still_has_it_open() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("live.db");
    let live = Connection::open(&path).unwrap();
    live.pragma_update(None, "journal_mode", "WAL").unwrap();
    live.execute_batch(FORGE_SCHEMA).unwrap();
    live.execute_batch(
        "INSERT INTO workspaces(id,name,created_at,updated_at) VALUES ('ws','W','t','t');
         INSERT INTO chats(id,workspace_id,title,created_at,updated_at) VALUES ('l','ws','Live','t','u');
         INSERT INTO settings(key,value) VALUES ('connections','[{\"id\":\"w2\",\"name\":\"W\",\"style\":\"anthropic\",\"baseUrl\":\"https://example.com\",\"signIn\":\"none\"}]');",
    )
    .unwrap();
    let store = new_store(dir.path());
    assert_eq!(store.migrate_from_forge(&path).unwrap(), 1);
    assert_eq!(connections(&store), serde_json::json!([conn("w2", "W")]));
    drop(live);
}

#[test]
fn a_sql_error_reading_connections_surfaces() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("bad.db");
    let c = Connection::open(&path).unwrap();
    c.execute_batch(
        "CREATE TABLE chats (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, title TEXT NOT NULL,
           runtime TEXT NOT NULL DEFAULT 'claude-code', runtime_session_id TEXT NULL, model TEXT NULL,
           status TEXT NOT NULL DEFAULT 'idle', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
         CREATE TABLE settings (key TEXT PRIMARY KEY, other TEXT);",
    )
    .unwrap();
    drop(c);
    let store = new_store(dir.path());
    assert!(store.migrate_from_forge(&path).is_err());
}

#[test]
fn deleted_chats_are_not_copied_again() {
    let dir = tempfile::tempdir().unwrap();
    let forge = forge_fixture(dir.path());
    let store = new_store(dir.path());
    assert_eq!(store.migrate_from_forge(&forge).unwrap(), 2);
    store.delete_chat("c1").unwrap();
    store.delete_chat("c2").unwrap();
    // The store is empty again, but the copy has been made once.
    assert_eq!(store.migrate_from_forge(&forge).unwrap(), 0);
    assert!(store.get_chat("c1").is_err());
    assert!(store.list_chats("w1").unwrap().is_empty());
}

#[test]
fn after_the_copy_new_chats_never_bring_forges_back() {
    let dir = tempfile::tempdir().unwrap();
    let forge = forge_fixture(dir.path());
    let store = new_store(dir.path());
    assert_eq!(store.migrate_from_forge(&forge).unwrap(), 2);
    store.delete_chat("c1").unwrap();
    store.delete_chat("c2").unwrap();
    store.create_chat("w1", "claude-code", None, &[]).unwrap();
    assert_eq!(store.migrate_from_forge(&forge).unwrap(), 0);
    assert!(store.get_chat("c1").is_err());
    assert_eq!(store.list_chats("w1").unwrap().len(), 1);
}

#[test]
fn the_marker_is_set_by_the_copy_and_a_failed_copy_leaves_none() {
    let dir = tempfile::tempdir().unwrap();
    let forge = forge_fixture(dir.path());
    let store = new_store(dir.path());
    assert!(store
        .migrate_from_forge(&dir.path().join("nope.db"))
        .is_err());
    assert_eq!(store.get(MIGRATED_FROM_FORGE), None);
    assert_eq!(store.migrate_from_forge(&forge).unwrap(), 2);
    assert!(store.get(MIGRATED_FROM_FORGE).is_some());
}
