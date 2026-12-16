//! The command bodies, as plain functions over the supervisor and store (no
//! window). The `#[tauri::command]` wrappers only extract state.

mod common;

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use common::{turns, Env};
use serde_json::json;
use tauri_plugin_voltron_chat::events::{Attachment, ChatEvent};
use tauri_plugin_voltron_chat::handlers as h;
use tauri_plugin_voltron_chat::mcp;
use tauri_plugin_voltron_chat::secrets::{MemorySecrets, Secrets};
use tauri_plugin_voltron_chat::store::{ChatStatus, ChatStore};
use tauri_plugin_voltron_chat::supervisor::SendOptions;

fn store() -> (tempfile::TempDir, ChatStore) {
    let dir = tempfile::tempdir().unwrap();
    let s = ChatStore::open(&dir.path().join("chats.sqlite")).unwrap();
    (dir, s)
}

fn png() -> Vec<u8> {
    let mut v = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
    v.extend(3u32.to_be_bytes());
    v.extend(2u32.to_be_bytes());
    v.extend([8, 2, 0, 0, 0, 0, 0, 0, 0]);
    v
}

#[test]
fn chats_are_created_listed_renamed_and_read_back() {
    let (_d, s) = store();
    let a = h::chat_create(
        &s,
        "ws-1",
        "codex",
        Some(PathBuf::from("/tmp/a")),
        vec![PathBuf::from("/tmp/b")],
    )
    .unwrap();
    assert_eq!(a.scope, "ws-1");
    assert_eq!(a.runtime, "codex");
    assert_eq!(a.primary_folder, Some(PathBuf::from("/tmp/a")));
    assert_eq!(a.folders, vec![PathBuf::from("/tmp/b")]);
    h::chat_create(&s, "ws-2", "claude-code", None, vec![]).unwrap();
    assert_eq!(h::chat_list(&s, "ws-1").unwrap().len(), 1);
    h::chat_rename(&s, &a.id, "Plan").unwrap();
    assert_eq!(h::chat_get(&s, &a.id).unwrap().title, "Plan");
    assert!(h::chat_get(&s, "nope").is_err());
    assert!(h::chat_create(&s, "ws-1", "gpt", None, vec![]).is_err());
}

#[test]
fn set_runtime_and_extra_return_the_updated_chat() {
    let (_d, s) = store();
    let c = h::chat_create(&s, "s", "claude-code", None, vec![]).unwrap();
    assert_eq!(
        h::chat_set_runtime(&s, &c.id, "codex").unwrap().runtime,
        "codex"
    );
    let extra = json!({"prNumber": 7});
    assert_eq!(h::chat_set_extra(&s, &c.id, &extra).unwrap().extra, extra);
    assert!(h::chat_set_runtime(&s, &c.id, "bogus").is_err());
}

#[test]
fn events_come_back_after_a_seq() {
    let (_d, s) = store();
    let c = h::chat_create(&s, "s", "claude-code", None, vec![]).unwrap();
    for t in ["a", "b", "c"] {
        s.append_event(
            &c.id,
            &ChatEvent::UserMessage {
                text: t.into(),
                queued: false,
                attachments: vec![],
            },
        )
        .unwrap();
    }
    assert_eq!(h::chat_events(&s, &c.id, None).unwrap().len(), 3);
    let rest = h::chat_events(&s, &c.id, Some(2)).unwrap();
    assert_eq!(rest.len(), 1);
    assert_eq!(rest[0].seq, 3);
}

#[test]
fn send_runs_a_turn_and_too_many_attachments_are_refused() {
    let env = Env::new("replay", "two_messages.jsonl");
    let one = Attachment {
        path: "/a.png".into(),
        media_type: "image/png".into(),
        width: 1,
        height: 1,
    };
    let err = h::chat_send(
        &env.sup,
        &env.chat.id,
        "hi",
        vec![one; 21],
        SendOptions::default(),
    )
    .unwrap_err();
    assert!(err.contains("at most 20"), "{err}");
    h::chat_send(&env.sup, &env.chat.id, "hi", vec![], SendOptions::default()).unwrap();
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    env.wait_status(ChatStatus::Idle);
}

#[test]
fn steer_and_stop_reach_the_supervisor() {
    let env = Env::new("steer", "simple_read.jsonl");
    h::chat_send(
        &env.sup,
        &env.chat.id,
        "one",
        vec![],
        SendOptions::default(),
    )
    .unwrap();
    env.wait_status(ChatStatus::Running);
    h::chat_steer(&env.sup, &env.chat.id, "two").unwrap();
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    assert!(env
        .events()
        .iter()
        .any(|e| matches!(e.event, ChatEvent::MessageSteered)));

    let hang = Env::new("hang", "simple_read.jsonl");
    h::chat_send(
        &hang.sup,
        &hang.chat.id,
        "go",
        vec![],
        SendOptions::default(),
    )
    .unwrap();
    hang.wait_status(ChatStatus::Running);
    h::chat_stop(&hang.sup, &hang.chat.id).unwrap();
    hang.wait_status(ChatStatus::Idle);
}

#[test]
fn folders_set_updates_the_chat_and_delete_removes_it() {
    let env = Env::new("replay", "two_messages.jsonl");
    let extra = env.dir.path().join("extra");
    std::fs::create_dir_all(&extra).unwrap();
    let chat = h::chat_folders_set(
        &env.sup,
        &env.chat.id,
        Some(env.ws.clone()),
        vec![extra.clone()],
    )
    .unwrap();
    assert_eq!(chat.primary_folder, Some(env.ws.clone()));
    assert_eq!(chat.folders, vec![extra]);
    h::chat_delete(&env.sup, &env.chat.id).unwrap();
    assert!(h::chat_get(&env.store, &env.chat.id).is_err());
    assert_eq!(
        *env.hooks.deleted.lock().unwrap(),
        vec![env.chat.id.clone()]
    );
}

#[test]
fn access_requests_are_listed_and_answered() {
    let env = Env::new("replay", "two_messages.jsonl");
    let outside = env.dir.path().join("outside");
    std::fs::create_dir_all(&outside).unwrap();
    let socket = env.sup.access_socket().unwrap();
    let (id, path) = (env.chat.id.clone(), outside.display().to_string());
    let asker = std::thread::spawn(move || mcp::ask_app(&socket, &id, &path, "need it"));
    let (_, req) = env.sink.wait_access(1);
    let pending = h::chat_pending_access(&env.sup, &env.chat.id);
    assert_eq!(pending, vec![req.clone()]);
    h::access_respond(&env.sup, &env.chat.id, &req.id, true).unwrap();
    assert!(asker.join().unwrap().unwrap().allowed);
    assert!(h::chat_pending_access(&env.sup, &env.chat.id).is_empty());
    assert!(h::access_respond(&env.sup, &env.chat.id, "gone", true).is_err());
    let chat = h::chat_get(&env.store, &env.chat.id).unwrap();
    // The real folder is granted (temp folders sit behind /var -> /private/var).
    let outside = outside.canonicalize().unwrap();
    assert!(chat.folders.contains(&outside) || chat.primary_folder.as_ref() == Some(&outside));
}

#[test]
fn attachments_are_saved_by_name_and_validated() {
    let dir = tempfile::tempdir().unwrap();
    let a = h::attachment_save(dir.path(), None, "shot.PNG", &png()).unwrap();
    assert_eq!(a.media_type, "image/png");
    assert_eq!((a.width, a.height), (3, 2));
    assert!(std::path::Path::new(&a.path).starts_with(dir.path()));
    assert!(std::fs::read(&a.path).unwrap() == png());
    let b = h::attachment_save(dir.path(), Some("01CHAT"), "x.jpeg", &png());
    // The bytes are PNG but the name says JPEG: still a readable image.
    assert_eq!(b.unwrap().media_type, "image/jpeg");
    assert!(h::attachment_save(dir.path(), None, "notes.txt", b"hi").is_err());
    assert!(h::attachment_save(dir.path(), None, "noext", &png()).is_err());
    assert!(h::attachment_save(dir.path(), None, "a.png", b"not an image").is_err());
}

#[test]
fn agents_status_reports_both_agents_and_serializes_to_claude_and_codex() {
    let s = h::agents_status("/nonexistent");
    assert!(!s.claude.installed);
    assert!(!s.codex.installed);
    let v = serde_json::to_value(&s).unwrap();
    assert_eq!(v["claude"]["installed"], false);
    assert_eq!(v["codex"]["installed"], false);
    assert!(v["claude"].get("loggedIn").is_some());
    assert!(v["codex"].get("signedIn").is_some());
}

#[test]
fn agents_config_scans_the_supervisors_agents_folder() {
    let env = Env::new("replay", "two_messages.jsonl");
    // Without ~/.agents configured there is nothing to offer.
    let none = h::agents_config(&env.sup);
    assert!(!none.exists);
    assert!(none.commands.is_empty() && none.skills.is_empty());

    let agents = env.dir.path().join(".agents");
    let claude = env.dir.path().join(".claude");
    std::fs::create_dir_all(agents.join("skills/review")).unwrap();
    std::fs::write(
        agents.join("skills/review/SKILL.md"),
        "---\nname: review\n---\n",
    )
    .unwrap();
    std::fs::create_dir_all(agents.join("commands")).unwrap();
    std::fs::write(agents.join("commands/ship.md"), "cmd").unwrap();
    let sup =
        env.supervisor()
            .with_agents_config(agents.clone(), claude, env.dir.path().join("plugin"));
    let cfg = h::agents_config(&sup);
    assert!(cfg.exists);
    assert_eq!(cfg.root, agents);
    assert_eq!(cfg.skills.len(), 1);
    assert_eq!(cfg.commands[0].name, "ship");
    let v = serde_json::to_value(&cfg).unwrap();
    assert_eq!(v["skills"][0]["name"], "review");
    assert_eq!(v["commands"][0]["source"], "Forge");
    assert!(v.get("agentsMd").is_some());
}

#[test]
fn agents_reload_ends_idle_chats_and_rescans() {
    let env = Env::new("replay", "two_messages.jsonl");
    h::chat_send(&env.sup, &env.chat.id, "hi", vec![], SendOptions::default()).unwrap();
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    env.wait_status(ChatStatus::Idle);
    assert_eq!(env.sup.child_pids().len(), 1);
    let cfg = h::agents_reload(&env.sup);
    assert!(!cfg.exists);
    assert!(env.sup.child_pids().is_empty());
}

fn connection(name: &str) -> tauri_plugin_voltron_chat::connections::Connection {
    serde_json::from_value(json!({
        "id": "", "name": name, "style": "anthropic",
        "baseUrl": "https://gateway.example.com", "signIn": "bearer"
    }))
    .unwrap()
}

#[test]
fn connections_are_saved_listed_and_deleted_with_their_keys() {
    let (_d, s) = store();
    let secrets = MemorySecrets::default();
    let saved =
        h::connection_save(&s, &secrets, &[], connection("Gateway"), Some("k1".into())).unwrap();
    assert!(saved.has_key);
    assert_eq!(secrets.get(&saved.connection.id).as_deref(), Some("k1"));
    let list = h::connections_list(&s, &secrets, &[]);
    assert_eq!(list.len(), 1);
    assert!(list[0].has_key);
    let v = serde_json::to_string(&list).unwrap();
    assert!(!v.contains("k1"));
    h::connection_delete(&s, &secrets, &[], &saved.connection.id).unwrap();
    assert!(h::connections_list(&s, &secrets, &[]).is_empty());
    assert!(secrets.get(&saved.connection.id).is_none());
    assert!(h::connection_save(&s, &secrets, &[], connection("  "), None).is_err());
}

fn builtin() -> tauri_plugin_voltron_chat::connections::Connection {
    serde_json::from_value(json!({
        "id": "app-gateway", "name": "App gateway", "style": "anthropic",
        "baseUrl": "http://localhost:4000/anthropic", "signIn": "none"
    }))
    .unwrap()
}

#[test]
fn builtin_connections_are_listed_first_marked_and_cannot_be_changed_or_removed() {
    let (_d, s) = store();
    let secrets = MemorySecrets::default();
    let builtins = [builtin()];
    let saved = h::connection_save(
        &s,
        &secrets,
        &builtins,
        connection("Mine"),
        Some("k1".into()),
    )
    .unwrap();
    assert!(!saved.builtin);
    let list = h::connections_list(&s, &secrets, &builtins);
    assert_eq!(list.len(), 2);
    assert_eq!(list[0].connection, builtin());
    assert!(list[0].builtin);
    assert!(!list[0].has_key);
    assert_eq!(list[1].connection.name, "Mine");
    assert!(!list[1].builtin);
    let json = serde_json::to_value(&list).unwrap();
    assert_eq!(json[0]["builtin"], json!(true));

    let mut edited = builtin();
    edited.base_url = "https://elsewhere.example.com".into();
    let err = h::connection_save(&s, &secrets, &builtins, edited, None).unwrap_err();
    assert!(err.contains("built in"), "{err}");
    let err = h::connection_delete(&s, &secrets, &builtins, "app-gateway").unwrap_err();
    assert!(err.contains("built in"), "{err}");
    assert_eq!(
        h::connections_list(&s, &secrets, &builtins)[0].connection,
        builtin()
    );
    // Nothing of it was written to the app's saved connections.
    assert_eq!(h::connections_list(&s, &secrets, &[]).len(), 1);
}

#[test]
fn a_connection_test_never_errors_an_unreachable_endpoint_is_a_result() {
    let (_d, s) = store();
    let secrets = MemorySecrets::default();
    let draft = serde_json::from_value(json!({
        "style": "openai", "baseUrl": "http://127.0.0.1:1", "signIn": "none"
    }))
    .unwrap();
    let r = h::connection_test(&s, &secrets, &draft, "/usr/bin:/bin");
    assert!(!r.reachable);
}

fn fake_codex() -> PathBuf {
    PathBuf::from(format!(
        "{}/tests/fake-codex-status.py",
        env!("CARGO_MANIFEST_DIR")
    ))
}

fn start_with(
    exit: &str,
) -> impl FnOnce() -> Result<Arc<tauri_plugin_voltron_chat::runtime::codex::status::Login>, String>
{
    let exit = exit.to_string();
    move || {
        tauri_plugin_voltron_chat::runtime::codex::status::Login::start(
            &fake_codex(),
            &[("FAKE_LOGIN_EXIT".into(), exit)],
        )
    }
}

#[test]
fn a_codex_login_that_finishes_is_ok_and_leaves_nothing_in_progress() {
    let logins = h::CodexLogin::default();
    h::codex_login_start(&logins, start_with("0"), Duration::from_secs(10)).unwrap();
    assert!(h::codex_login_url(&logins).is_none());
    h::codex_login_cancel(&logins);
}

#[test]
fn a_failed_codex_login_reports_it() {
    let logins = h::CodexLogin::default();
    let err = h::codex_login_start(&logins, start_with("1"), Duration::from_secs(10)).unwrap_err();
    assert!(err.contains("didn't finish"), "{err}");
}

#[test]
fn the_login_url_is_available_while_waiting_and_cancel_ends_the_wait() {
    let logins = Arc::new(h::CodexLogin::default());
    let l2 = logins.clone();
    let waiter = std::thread::spawn(move || {
        h::codex_login_start(&l2, start_with("wait"), Duration::from_secs(30))
    });
    let deadline = std::time::Instant::now() + Duration::from_secs(10);
    let url = loop {
        if let Some(u) = h::codex_login_url(&logins) {
            break u;
        }
        assert!(std::time::Instant::now() < deadline, "no sign-in url");
        std::thread::sleep(Duration::from_millis(50));
    };
    assert!(url.starts_with("https://auth.openai.com/"), "{url}");
    h::codex_login_cancel(&logins);
    let err = waiter.join().unwrap().unwrap_err();
    assert!(err.contains("cancelled"), "{err}");
    assert!(h::codex_login_url(&logins).is_none());
}

#[test]
fn a_second_login_cancels_the_first() {
    let logins = Arc::new(h::CodexLogin::default());
    let l2 = logins.clone();
    let first = std::thread::spawn(move || {
        h::codex_login_start(&l2, start_with("wait"), Duration::from_secs(30))
    });
    let deadline = std::time::Instant::now() + Duration::from_secs(10);
    while h::codex_login_url(&logins).is_none() {
        assert!(std::time::Instant::now() < deadline);
        std::thread::sleep(Duration::from_millis(50));
    }
    h::codex_login_start(&logins, start_with("0"), Duration::from_secs(10)).unwrap();
    assert!(first.join().unwrap().unwrap_err().contains("cancelled"));
}
