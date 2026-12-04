use std::path::{Path, PathBuf};

use serde_json::json;
use tauri_plugin_voltron_chat::settings::SettingsStore;
use tauri_plugin_voltron_chat::store::{ChatStatus, ChatStore, StoreError};

fn temp_store() -> (tempfile::TempDir, ChatStore) {
    let dir = tempfile::tempdir().unwrap();
    let store = ChatStore::open(&dir.path().join("chat.db")).unwrap();
    (dir, store)
}

#[test]
fn create_chat_round_trips_its_fields() {
    let (_d, store) = temp_store();
    let chat = store
        .create_chat(
            "ws-1",
            "claude-code",
            Some(Path::new("/a")),
            &[PathBuf::from("/a"), PathBuf::from("/b")],
        )
        .unwrap();
    assert_eq!(chat.scope, "ws-1");
    assert_eq!(chat.runtime, "claude-code");
    assert_eq!(chat.title, "New chat");
    assert_eq!(chat.status, ChatStatus::Idle);
    assert_eq!(chat.primary_folder, Some(PathBuf::from("/a")));
    assert_eq!(chat.folders, vec![PathBuf::from("/a"), PathBuf::from("/b")]);
    assert_eq!(chat.extra, json!({}));
    assert_eq!(chat.runtime_session_id, None);
    assert_eq!(store.get_chat(&chat.id).unwrap(), chat);
}

#[test]
fn create_chat_without_a_primary_folder() {
    let (_d, store) = temp_store();
    let chat = store.create_chat("s", "codex", None, &[]).unwrap();
    assert_eq!(chat.primary_folder, None);
    assert!(chat.folders.is_empty());
    assert_eq!(store.get_chat(&chat.id).unwrap().runtime, "codex");
}

#[test]
fn get_missing_chat_is_not_found() {
    let (_d, store) = temp_store();
    assert!(matches!(
        store.get_chat("nope"),
        Err(StoreError::NotFound(_))
    ));
}

#[test]
fn list_chats_is_scoped_and_newest_first() {
    let (_d, store) = temp_store();
    let first = store.create_chat("a", "claude-code", None, &[]).unwrap();
    std::thread::sleep(std::time::Duration::from_millis(5));
    store.create_chat("a", "claude-code", None, &[]).unwrap();
    store.create_chat("b", "claude-code", None, &[]).unwrap();
    std::thread::sleep(std::time::Duration::from_millis(5));
    store.rename_chat(&first.id, "first, renamed").unwrap();
    let titles: Vec<String> = store
        .list_chats("a")
        .unwrap()
        .into_iter()
        .map(|c| c.title)
        .collect();
    assert_eq!(titles, vec!["first, renamed", "New chat"]);
    assert_eq!(store.list_chats("b").unwrap().len(), 1);
    assert!(store.list_chats("none").unwrap().is_empty());
}

#[test]
fn rename_requires_an_existing_chat() {
    let (_d, store) = temp_store();
    assert!(matches!(
        store.rename_chat("nope", "x"),
        Err(StoreError::NotFound(_))
    ));
}

#[test]
fn session_and_status_round_trip() {
    let (_d, store) = temp_store();
    let chat = store.create_chat("s", "claude-code", None, &[]).unwrap();
    store.set_session(&chat.id, Some("sess-123")).unwrap();
    store.set_status(&chat.id, ChatStatus::Running).unwrap();
    let got = store.get_chat(&chat.id).unwrap();
    assert_eq!(got.runtime_session_id.as_deref(), Some("sess-123"));
    assert_eq!(got.status, ChatStatus::Running);
    store.set_session(&chat.id, None).unwrap();
    assert_eq!(store.get_chat(&chat.id).unwrap().runtime_session_id, None);
}

#[test]
fn every_status_survives_a_round_trip() {
    let (_d, store) = temp_store();
    let chat = store.create_chat("s", "claude-code", None, &[]).unwrap();
    for s in [
        ChatStatus::Running,
        ChatStatus::NeedsInput,
        ChatStatus::Error,
        ChatStatus::Idle,
    ] {
        store.set_status(&chat.id, s).unwrap();
        assert_eq!(store.get_chat(&chat.id).unwrap().status, s);
    }
}

#[test]
fn folders_and_extra_can_be_replaced() {
    let (_d, store) = temp_store();
    let chat = store.create_chat("s", "claude-code", None, &[]).unwrap();
    store
        .set_folders(&chat.id, Some(Path::new("/x")), &[PathBuf::from("/x")])
        .unwrap();
    store
        .set_extra(&chat.id, &json!({"prNumber": 7, "prUrl": "u"}))
        .unwrap();
    let got = store.get_chat(&chat.id).unwrap();
    assert_eq!(got.primary_folder, Some(PathBuf::from("/x")));
    assert_eq!(got.folders, vec![PathBuf::from("/x")]);
    assert_eq!(got.extra["prNumber"], 7);
}

#[test]
fn model_and_connection_choice_is_kept() {
    let (_d, store) = temp_store();
    let chat = store.create_chat("s", "claude-code", None, &[]).unwrap();
    store
        .set_choice(&chat.id, Some("opus"), Some("conn-1"))
        .unwrap();
    let got = store.get_chat(&chat.id).unwrap();
    assert_eq!(got.model.as_deref(), Some("opus"));
    assert_eq!(got.connection.as_deref(), Some("conn-1"));
}

#[test]
fn runtime_can_change_only_before_its_session_exists() {
    let (_d, store) = temp_store();
    let chat = store.create_chat("s", "claude-code", None, &[]).unwrap();
    store.set_runtime(&chat.id, "codex").unwrap();
    assert_eq!(store.get_chat(&chat.id).unwrap().runtime, "codex");
    assert!(store.set_runtime(&chat.id, "bogus").is_err());
    store.set_session(&chat.id, Some("t1")).unwrap();
    assert!(store.set_runtime(&chat.id, "claude-code").is_err());
    assert_eq!(store.get_chat(&chat.id).unwrap().runtime, "codex");
}

#[test]
fn delete_chat_removes_it_and_its_events() {
    let (_d, store) = temp_store();
    let chat = store.create_chat("s", "claude-code", None, &[]).unwrap();
    store
        .append_event(
            &chat.id,
            &tauri_plugin_voltron_chat::events::ChatEvent::TextDone { text: "hi".into() },
        )
        .unwrap();
    store.delete_chat(&chat.id).unwrap();
    assert!(store.list_chats("s").unwrap().is_empty());
    assert!(store.events_after(&chat.id, 0).unwrap().is_empty());
    assert!(matches!(
        store.delete_chat(&chat.id),
        Err(StoreError::NotFound(_))
    ));
}

#[test]
fn settings_round_trip_through_the_trait() {
    let (_d, store) = temp_store();
    assert_eq!(SettingsStore::get(&store, "k"), None);
    SettingsStore::set(&store, "k", "1").unwrap();
    SettingsStore::set(&store, "k", "2").unwrap();
    assert_eq!(SettingsStore::get(&store, "k").as_deref(), Some("2"));
}

#[test]
fn reopening_keeps_data() {
    let dir = tempfile::tempdir().unwrap();
    let db = dir.path().join("chat.db");
    let id = {
        let store = ChatStore::open(&db).unwrap();
        store.create_chat("s", "claude-code", None, &[]).unwrap().id
    };
    let store = ChatStore::open(&db).unwrap();
    assert_eq!(store.get_chat(&id).unwrap().scope, "s");
}

#[test]
fn reset_running_chats_closes_turns_left_open_by_a_quit() {
    let (_d, store) = temp_store();
    let busy = store.create_chat("s", "claude-code", None, &[]).unwrap();
    let calm = store.create_chat("s", "claude-code", None, &[]).unwrap();
    store.set_status(&busy.id, ChatStatus::Running).unwrap();
    assert_eq!(store.reset_running_chats().unwrap(), 1);
    assert_eq!(store.get_chat(&busy.id).unwrap().status, ChatStatus::Idle);
    let events = store.events_after(&busy.id, 0).unwrap();
    assert!(matches!(
        events.last().unwrap().event,
        tauri_plugin_voltron_chat::events::ChatEvent::TurnFinished { stopped: true, .. }
    ));
    assert!(store.events_after(&calm.id, 0).unwrap().is_empty());
}

#[test]
fn chat_serializes_camel_case() {
    let (_d, store) = temp_store();
    let chat = store.create_chat("s", "claude-code", None, &[]).unwrap();
    let v = serde_json::to_value(&chat).unwrap();
    assert!(v.get("runtimeSessionId").is_some());
    assert!(v.get("primaryFolder").is_some());
    assert!(v.get("updatedAt").is_some());
    assert!(v.get("scope").is_some());
    assert_eq!(v["status"], "idle");
}
