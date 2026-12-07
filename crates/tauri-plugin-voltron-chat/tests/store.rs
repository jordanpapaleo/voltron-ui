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
    store
        .append_event(
            &busy.id,
            &tauri_plugin_voltron_chat::events::ChatEvent::UserMessage {
                text: "a".into(),
                queued: false,
                attachments: vec![],
            },
        )
        .unwrap();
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

#[test]
fn startup_recovery_closes_all_unfinished_turns() {
    use tauri_plugin_voltron_chat::events::ChatEvent;
    use tauri_plugin_voltron_chat::store::unfinished_turns;
    let user = |text: &str, queued: bool| ChatEvent::UserMessage {
        text: text.into(),
        queued,
        attachments: vec![],
    };
    let (_d, store) = temp_store();
    let chat = store.create_chat("s", "claude-code", None, &[]).unwrap();
    // A finished turn, then a running one with two queued follow-ups, one of
    // which joined it (steered): two turns are left open.
    store
        .append_events(
            &chat.id,
            &[
                user("a", false),
                ChatEvent::TurnFinished {
                    input_tokens: 0,
                    output_tokens: 0,
                    context_window: 0,
                    cost_usd: 0.0,
                    stopped: false,
                    request_input_tokens: 0,
                    cache_read_tokens: 0,
                    cache_write_tokens: 0,
                },
                user("b", false),
                user("c", true),
                user("d", true),
                ChatEvent::MessageSteered,
            ],
        )
        .unwrap();
    store.set_status(&chat.id, ChatStatus::Running).unwrap();
    assert_eq!(
        unfinished_turns(&store.events_after(&chat.id, 0).unwrap()),
        2
    );
    assert_eq!(store.reset_running_chats().unwrap(), 1);
    let events = store.events_after(&chat.id, 0).unwrap();
    let stopped = events
        .iter()
        .filter(|e| matches!(e.event, ChatEvent::TurnFinished { stopped: true, .. }))
        .count();
    assert_eq!(stopped, 2);
    assert_eq!(unfinished_turns(&events), 0);
    assert_eq!(store.get_chat(&chat.id).unwrap().status, ChatStatus::Idle);
}

#[test]
fn startup_recovery_closes_unfinished_turns_of_a_chat_left_in_error() {
    use tauri_plugin_voltron_chat::events::ChatEvent;
    use tauri_plugin_voltron_chat::store::unfinished_turns;
    let (_d, store) = temp_store();
    let chat = store.create_chat("s", "claude-code", None, &[]).unwrap();
    let done = store.create_chat("s", "claude-code", None, &[]).unwrap();
    store
        .append_events(
            &chat.id,
            &[ChatEvent::UserMessage {
                text: "a".into(),
                queued: true,
                attachments: vec![],
            }],
        )
        .unwrap();
    store.set_status(&chat.id, ChatStatus::Error).unwrap();
    store.set_status(&done.id, ChatStatus::Error).unwrap();
    assert_eq!(store.reset_running_chats().unwrap(), 1);
    let events = store.events_after(&chat.id, 0).unwrap();
    assert_eq!(unfinished_turns(&events), 0);
    assert!(matches!(
        events.last().unwrap().event,
        ChatEvent::TurnFinished { stopped: true, .. }
    ));
    // Still shows its error; a chat with nothing open is left alone.
    assert_eq!(store.get_chat(&chat.id).unwrap().status, ChatStatus::Error);
    assert!(store.events_after(&done.id, 0).unwrap().is_empty());
}

fn connection(id: &str, name: &str) -> tauri_plugin_voltron_chat::connections::Connection {
    serde_json::from_value(json!({ "id": id, "name": name, "style": "anthropic",
        "baseUrl": "https://example.com", "signIn": "none" }))
    .unwrap()
}

#[test]
fn a_bad_connection_entry_hides_only_itself_and_a_save_keeps_it() {
    use tauri_plugin_voltron_chat::connections::{delete, list, save};
    use tauri_plugin_voltron_chat::secrets::MemorySecrets;
    let (_d, store) = temp_store();
    let raw = r#"[{"id":"a","name":"A","style":"anthropic","baseUrl":"https://example.com","signIn":"none"},{"id":"bad"},5]"#;
    store.set("connections", raw).unwrap();
    let ids: Vec<_> = list(&store).into_iter().map(|c| c.id).collect();
    assert_eq!(ids, ["a"]);
    save(&store, &MemorySecrets::default(), connection("", "B"), None).unwrap();
    let names: Vec<_> = list(&store).into_iter().map(|c| c.name).collect();
    assert_eq!(names, ["A", "B"]);
    // Every other entry is left exactly as it was.
    let after = store.get("connections").unwrap();
    assert!(after.starts_with(&raw[..raw.len() - 1]), "{after}");
    delete(&store, &MemorySecrets::default(), "a").unwrap();
    let after = store.get("connections").unwrap();
    assert!(after.starts_with(r#"[{"id":"bad"},5,"#), "{after}");
}

#[test]
fn a_future_shape_connection_survives_saving_another() {
    // A newer build's connection (new sign-in, extra field) that this build
    // can't read is kept byte for byte, and fields this build doesn't know
    // survive an edit of a connection it can read.
    use tauri_plugin_voltron_chat::connections::{list, save};
    use tauri_plugin_voltron_chat::secrets::MemorySecrets;
    let (_d, store) = temp_store();
    let future = r#"{"signIn":"oauth","id":"f","name":"Future","style":"anthropic","baseUrl":"https://f.example.com","headers":{"x-team":"1"}}"#;
    let known = r#"{"id":"k","name":"Known","style":"anthropic","baseUrl":"https://example.com","signIn":"none","headers":{"x-team":"2"}}"#;
    store
        .set("connections", &format!("[{future},{known}]"))
        .unwrap();
    let secrets = MemorySecrets::default();
    save(&store, &secrets, connection("", "Other"), None).unwrap();
    assert!(store.get("connections").unwrap().contains(future));
    // Renaming the known one keeps its unknown field.
    save(&store, &secrets, connection("k", "Renamed"), None).unwrap();
    let all: serde_json::Value = serde_json::from_str(&store.get("connections").unwrap()).unwrap();
    assert_eq!(all[1]["name"], "Renamed");
    assert_eq!(all[1]["headers"], json!({ "x-team": "2" }));
    assert!(store.get("connections").unwrap().contains(future));
    let names: Vec<_> = list(&store).into_iter().map(|c| c.name).collect();
    assert_eq!(names, ["Renamed", "Other"]);
}

#[test]
fn an_unreadable_connections_setting_is_never_overwritten() {
    use tauri_plugin_voltron_chat::connections::{delete, save};
    use tauri_plugin_voltron_chat::secrets::MemorySecrets;
    let (_d, store) = temp_store();
    store.set("connections", "{not a list").unwrap();
    let err = save(&store, &MemorySecrets::default(), connection("", "B"), None).unwrap_err();
    assert!(err.contains("can't be read"), "{err}");
    assert!(delete(&store, &MemorySecrets::default(), "a").is_err());
    assert_eq!(store.get("connections").as_deref(), Some("{not a list"));
}

#[test]
fn a_running_chat_with_no_open_turn_is_marked_idle_without_another_finish() {
    // Review M-7: a crash between storing the finish and marking idle.
    use tauri_plugin_voltron_chat::events::ChatEvent;
    let (_d, store) = temp_store();
    let chat = store.create_chat("s", "claude-code", None, &[]).unwrap();
    store.set_status(&chat.id, ChatStatus::Running).unwrap();
    assert_eq!(store.reset_running_chats().unwrap(), 1);
    assert_eq!(store.get_chat(&chat.id).unwrap().status, ChatStatus::Idle);
    assert!(!store
        .events_after(&chat.id, 0)
        .unwrap()
        .iter()
        .any(|e| matches!(e.event, ChatEvent::TurnFinished { .. })));
}

#[test]
fn legacy_added_folders_are_pinned_to_their_real_folders_once() {
    // Review M-1: folders granted before access approvals resolved symlinks
    // may be stored as a link's name; a link retargeted later would widen
    // the grant. Startup pins each to its real folder, once.
    let (d, store) = temp_store();
    let real = d.path().join("real");
    let other = d.path().join("other");
    std::fs::create_dir_all(&real).unwrap();
    std::fs::create_dir_all(&other).unwrap();
    let link = d.path().join("link");
    std::os::unix::fs::symlink(&real, &link).unwrap();
    let chat = store.create_chat("s", "claude-code", None, &[]).unwrap();
    let primary = d.path().join("ws-link");
    std::os::unix::fs::symlink(&other, &primary).unwrap();
    store
        .set_folders(&chat.id, Some(&primary), &[link.clone(), real.clone()])
        .unwrap();
    assert_eq!(store.pin_added_folders_once().unwrap(), 1);
    let after = store.get_chat(&chat.id).unwrap();
    // The link and its target are one folder now.
    assert_eq!(after.folders, vec![real.canonicalize().unwrap()]);
    // The app's primary folder is the app's: left alone.
    assert_eq!(after.primary_folder, Some(primary));
    // Once: a later retarget isn't followed.
    std::fs::remove_file(&link).unwrap();
    std::os::unix::fs::symlink(&other, &link).unwrap();
    store
        .set_folders(
            &chat.id,
            after.primary_folder.as_deref(),
            std::slice::from_ref(&link),
        )
        .unwrap();
    assert_eq!(store.pin_added_folders_once().unwrap(), 0);
    assert_eq!(store.get_chat(&chat.id).unwrap().folders, vec![link]);
}

#[test]
fn a_folder_that_cant_be_resolved_yet_is_pinned_on_a_later_launch() {
    // Review M-d: a cloud folder not mounted at first launch.
    let (d, store) = temp_store();
    let target = d.path().join("cloud");
    let link = d.path().join("dropbox");
    std::os::unix::fs::symlink(&target, &link).unwrap();
    let chat = store.create_chat("s", "claude-code", None, &[]).unwrap();
    store
        .set_folders(&chat.id, None, std::slice::from_ref(&link))
        .unwrap();
    assert_eq!(store.pin_added_folders_once().unwrap(), 0);
    assert_eq!(
        store.get_chat(&chat.id).unwrap().folders,
        vec![link.clone()]
    );
    // Mounted by the next launch: pinned then.
    std::fs::create_dir_all(&target).unwrap();
    assert_eq!(store.pin_added_folders_once().unwrap(), 1);
    let pinned = vec![target.canonicalize().unwrap()];
    assert_eq!(store.get_chat(&chat.id).unwrap().folders, pinned);
    // Everything resolved, so that was the last time.
    let elsewhere = d.path().join("elsewhere");
    std::fs::create_dir_all(&elsewhere).unwrap();
    std::fs::remove_file(&link).unwrap();
    std::os::unix::fs::symlink(&elsewhere, &link).unwrap();
    store
        .set_folders(&chat.id, None, std::slice::from_ref(&link))
        .unwrap();
    assert_eq!(store.pin_added_folders_once().unwrap(), 0);
    assert_eq!(store.get_chat(&chat.id).unwrap().folders, vec![link]);
}
