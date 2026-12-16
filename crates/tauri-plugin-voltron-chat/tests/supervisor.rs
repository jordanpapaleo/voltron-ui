//! The supervisor, ported from Forge's `core/tests/supervisor.rs`. Forge's
//! workspace folders, project notes and To do server now come from the app's
//! `ChatHooks` (here `TestHooks`, which hands out a temporary folder).

mod common;

use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};

use common::{alive, manifest, turns, Env};
use tauri_plugin_voltron_chat::connections::{self, ApiStyle, Connection, ConnectionModel, SignIn};
use tauri_plugin_voltron_chat::events::{Attachment, ChatEvent, StepStatus};
use tauri_plugin_voltron_chat::hooks::DefaultHooks;
use tauri_plugin_voltron_chat::store::{unfinished_turns, ChatStatus};
use tauri_plugin_voltron_chat::supervisor::{SendOptions, Supervisor, HISTORY_NOT_SAVED};

#[test]
fn replaying_a_turn_stores_events_and_ends_idle() {
    let env = Env::new("replay", "simple_read.jsonl");
    env.send("read the readme");
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    // The status is saved just after the turn's events are delivered.
    env.wait_status(ChatStatus::Idle);
    let stored = env.events();
    assert!(matches!(
        stored[0].event,
        ChatEvent::UserMessage { queued: false, .. }
    ));
    assert!(matches!(
        stored.last().unwrap().event,
        ChatEvent::TurnFinished { .. }
    ));
    let chat = env.store.get_chat(&env.chat.id).unwrap();
    assert_eq!(chat.status, ChatStatus::Idle);
    assert!(chat.runtime_session_id.is_some());
    assert!(env
        .sink
        .chats
        .lock()
        .unwrap()
        .iter()
        .any(|c| c.status == ChatStatus::Running));
}

#[test]
fn new_chat_spawns_with_session_id_and_saves_it() {
    let env = Env::new("replay", "two_messages.jsonl");
    env.send("hi");
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    let args = env.file("args.log");
    let id = args
        .split("--session-id ")
        .nth(1)
        .and_then(|rest| rest.split_whitespace().next())
        .expect("spawned with --session-id");
    assert!(uuid::Uuid::parse_str(id).is_ok(), "{id}");
    assert!(!args.contains("--resume"), "{args}");
    // Saved before spawning (then confirmed by the session's init event).
    assert!(env
        .store
        .get_chat(&env.chat.id)
        .unwrap()
        .runtime_session_id
        .is_some());
}

#[test]
fn second_send_while_running_is_queued_on_the_same_process() {
    let env = Env::new("hang", "simple_read.jsonl");
    env.send("first");
    env.sink.wait_for("step start", |e| {
        e.iter()
            .any(|(_, x)| matches!(x.event, ChatEvent::StepStarted { .. }))
    });
    env.send("second");
    env.sink.wait_for("queued message", |e| {
        e.iter().any(|(_, x)| {
            matches!(&x.event, ChatEvent::UserMessage { queued: true, text, .. } if text == "second")
        })
    });
    assert_eq!(env.file("args.log").lines().count(), 1, "one process");
    env.sup.shutdown_all();
}

#[test]
fn attachment_is_sent_as_a_base64_image_block() {
    let env = Env::new("replay", "image_input.jsonl");
    let img = env.dir.path().join("red.png");
    std::fs::write(&img, b"\x89PNGfake").unwrap();
    let att = Attachment {
        path: img.display().to_string(),
        media_type: "image/png".into(),
        width: 1,
        height: 1,
    };
    env.sup
        .send(
            &env.chat.id,
            "what color?",
            vec![att],
            SendOptions::default(),
        )
        .unwrap();
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    let line: serde_json::Value =
        serde_json::from_str(env.file("stdin.log").lines().next().unwrap()).unwrap();
    let content = &line["message"]["content"];
    assert_eq!(content[0]["type"], "text");
    assert_eq!(content[0]["text"], "what color?");
    assert_eq!(content[1]["type"], "image");
    assert_eq!(content[1]["source"]["media_type"], "image/png");
    assert_eq!(content[1]["source"]["data"], "iVBOR2Zha2U=");
}

#[test]
fn crash_mid_turn_fails_steps_reports_error_and_next_send_resumes() {
    let env = Env::new("crash", "simple_read.jsonl");
    env.send("build it");
    env.sink.wait_for("runtime error", |e| {
        e.iter()
            .any(|(_, x)| matches!(x.event, ChatEvent::RuntimeError { .. }))
    });
    let events = env.events();
    assert!(events.iter().any(|e| matches!(
        e.event,
        ChatEvent::StepFinished {
            status: StepStatus::Failed,
            ..
        }
    )));
    assert!(events.iter().any(
        |e| matches!(&e.event, ChatEvent::RuntimeError { message, .. } if message.contains("something broke"))
    ));
    // The status update follows the error event.
    env.wait_status(ChatStatus::Error);
    env.send("try again");
    let deadline = Instant::now() + Duration::from_secs(5);
    while env.file("args.log").lines().count() < 2 {
        assert!(Instant::now() < deadline, "no respawn");
        std::thread::sleep(Duration::from_millis(20));
    }
    // The crash came before Claude Code started a session, so there is nothing
    // to resume: the retry starts a fresh session instead of a dead --resume.
    let second = env.file("args.log").lines().nth(1).unwrap().to_string();
    assert!(second.contains("--session-id"), "{second}");
    assert!(!second.contains("--resume"), "{second}");
}

#[test]
fn stop_interrupts_and_the_turn_ends_stopped() {
    let env = Env::new("hang", "simple_read.jsonl");
    env.send("long task");
    env.sink.wait_for("step start", |e| {
        e.iter()
            .any(|(_, x)| matches!(x.event, ChatEvent::StepStarted { .. }))
    });
    env.sup.stop(&env.chat.id).unwrap();
    env.sink.wait_for("stopped turn", |e| {
        e.iter()
            .any(|(_, x)| matches!(x.event, ChatEvent::TurnFinished { stopped: true, .. }))
    });
    assert!(!env.sink.kinds().contains(&"runtimeError".to_string()));
    env.wait_status(ChatStatus::Idle);
    env.sup.shutdown_all();
}

#[test]
fn shutdown_all_leaves_no_child_running() {
    let env = Env::new("hang", "simple_read.jsonl");
    env.send("long task");
    env.sink.wait_for("step start", |e| {
        e.iter()
            .any(|(_, x)| matches!(x.event, ChatEvent::StepStarted { .. }))
    });
    let pids = env.sup.child_pids();
    assert_eq!(pids.len(), 1);
    env.sup.shutdown_all();
    assert!(!alive(pids[0]), "child {} still alive", pids[0]);
}

#[test]
fn idle_process_is_reaped_and_next_send_resumes() {
    let env = Env::with_idle("replay", "simple_read.jsonl", Duration::from_millis(50));
    env.send("hi");
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    let pid = env.sup.child_pids()[0];
    std::thread::sleep(Duration::from_millis(120));
    env.sup.reap_idle();
    assert!(env.sup.child_pids().is_empty());
    assert!(!alive(pid));
    env.send("again");
    env.sink.wait_for("second turn", |e| turns(e) == 2);
    let second = env.file("args.log").lines().nth(1).unwrap().to_string();
    assert!(second.contains("--resume"), "{second}");
}

#[test]
fn first_send_titles_a_new_chat_and_later_sends_do_not() {
    let env = Env::new("replay", "simple_read.jsonl");
    env.send("Fix the login redirect\nand add a test");
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    assert_eq!(
        env.store.get_chat(&env.chat.id).unwrap().title,
        "Fix the login redirect"
    );
    env.send("Something else entirely");
    env.sink.wait_for("second turn", |e| turns(e) == 2);
    assert_eq!(
        env.store.get_chat(&env.chat.id).unwrap().title,
        "Fix the login redirect"
    );
}

fn find_turns(env: &Env) -> Vec<bool> {
    env.sink
        .events
        .lock()
        .unwrap()
        .iter()
        .filter_map(|(_, e)| match e.event {
            ChatEvent::TurnFinished { stopped, .. } => Some(stopped),
            _ => None,
        })
        .collect()
}

#[test]
fn queued_follow_up_keeps_the_chat_busy_after_the_first_result() {
    let env = Env::with_idle(
        "first-then-hang",
        "simple_read.jsonl",
        Duration::from_millis(0),
    );
    env.send("first");
    env.send("second");
    env.sink.wait_for("first turn", |e| turns(e) == 1);
    std::thread::sleep(Duration::from_millis(100));
    // Claude is now working on the follow-up.
    assert_eq!(
        env.store.get_chat(&env.chat.id).unwrap().status,
        ChatStatus::Running
    );
    env.sup.reap_idle();
    assert_eq!(env.sup.child_pids().len(), 1, "busy process was reaped");
    env.sup.stop(&env.chat.id).unwrap();
    env.sink.wait_for("stopped follow-up", |e| turns(e) == 2);
    assert_eq!(find_turns(&env), vec![false, true]);
    env.wait_status(ChatStatus::Idle);
    env.sup.shutdown_all();
}

#[test]
fn missing_claude_records_the_message_and_an_inline_error() {
    let env = Env::new("replay", "simple_read.jsonl");
    let sup = env.supervisor().with_path_env(String::new());
    sup.send(&env.chat.id, "hello", vec![], SendOptions::default())
        .unwrap();
    let events = env.events();
    let kinds: Vec<_> = events
        .iter()
        .map(|e| {
            serde_json::to_value(&e.event).unwrap()["type"]
                .as_str()
                .unwrap()
                .to_string()
        })
        .collect();
    assert_eq!(kinds, vec!["userMessage", "runtimeError", "turnFinished"]);
    assert_eq!(
        env.store.get_chat(&env.chat.id).unwrap().status,
        ChatStatus::Error
    );
}

#[test]
fn missing_primary_folder_is_reported_and_no_session_is_saved() {
    let env = Env::new("replay", "simple_read.jsonl");
    std::fs::remove_dir_all(env.dir.path().join("ws")).unwrap();
    env.send("hello");
    let events = env.events();
    assert!(events.iter().any(
        |e| matches!(&e.event, ChatEvent::RuntimeError { message, .. } if message.contains("Folder missing"))
    ));
    assert!(matches!(events[0].event, ChatEvent::UserMessage { .. }));
    assert!(env
        .store
        .get_chat(&env.chat.id)
        .unwrap()
        .runtime_session_id
        .is_none());
    assert!(env.file("args.log").is_empty(), "claude should not start");
}

#[test]
fn shutdown_kills_the_agents_children_too() {
    let env = Env::new("hang", "simple_read.jsonl");
    env.send("start a dev server");
    env.sink.wait_for("step start", |e| {
        e.iter()
            .any(|(_, x)| matches!(x.event, ChatEvent::StepStarted { .. }))
    });
    let deadline = Instant::now() + Duration::from_secs(5);
    while env.file("bg.pid").trim().is_empty() {
        assert!(Instant::now() < deadline, "no background child");
        std::thread::sleep(Duration::from_millis(20));
    }
    let bg: u32 = env.file("bg.pid").trim().parse().unwrap();
    assert!(alive(bg));
    env.sup.shutdown_all();
    assert!(!alive(bg), "background child {bg} survived");
}

#[test]
fn close_chat_ends_an_idle_process_but_not_a_busy_one() {
    let env = Env::new("replay", "simple_read.jsonl");
    env.send("hi");
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    env.wait_status(ChatStatus::Idle);
    assert!(env.sup.close_if_idle(&env.chat.id));
    assert!(env.sup.child_pids().is_empty());

    let busy = Env::new("hang", "simple_read.jsonl");
    busy.send("long");
    busy.sink.wait_for("step", |e| {
        e.iter()
            .any(|(_, x)| matches!(x.event, ChatEvent::StepStarted { .. }))
    });
    assert!(!busy.sup.close_if_idle(&busy.chat.id));
    assert_eq!(busy.sup.child_pids().len(), 1);
    busy.sup.close_chat(&busy.chat.id);
    assert!(busy.sup.child_pids().is_empty());
}

#[test]
fn spawns_with_the_agents_plugin_when_agents_has_unlinked_items() {
    let env0 = tempfile::tempdir().unwrap();
    let agents = env0.path().join(".agents");
    let claude = env0.path().join(".claude");
    std::fs::create_dir_all(agents.join("skills/new-skill")).unwrap();
    std::fs::write(agents.join("skills/new-skill/SKILL.md"), "x").unwrap();
    std::fs::write(agents.join("AGENTS.md"), "# rules").unwrap();
    std::fs::create_dir_all(&claude).unwrap();
    let plugin_out = env0.path().join("app/agents-plugin");

    let env = Env::new("replay", "simple_read.jsonl");
    let manifest = env!("CARGO_MANIFEST_DIR");
    let sup = env
        .supervisor()
        .with_claude_path(PathBuf::from(format!("{manifest}/tests/fake-claude.sh")))
        .with_env(vec![
            ("FAKE_MODE".into(), "replay".into()),
            (
                "FAKE_FIXTURE".into(),
                format!("{manifest}/tests/fixtures/claude/simple_read.jsonl"),
            ),
            (
                "FAKE_ARGS".into(),
                env.dir.path().join("args.log").display().to_string(),
            ),
            (
                "FAKE_STDIN".into(),
                env.dir.path().join("stdin.log").display().to_string(),
            ),
        ])
        .with_agents_config(agents.clone(), claude, plugin_out.clone());
    sup.send(&env.chat.id, "hi", vec![], SendOptions::default())
        .unwrap();
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    let args = env.file("args.log");
    assert!(
        args.contains(&format!("--plugin-dir {}", plugin_out.display())),
        "{args}"
    );
    assert!(
        args.contains(&format!(
            "--append-system-prompt-file {}",
            agents.join("AGENTS.md").display()
        )),
        "{args}"
    );
    assert!(plugin_out.join("skills/new-skill/SKILL.md").exists());
    sup.shutdown_all();
}

#[test]
fn close_idle_chats_restarts_only_idle_processes() {
    let idle = Env::new("replay", "simple_read.jsonl");
    idle.send("hi");
    idle.sink.wait_for("turn end", |e| turns(e) == 1);
    idle.wait_status(ChatStatus::Idle);
    assert_eq!(idle.sup.close_idle_chats(), 1);
    assert!(idle.sup.child_pids().is_empty());
}

#[test]
fn codex_first_send_saves_the_thread_and_finishes_the_turn() {
    let env = Env::codex("replay");
    env.send("edit something");
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    env.wait_status(ChatStatus::Idle);
    let chat = env.store.get_chat(&env.chat.id).unwrap();
    assert_eq!(chat.runtime_session_id.as_deref(), Some("thread-fake-1"));
    let kinds = env.sink.kinds();
    assert!(kinds.contains(&"textDone".to_string()), "{kinds:?}");
    assert!(env.file("args.log").starts_with("app-server"));
}

#[test]
fn codex_new_process_resumes_the_saved_thread() {
    let env = Env::codex("replay");
    env.send("one");
    env.sink.wait_for("first turn", |e| turns(e) == 1);
    env.sup.close_chat(&env.chat.id);
    env.send("two");
    env.sink.wait_for("second turn", |e| turns(e) == 2);
    let stdin = env.file("stdin.log");
    assert!(stdin.contains("\"thread/resume\""), "{stdin}");
    assert!(stdin.contains("thread-fake-1"));
}

#[test]
fn codex_stop_interrupts_and_the_process_stays_up() {
    let env = Env::codex("hang");
    env.send("long job");
    env.sink.wait_for("step", |e| {
        e.iter()
            .any(|(_, s)| matches!(s.event, ChatEvent::StepStarted { .. }))
    });
    let pids = env.sup.child_pids();
    env.sup.stop(&env.chat.id).unwrap();
    env.sink.wait_for("stopped turn", |e| turns(e) == 1);
    assert_eq!(find_turns(&env), vec![true]);
    assert_eq!(env.sup.child_pids(), pids);
    env.sup.shutdown_all();
}

#[test]
fn codex_crash_mid_turn_reports_an_error() {
    let env = Env::codex("crash");
    env.send("build");
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    env.wait_status(ChatStatus::Error);
    let stored = env.events();
    assert!(stored.iter().any(|e| matches!(&e.event,
        ChatEvent::RuntimeError { message, .. } if message.starts_with("Codex exited") && message.contains("something broke"))));
}

#[test]
fn codex_thread_that_cannot_resume_ends_the_turn_with_an_error() {
    let env = Env::codex("resume-missing");
    env.store
        .set_session(&env.chat.id, Some("old-thread"))
        .unwrap();
    env.send("hello");
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    let stored = env.events();
    assert!(stored.iter().any(|e| matches!(&e.event,
        ChatEvent::RuntimeError { message, retryable: true } if message.contains("conversation is gone"))));
    assert!(!stored.iter().any(|e| matches!(&e.event,
        ChatEvent::RuntimeError { message, .. } if message.contains("Start a new chat"))));
}

#[test]
fn missing_codex_records_the_message_and_an_inline_error() {
    let env = Env::new("replay", "simple_read.jsonl");
    env.store.set_runtime(&env.chat.id, "codex").unwrap();
    let sup = env.supervisor().with_path_env(String::new());
    sup.send(&env.chat.id, "hello", vec![], SendOptions::default())
        .unwrap();
    let events = env.events();
    assert!(matches!(&events[1].event,
        ChatEvent::RuntimeError { message, .. } if message.contains("brew install codex")));
    assert!(matches!(events[2].event, ChatEvent::TurnFinished { .. }));
}

#[test]
fn codex_turns_never_leave_the_chat_looking_busy() {
    // The fake answers instantly, so the turn can finish on the reader thread
    // while send() is still returning. The next message must not be "queued".
    for _ in 0..20 {
        let env = Env::codex("replay");
        env.send("one");
        env.sink.wait_for("turn end", |e| turns(e) == 1);
        env.wait_status(ChatStatus::Idle);
        env.send("two");
        env.sink.wait_for("second turn", |e| turns(e) == 2);
        let stored = env.events();
        let queued: Vec<bool> = stored
            .iter()
            .filter_map(|e| match e.event {
                ChatEvent::UserMessage { queued, .. } => Some(queued),
                _ => None,
            })
            .collect();
        assert_eq!(queued, vec![false, false]);
        env.sup.shutdown_all();
    }
}

#[test]
fn codex_after_a_failed_resume_the_turn_errors_and_the_next_message_starts_a_new_thread() {
    let env = Env::codex("resume-missing");
    env.store
        .set_session(&env.chat.id, Some("old-thread"))
        .unwrap();
    env.send("hello");
    env.sink.wait_for("first turn", |e| turns(e) == 1);
    env.wait_status(ChatStatus::Error);
    env.send("hello again");
    env.sink.wait_for("second turn", |e| turns(e) == 2);
    env.wait_status(ChatStatus::Idle);
    assert_eq!(env.file("args.log").lines().count(), 2, "no fresh process");
    let stdin = env.file("stdin.log");
    assert_eq!(stdin.matches("\"thread/start\"").count(), 1, "{stdin}");
    assert_eq!(
        env.store
            .get_chat(&env.chat.id)
            .unwrap()
            .runtime_session_id
            .as_deref(),
        Some("thread-fake-1")
    );
}

#[test]
fn codex_stop_while_starting_up_ends_the_waiting_turn() {
    let env = Env::codex("slow-start");
    env.send("hello");
    env.wait_status(ChatStatus::Running);
    env.sup.stop(&env.chat.id).unwrap();
    env.sink.wait_for("stopped", |e| turns(e) == 1);
    assert_eq!(find_turns(&env), vec![true]);
    env.wait_status(ChatStatus::Idle);
    env.sup.shutdown_all();
}

#[test]
fn codex_that_exits_at_once_reports_an_error_instead_of_hanging() {
    let env = Env::codex("replay");
    let sup = env
        .supervisor()
        .with_codex_path(PathBuf::from("/usr/bin/false"));
    for n in 1..=2 {
        sup.send(&env.chat.id, "hello", vec![], SendOptions::default())
            .unwrap();
        env.sink.wait_for("turn end", |e| turns(e) == n);
        env.wait_status(ChatStatus::Error);
    }
}

#[test]
fn codex_whose_first_write_fails_is_not_reused() {
    let env = Env::codex("replay");
    let manifest = env!("CARGO_MANIFEST_DIR");
    let sup = env.supervisor().with_codex_path(PathBuf::from(format!(
        "{manifest}/tests/fake-codex-closed-stdin.sh"
    )));
    for n in 1..=2 {
        sup.send(&env.chat.id, "hello", vec![], SendOptions::default())
            .unwrap();
        env.sink.wait_for("turn end", |e| turns(e) == n);
        env.wait_status(ChatStatus::Error);
    }
    sup.shutdown_all();
}

#[test]
fn a_follow_up_never_shows_idle_while_it_runs() {
    // first-then-hang: the first message finishes at once, the second hangs.
    for _ in 0..30 {
        let env = Env::new("first-then-hang", "simple_read.jsonl");
        env.sink
            .slow_user_messages
            .store(true, std::sync::atomic::Ordering::SeqCst);
        env.send("one");
        env.send("two");
        env.sink.wait_for("second step", |e| {
            e.iter()
                .filter(|(_, s)| matches!(s.event, ChatEvent::StepStarted { .. }))
                .count()
                >= 2
        });
        std::thread::sleep(Duration::from_millis(50));
        assert_eq!(
            env.store.get_chat(&env.chat.id).unwrap().status,
            ChatStatus::Running
        );
        env.sup.shutdown_all();
    }
}

fn on(connection: Option<&str>, model: Option<&str>) -> SendOptions {
    SendOptions {
        connection: connection.map(str::to_string),
        model: model.map(str::to_string),
        ..SendOptions::default()
    }
}

impl Env {
    fn add(&self, id: &str, style: ApiStyle, sign_in: SignIn, key: Option<&str>) {
        connections::save(
            &*self.store,
            &*self.secrets,
            Connection {
                id: id.into(),
                name: id.into(),
                style,
                base_url: "https://ep.test/v1".into(),
                sign_in,
                models: vec![ConnectionModel {
                    id: "m1".into(),
                    label: "M1".into(),
                    context_window: Some(64000),
                }],
                preset: None,
            },
            key.map(str::to_string),
        )
        .unwrap();
    }

    fn error_contains(&self, text: &str) -> bool {
        self.wait_status(ChatStatus::Error);
        self.events()
            .iter()
            .any(|e| matches!(&e.event, ChatEvent::RuntimeError { message, .. } if message.contains(text)))
    }
}

#[test]
fn the_migrated_gateway_runs_claude_with_the_v020_env() {
    let env = Env::new("replay", "simple_read.jsonl");
    env.store
        .set_setting("gateway.url", "https://gw.test")
        .unwrap();
    connections::migrate_gateway(&*env.store);
    env.sup
        .send(&env.chat.id, "hi", vec![], on(Some("gateway"), None))
        .unwrap();
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    assert_eq!(
        env.file("env.log").trim(),
        "BASE=https://gw.test/anthropic KEY=unused TOKEN=unset"
    );
}

#[test]
fn a_builtin_connection_from_the_hooks_runs_claude_with_its_env() {
    let env = Env::new("replay", "simple_read.jsonl");
    *env.hooks.builtins.lock().unwrap() = vec![Connection {
        id: "app-gateway".into(),
        name: "App gateway".into(),
        style: ApiStyle::Anthropic,
        base_url: "http://localhost:4000/anthropic".into(),
        sign_in: SignIn::None,
        models: vec![],
        preset: None,
    }];
    env.sup
        .send(
            &env.chat.id,
            "hi",
            vec![],
            on(Some("app-gateway"), Some("compass/auto")),
        )
        .unwrap();
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    assert_eq!(
        env.file("env.log").trim(),
        "BASE=http://localhost:4000/anthropic KEY=unused TOKEN=unset"
    );
    assert!(env.file("args.log").contains("compass/auto"));
    assert_eq!(env.sup.builtin_connections().len(), 1);
}

#[test]
fn a_bearer_connection_passes_its_key_as_the_auth_token() {
    let env = Env::new("replay", "simple_read.jsonl");
    env.add("or", ApiStyle::Anthropic, SignIn::Bearer, Some("sk-or-1"));
    env.sup
        .send(&env.chat.id, "hi", vec![], on(Some("or"), Some("m1")))
        .unwrap();
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    assert_eq!(
        env.file("env.log").trim(),
        "BASE=https://ep.test/v1 KEY= TOKEN=sk-or-1"
    );
    assert!(!env.file("args.log").contains("sk-or-1"));
}

#[test]
fn a_chat_without_a_connection_gets_no_connection_env() {
    let env = Env::new("replay", "simple_read.jsonl");
    env.add("or", ApiStyle::Anthropic, SignIn::Bearer, Some("sk-or-1"));
    env.send("hi");
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    assert_eq!(
        env.file("env.log").trim(),
        "BASE=unset KEY=unset TOKEN=unset"
    );
}

#[test]
fn switching_connection_between_turns_respawns_with_the_new_env() {
    let env = Env::new("replay", "simple_read.jsonl");
    env.add("gw", ApiStyle::Anthropic, SignIn::None, None);
    env.sup
        .send(&env.chat.id, "one", vec![], on(None, None))
        .unwrap();
    env.sink.wait_for("first turn", |e| turns(e) == 1);
    env.sup
        .send(&env.chat.id, "two", vec![], on(Some("gw"), None))
        .unwrap();
    env.sink.wait_for("second turn", |e| turns(e) == 2);
    let log = env.file("env.log");
    let lines: Vec<&str> = log.lines().collect();
    assert_eq!(
        lines,
        [
            "BASE=unset KEY=unset TOKEN=unset",
            "BASE=https://ep.test/v1 KEY=unused TOKEN=unset"
        ]
    );
}

#[test]
fn a_removed_connection_explains_and_does_not_start() {
    let env = Env::new("replay", "simple_read.jsonl");
    env.sup
        .send(&env.chat.id, "hi", vec![], on(Some("gone"), None))
        .unwrap();
    assert!(env.error_contains("That connection was removed"));
    assert!(env.file("args.log").is_empty(), "claude should not start");
}

#[test]
fn a_connection_missing_its_key_explains_and_does_not_start() {
    let env = Env::new("replay", "simple_read.jsonl");
    env.add("or", ApiStyle::Anthropic, SignIn::Bearer, None);
    env.sup
        .send(&env.chat.id, "hi", vec![], on(Some("or"), None))
        .unwrap();
    assert!(env.error_contains("or needs its API key"));
    assert!(env.file("args.log").is_empty());
}

#[test]
fn an_openai_connection_in_a_claude_chat_is_refused() {
    let env = Env::new("replay", "simple_read.jsonl");
    env.add("xai", ApiStyle::Openai, SignIn::Bearer, Some("k"));
    env.sup
        .send(&env.chat.id, "hi", vec![], on(Some("xai"), None))
        .unwrap();
    assert!(env.error_contains("xai uses the OpenAI API, so it runs in OpenAI chats"));
    assert!(env.file("args.log").is_empty());
}

#[test]
fn an_anthropic_connection_in_a_codex_chat_is_refused() {
    let env = Env::codex("replay");
    env.add("gw", ApiStyle::Anthropic, SignIn::None, None);
    env.sup
        .send(&env.chat.id, "hi", vec![], on(Some("gw"), None))
        .unwrap();
    assert!(env.error_contains("gw uses the Anthropic API, so it runs in Claude chats"));
    assert!(env.file("args.log").is_empty());
}

#[test]
fn a_codex_chat_on_an_openai_connection_gets_provider_flags_and_the_key_env() {
    let env = Env::codex("replay");
    env.add("xai", ApiStyle::Openai, SignIn::Bearer, Some("sk-xai-1"));
    env.sup
        .send(&env.chat.id, "hi", vec![], on(Some("xai"), Some("m1")))
        .unwrap();
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    let args = env.file("args.log");
    assert!(
        args.trim().starts_with("-c model_provider=\"forge\" -c model_providers.forge={name=\"xai\", base_url=\"https://ep.test/v1\", wire_api=\"responses\", env_key=\"FORGE_PROVIDER_API_KEY\"} -c model_context_window=64000 app-server"),
        "{args}"
    );
    assert!(!args.contains("sk-xai-1"));
    assert!(
        env.file("env.log").contains("PROVIDER_KEY=sk-xai-1"),
        "{}",
        env.file("env.log")
    );
}

#[test]
fn a_codex_chat_without_a_connection_has_no_provider_flags() {
    let env = Env::codex("replay");
    env.send("hi");
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    assert_eq!(env.file("args.log").trim(), "app-server");
}

#[test]
fn a_send_records_the_chats_model_and_connection() {
    let env = Env::new("replay", "simple_read.jsonl");
    env.add("gw", ApiStyle::Anthropic, SignIn::None, None);
    env.sup
        .send(&env.chat.id, "hi", vec![], on(Some("gw"), Some("m1")))
        .unwrap();
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    let chat = env.store.get_chat(&env.chat.id).unwrap();
    assert_eq!(chat.model.as_deref(), Some("m1"));
    assert_eq!(chat.connection.as_deref(), Some("gw"));
    env.sup
        .send(&env.chat.id, "again", vec![], on(None, None))
        .unwrap();
    env.sink.wait_for("turn end", |e| turns(e) == 2);
    let chat = env.store.get_chat(&env.chat.id).unwrap();
    assert_eq!((chat.model, chat.connection), (None, None));
}

#[test]
fn a_steered_message_does_not_leave_the_chat_working() {
    let env = Env::new("steer", "simple_read.jsonl");
    env.send("one");
    env.wait_status(ChatStatus::Running);
    env.send("two");
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    env.wait_status(ChatStatus::Idle);
    let events = env.events();
    assert!(events
        .iter()
        .any(|e| matches!(e.event, ChatEvent::MessageSteered)));
}

// ---- Hooks: what Forge's workspace, notes and To do server became ----

fn claude_args(env: &Env) -> String {
    env.sink.wait_for("turn end", |e| turns(e) >= 1);
    env.file("args.log")
}

fn codex_thread_start(env: &Env) -> serde_json::Value {
    env.sink.wait_for("turn end", |e| turns(e) >= 1);
    let stdin = env.file("stdin.log");
    let line = stdin
        .lines()
        .find(|l| l.contains("thread/start") || l.contains("thread/resume"))
        .expect("thread/start");
    serde_json::from_str(line).unwrap()
}

fn folder(env: &Env, name: &str) -> PathBuf {
    let p = env.dir.path().join(name);
    std::fs::create_dir_all(&p).unwrap();
    p
}

#[test]
fn every_added_folder_is_an_add_dir_for_claude() {
    let env = Env::new("replay", "simple_read.jsonl");
    let (b, notes) = (folder(&env, "b"), folder(&env, "notes"));
    env.hooks.ctx.lock().unwrap().folders = vec![b.clone(), notes.clone()];
    env.send("hi");
    let args = claude_args(&env);
    assert!(
        args.contains(&format!("--add-dir {}", b.display())),
        "{args}"
    );
    assert!(
        args.contains(&format!("--add-dir {}", notes.display())),
        "{args}"
    );
}

#[test]
fn every_added_folder_is_a_writable_root_for_codex() {
    let env = Env::codex("replay");
    let (b, notes) = (folder(&env, "b"), folder(&env, "notes"));
    env.hooks.ctx.lock().unwrap().folders = vec![b.clone(), notes.clone()];
    env.send("hi");
    let v = codex_thread_start(&env);
    let roots = v["params"].to_string();
    for p in [&env.ws, &b, &notes] {
        assert!(roots.contains(&p.display().to_string()), "{v}");
    }
}

#[test]
fn the_chats_own_folders_are_added_beside_the_hooks() {
    let env = Env::new("replay", "simple_read.jsonl");
    let (hook, own) = (folder(&env, "hook"), folder(&env, "own"));
    env.hooks.ctx.lock().unwrap().folders = vec![hook.clone()];
    env.store
        .set_folders(&env.chat.id, None, std::slice::from_ref(&own))
        .unwrap();
    env.send("hi");
    let args = claude_args(&env);
    assert!(
        args.contains(&format!("--add-dir {}", hook.display())),
        "{args}"
    );
    assert!(
        args.contains(&format!("--add-dir {}", own.display())),
        "{args}"
    );
}

#[test]
fn a_folder_that_is_the_primary_gets_no_second_add_dir() {
    let env = Env::new("replay", "simple_read.jsonl");
    {
        let mut ctx = env.hooks.ctx.lock().unwrap();
        ctx.folders = vec![env.ws.clone()];
        ctx.standing_instructions = vec!["Notes live in the main folder.".into()];
    }
    env.send("hi");
    let args = claude_args(&env);
    assert!(args.contains("--append-system-prompt"), "{args}");
    assert!(!args.contains("--add-dir"), "{args}");
}

#[test]
fn read_only_folders_are_sandboxed_for_claude_and_not_writable_for_codex() {
    let env = Env::new("replay", "simple_read.jsonl");
    let ro = folder(&env, "ro");
    {
        let mut ctx = env.hooks.ctx.lock().unwrap();
        ctx.folders = vec![ro.clone()];
        ctx.read_only = vec![ro.clone()];
    }
    env.send("hi");
    let args = claude_args(&env);
    assert!(
        args.contains(&format!("--add-dir {}", ro.display())),
        "{args}"
    );
    assert!(args.contains("--settings"), "{args}");
    assert!(
        args.contains(&format!("Edit(/{}/**)", ro.display())),
        "{args}"
    );

    let env = Env::codex("replay");
    let ro = folder(&env, "ro");
    {
        let mut ctx = env.hooks.ctx.lock().unwrap();
        ctx.folders = vec![ro.clone()];
        ctx.read_only = vec![ro.clone()];
    }
    env.send("hi");
    let v = codex_thread_start(&env);
    let roots = v["params"]["sandboxPolicy"]["writableRoots"].to_string();
    assert!(!roots.contains(&ro.display().to_string()), "{v}");
    let dev = v["params"]["developerInstructions"]
        .as_str()
        .unwrap_or_default();
    assert!(dev.contains("read-only"), "{v}");
}

#[test]
fn standing_instructions_reach_claude_in_order() {
    let env = Env::new("replay", "simple_read.jsonl");
    env.hooks.ctx.lock().unwrap().standing_instructions = vec![
        "Keep a To do list.".into(),
        "Project notes are in /n.".into(),
    ];
    env.send("hi");
    let args = claude_args(&env);
    assert!(
        args.contains("--append-system-prompt Keep a To do list.\n\nProject notes are in /n."),
        "{args}"
    );
}

#[test]
fn standing_instructions_reach_codex() {
    let env = Env::codex("replay");
    env.hooks.ctx.lock().unwrap().standing_instructions = vec!["Keep a To do list.".into()];
    env.send("hi");
    let v = codex_thread_start(&env);
    let dev = v["params"]["developerInstructions"]
        .as_str()
        .unwrap_or_default();
    assert!(dev.contains("Keep a To do list."), "{v}");
}

fn todo_server(env: &Env) {
    env.hooks.ctx.lock().unwrap().mcp_servers = vec![(
        "forge".into(),
        vec!["/Apps/Forge".into(), "--mcp-todos".into()],
        vec![
            ("FORGE_DB".into(), "/db".into()),
            ("FORGE_CHAT".into(), env.chat.id.clone()),
        ],
    )];
}

#[test]
fn claude_chats_get_the_hooks_tool_servers_preapproved() {
    let env = Env::new("replay", "simple_read.jsonl");
    todo_server(&env);
    env.send("hi");
    let args = claude_args(&env);
    assert!(args.contains("--mcp-config"), "{args}");
    assert!(args.contains(r#""command":"/Apps/Forge""#), "{args}");
    assert!(args.contains(r#""args":["--mcp-todos"]"#), "{args}");
    assert!(
        args.contains(&format!(r#""FORGE_CHAT":"{}""#, env.chat.id)),
        "{args}"
    );
    assert!(args.contains("--allowedTools mcp__forge"), "{args}");
}

#[test]
fn codex_chats_get_the_hooks_tool_servers_preapproved() {
    let env = Env::codex("replay");
    todo_server(&env);
    env.send("hi");
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    let args = env.file("args.log");
    assert!(
        args.contains(r#"mcp_servers.forge.command="/Apps/Forge""#),
        "{args}"
    );
    assert!(
        args.contains(r#"mcp_servers.forge.args=["--mcp-todos"]"#),
        "{args}"
    );
    assert!(
        args.contains(r#"mcp_servers.forge.env={FORGE_DB="/db""#),
        "{args}"
    );
    // Codex runs with approvals "never", so the app's own tools are pre-approved.
    assert!(
        args.contains(r#"mcp_servers.forge.default_tools_approval_mode="approve""#),
        "{args}"
    );
    assert!(args.trim_end().ends_with("app-server"), "{args}");
}

#[test]
fn without_hook_extras_nothing_is_added() {
    let env = Env::new("replay", "simple_read.jsonl");
    env.send("hi");
    let args = claude_args(&env);
    assert!(!args.contains("--mcp-config"), "{args}");
    assert!(!args.contains("--append-system-prompt"), "{args}");
    assert!(!args.contains("--add-dir"), "{args}");
    assert!(!args.contains("--allowedTools"), "{args}");
}

#[test]
fn hook_env_reaches_the_agent_and_a_connections_env_still_wins() {
    let env = Env::new("replay", "simple_read.jsonl");
    env.hooks.ctx.lock().unwrap().env = vec![
        ("ANTHROPIC_BASE_URL".into(), "https://hook.test".into()),
        ("ANTHROPIC_API_KEY".into(), "hook-key".into()),
    ];
    env.send("one");
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    env.add("gw", ApiStyle::Anthropic, SignIn::None, None);
    env.sup
        .send(&env.chat.id, "two", vec![], on(Some("gw"), None))
        .unwrap();
    env.sink.wait_for("turn end", |e| turns(e) == 2);
    let log = env.file("env.log");
    let lines: Vec<&str> = log.lines().collect();
    assert_eq!(
        lines,
        [
            "BASE=https://hook.test KEY=hook-key TOKEN=unset",
            "BASE=https://ep.test/v1 KEY=unused TOKEN=unset"
        ]
    );
}

#[test]
fn a_hook_error_is_shown_inline_and_nothing_starts() {
    let env = Env::new("replay", "simple_read.jsonl");
    *env.hooks.fail.lock().unwrap() = Some("This workspace has no folders.".into());
    env.send("hi");
    assert!(env.error_contains("This workspace has no folders."));
    assert!(env.file("args.log").is_empty());
}

#[test]
fn default_hooks_use_the_chats_stored_folders() {
    let env = Env::new("replay", "simple_read.jsonl");
    let extra = folder(&env, "extra");
    let chat = env
        .store
        .create_chat(
            "s",
            "claude-code",
            Some(&env.ws),
            std::slice::from_ref(&extra),
        )
        .unwrap();
    let sup = Supervisor::new(env.store.clone(), env.sink.clone(), Arc::new(DefaultHooks))
        .with_claude_path(PathBuf::from(format!(
            "{}/tests/fake-claude.sh",
            manifest()
        )))
        .with_env(Env::claude_env(
            env.dir.path(),
            "replay",
            "simple_read.jsonl",
        ));
    sup.send(&chat.id, "hi", vec![], SendOptions::default())
        .unwrap();
    let args = claude_args(&env);
    assert!(
        args.contains(&format!("--add-dir {}", extra.display())),
        "{args}"
    );

    // A chat with no folder can't start.
    let bare = env
        .store
        .create_chat("s", "claude-code", None, &[])
        .unwrap();
    sup.send(&bare.id, "hi", vec![], SendOptions::default())
        .unwrap();
    let events = env.store.events_after(&bare.id, 0).unwrap();
    assert!(events.iter().any(
        |e| matches!(&e.event, ChatEvent::RuntimeError { message, .. } if message.contains("no folder"))
    ));
    sup.shutdown_all();
}

// ---- Folder changes ----

#[test]
fn changing_folders_respawns_an_idle_process_with_them() {
    let env = Env::new("replay", "simple_read.jsonl");
    env.send("one");
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    env.wait_status(ChatStatus::Idle);
    let b = folder(&env, "b");
    let chat = env
        .sup
        .set_folders(&env.chat.id, None, std::slice::from_ref(&b))
        .unwrap();
    assert_eq!(chat.folders, vec![b.clone()]);
    assert!(env.sup.child_pids().is_empty(), "idle process kept");
    assert!(env
        .sink
        .chats
        .lock()
        .unwrap()
        .iter()
        .any(|c| c.folders == vec![b.clone()]));
    env.send("two");
    env.sink.wait_for("second turn", |e| turns(e) == 2);
    let second = env.file("args.log").lines().nth(1).unwrap().to_string();
    assert!(
        second.contains(&format!("--add-dir {}", b.display())),
        "{second}"
    );
    assert!(second.contains("--resume"), "{second}");
}

#[test]
fn changing_folders_mid_turn_applies_on_the_next_spawn() {
    let env = Env::new("hang", "simple_read.jsonl");
    env.send("long");
    env.wait_step();
    let b = folder(&env, "b");
    env.sup
        .set_folders(&env.chat.id, None, std::slice::from_ref(&b))
        .unwrap();
    assert_eq!(env.sup.child_pids().len(), 1, "busy process was closed");
    env.sup.stop(&env.chat.id).unwrap();
    env.sink.wait_for("stopped", |e| turns(e) == 1);
    env.send("again");
    env.wait_spawns(2);
    let second = env.file("args.log").lines().nth(1).unwrap().to_string();
    assert!(
        second.contains(&format!("--add-dir {}", b.display())),
        "{second}"
    );
}

// ---- Steering ----

#[test]
fn steer_joins_the_running_turn_on_the_same_process() {
    let env = Env::new("steer", "simple_read.jsonl");
    env.sup
        .send(&env.chat.id, "one", vec![], on(None, Some("m1")))
        .unwrap();
    env.wait_status(ChatStatus::Running);
    env.sup.steer(&env.chat.id, "two").unwrap();
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    env.wait_status(ChatStatus::Idle);
    assert!(env
        .events()
        .iter()
        .any(|e| matches!(e.event, ChatEvent::MessageSteered)));
    assert_eq!(env.file("args.log").lines().count(), 1, "one process");
}

#[test]
fn steer_with_no_process_sends_on_the_chats_last_model() {
    let env = Env::new("replay", "simple_read.jsonl");
    env.store
        .set_choice(&env.chat.id, Some("m9"), None)
        .unwrap();
    env.sup.steer(&env.chat.id, "hi").unwrap();
    let args = claude_args(&env);
    assert!(args.contains("--model m9"), "{args}");
}

// ---- Sessions the runtime no longer has ----

#[test]
fn a_missing_claude_session_is_cleared_and_the_next_send_starts_fresh() {
    let env = Env::new("resume-missing", "simple_read.jsonl");
    env.store
        .set_session(&env.chat.id, Some("gone-session"))
        .unwrap();
    env.send("hello");
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    env.wait_status(ChatStatus::Error);
    let deadline = Instant::now() + Duration::from_secs(5);
    while env
        .store
        .get_chat(&env.chat.id)
        .unwrap()
        .runtime_session_id
        .is_some()
    {
        assert!(Instant::now() < deadline, "session never cleared");
        std::thread::sleep(Duration::from_millis(20));
    }
    assert!(env.events().iter().any(|e| matches!(&e.event,
        ChatEvent::RuntimeError { message, retryable: true } if message.contains("starts a new session"))));
    env.send("hello again");
    env.sink.wait_for("second turn", |e| turns(e) == 2);
    env.wait_status(ChatStatus::Idle);
    let second = env.file("args.log").lines().nth(1).unwrap().to_string();
    assert!(second.contains("--session-id"), "{second}");
    assert!(!second.contains("--resume"), "{second}");
    // History stays.
    assert!(
        matches!(&env.events()[0].event, ChatEvent::UserMessage { text, .. } if text == "hello")
    );
}

#[test]
fn a_missing_codex_thread_is_cleared_so_a_new_process_starts_fresh() {
    let env = Env::codex("resume-missing");
    env.store
        .set_session(&env.chat.id, Some("old-thread"))
        .unwrap();
    env.send("hello");
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    assert_eq!(
        env.store.get_chat(&env.chat.id).unwrap().runtime_session_id,
        None
    );
    // No manual close: the failed process is replaced on its own.
    env.send("hello again");
    env.sink.wait_for("second turn", |e| turns(e) == 2);
    let starts = env
        .file("stdin.log")
        .lines()
        .filter(|l| l.contains("\"thread/start\""))
        .count();
    assert_eq!(starts, 1, "{}", env.file("stdin.log"));
}

// ---- Quitting mid-turn (Review Focus 3) ----

#[test]
fn shutdown_all_mid_turn_leaves_no_children_and_the_chat_stopped() {
    for codex in [false, true] {
        let env = if codex {
            Env::codex("hang")
        } else {
            Env::new("hang", "simple_read.jsonl")
        };
        env.send("start a dev server");
        env.wait_step();
        let deadline = Instant::now() + Duration::from_secs(5);
        while env.file("bg.pid").trim().is_empty() {
            assert!(Instant::now() < deadline, "no background child");
            std::thread::sleep(Duration::from_millis(20));
        }
        let bg: u32 = env.file("bg.pid").trim().parse().unwrap();
        let pids = env.sup.child_pids();
        assert_eq!(pids.len(), 1);
        assert_eq!(env.status(), ChatStatus::Running);
        env.sup.shutdown_all();
        assert!(!alive(pids[0]), "agent {} survived", pids[0]);
        assert!(!alive(bg), "background child {bg} survived");
        assert!(env.sup.child_pids().is_empty());
        assert_eq!(env.status(), ChatStatus::Idle);
        assert!(matches!(
            env.events().last().unwrap().event,
            ChatEvent::TurnFinished { stopped: true, .. }
        ));
        // Nothing left "running" for the next launch to clean up.
        assert_eq!(env.store.reset_running_chats().unwrap(), 0);
    }
}

// ---- Deleting ----

#[test]
fn delete_chat_ends_its_process_removes_it_and_tells_the_hook() {
    let env = Env::new("hang", "simple_read.jsonl");
    env.send("long");
    env.wait_step();
    let pid = env.sup.child_pids()[0];
    env.sup.delete_chat(&env.chat.id).unwrap();
    assert!(!alive(pid));
    assert!(env.store.get_chat(&env.chat.id).is_err());
    assert_eq!(
        *env.hooks.deleted.lock().unwrap(),
        vec![env.chat.id.clone()]
    );
}

#[test]
fn an_agent_that_crashes_takes_its_children_with_it() {
    // Review Focus 3: no orphans even when the agent dies on its own.
    let env = Env::codex("crash");
    env.send("build");
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    let deadline = Instant::now() + Duration::from_secs(5);
    while env.file("bg.pid").trim().is_empty() {
        assert!(Instant::now() < deadline, "no background child");
        std::thread::sleep(Duration::from_millis(20));
    }
    let bg: u32 = env.file("bg.pid").trim().parse().unwrap();
    let deadline = Instant::now() + Duration::from_secs(5);
    while alive(bg) {
        assert!(
            Instant::now() < deadline,
            "background child {bg} survived the crash"
        );
    }
}

#[test]
fn a_turn_that_finishes_while_shutting_down_is_stored_once() {
    // The agent ends its turn when stdin closes (during close): that end is
    // the only one stored; no extra stopped end is added.
    let env = Env::new("finish-on-eof", "simple_read.jsonl");
    env.send("long");
    env.wait_step();
    env.sup.shutdown_all();
    let ends: Vec<bool> = env
        .events()
        .iter()
        .filter_map(|e| match e.event {
            ChatEvent::TurnFinished { stopped, .. } => Some(stopped),
            _ => None,
        })
        .collect();
    assert_eq!(ends, vec![false], "{:#?}", env.events());
    assert_eq!(env.status(), ChatStatus::Idle);
}

// ---- Codex resume errors (V-BUG-7) ----

#[test]
fn resume_transport_error_keeps_session_id_and_message() {
    let env = Env::codex("resume-error-once");
    env.store
        .set_session(&env.chat.id, Some("old-thread"))
        .unwrap();
    env.send("hello");
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    env.wait_status(ChatStatus::Error);
    // The conversation is kept, and the real reason is shown.
    assert_eq!(
        env.store
            .get_chat(&env.chat.id)
            .unwrap()
            .runtime_session_id
            .as_deref(),
        Some("old-thread")
    );
    assert!(env.events().iter().any(|e| matches!(&e.event,
        ChatEvent::RuntimeError { message, retryable: true }
        if message.contains("stream disconnected before completion"))));
    // The failed process is replaced, and the next message resumes the same
    // conversation (no new thread).
    env.send("hello again");
    env.sink.wait_for("second turn", |e| turns(e) == 2);
    env.wait_status(ChatStatus::Idle);
    assert_eq!(env.file("args.log").lines().count(), 2, "no fresh process");
    let stdin = env.file("stdin.log");
    assert_eq!(stdin.matches("\"thread/start\"").count(), 0, "{stdin}");
    let resumes = stdin
        .lines()
        .filter(|l| l.contains("\"thread/resume\"") && l.contains("\"old-thread\""))
        .count();
    assert_eq!(resumes, 2, "{stdin}");
}

#[test]
fn resume_thread_not_found_clears_session() {
    let env = Env::codex("resume-missing");
    env.store
        .set_session(&env.chat.id, Some("old-thread"))
        .unwrap();
    env.send("hello");
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    assert_eq!(
        env.store.get_chat(&env.chat.id).unwrap().runtime_session_id,
        None
    );
    assert!(env.events().iter().any(|e| matches!(&e.event,
        ChatEvent::RuntimeError { message, .. }
        if message == tauri_plugin_voltron_chat::runtime::codex::driver::RESUME_FAILED)));
}

// ---- Shutdown with a queued follow-up (V-BUG-9) ----

#[test]
fn shutdown_with_queued_followup_records_two_stopped_turns_and_replay_is_idle() {
    for codex in [false, true] {
        let env = if codex {
            Env::codex("hang")
        } else {
            Env::new("hang", "simple_read.jsonl")
        };
        env.send("first");
        env.wait_step();
        env.send("second");
        env.sink.wait_for("queued message", |e| {
            e.iter().any(|(_, x)| {
                matches!(&x.event, ChatEvent::UserMessage { text, .. } if text == "second")
            })
        });
        env.sup.shutdown_all();
        let events = env.events();
        let stopped = events
            .iter()
            .filter(|e| matches!(e.event, ChatEvent::TurnFinished { stopped: true, .. }))
            .count();
        assert_eq!(stopped, 2, "codex={codex}: {events:#?}");
        assert_eq!(env.status(), ChatStatus::Idle);
        // Replaying the log leaves nothing running.
        assert_eq!(unfinished_turns(&events), 0, "codex={codex}");
        assert_eq!(env.store.reset_running_chats().unwrap(), 0);
    }
}

// ---- A store that can't save (V-MINOR-2) ----

#[test]
fn append_failure_still_delivers_runtime_error_live_and_logs() {
    let env = Env::new("replay", "simple_read.jsonl");
    // Every write to the chat's log now fails, as on a full disk.
    rusqlite::Connection::open(env.dir.path().join("chats.sqlite"))
        .unwrap()
        .execute_batch(
            "CREATE TRIGGER full BEFORE INSERT ON chat_events
             BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END;",
        )
        .unwrap();
    // No claude: the send fails with an inline error.
    let sup = env.supervisor().with_path_env(String::new());
    sup.send(&env.chat.id, "hello", vec![], SendOptions::default())
        .unwrap();
    assert!(env.events().is_empty(), "nothing could be stored");
    let live: Vec<_> = env
        .sink
        .events
        .lock()
        .unwrap()
        .iter()
        .map(|(_, e)| e.clone())
        .collect();
    // Shown live only (seq 0: never stored, no durable seq).
    assert!(live.iter().all(|e| e.seq == 0), "{live:#?}");
    // The error that explains the failure still reaches the UI, unchanged...
    assert!(
        live.iter().any(|e| matches!(&e.event,
        ChatEvent::RuntimeError { message, .. } if message.starts_with("Claude Code isn't installed")
            && !message.contains(HISTORY_NOT_SAVED))),
        "{live:#?}"
    );
    assert!(live
        .iter()
        .any(|e| matches!(&e.event, ChatEvent::UserMessage { text, .. } if text == "hello")));
    assert!(live
        .iter()
        .any(|e| matches!(e.event, ChatEvent::TurnFinished { .. })));
    // ...and so does the fact that history isn't being saved.
    assert!(
        live.iter().any(|e| matches!(&e.event,
        ChatEvent::RuntimeError { message, retryable: false }
        if message.starts_with(HISTORY_NOT_SAVED))),
        "{live:#?}"
    );
    // The store error is reported to the app.
    let unsaved = env.hooks.unsaved.lock().unwrap().clone();
    assert!(!unsaved.is_empty());
    assert!(unsaved
        .iter()
        .all(|(chat, e)| *chat == env.chat.id && e.contains("disk is full")));
}

// ---- A crash with a queued follow-up (V-BUG-9) ----

#[test]
fn crash_with_queued_followup_closes_every_turn() {
    for codex in [false, true] {
        let env = if codex {
            Env::codex("hang")
        } else {
            Env::new("hang", "simple_read.jsonl")
        };
        env.send("first");
        env.wait_step();
        env.send("second");
        env.sink.wait_for("queued message", |e| {
            e.iter().any(|(_, x)| {
                matches!(&x.event, ChatEvent::UserMessage { text, .. } if text == "second")
            })
        });
        // The agent dies on its own (not closed by the app).
        let pid = env.sup.child_pids()[0];
        std::process::Command::new("/bin/kill")
            .args(["-KILL", &pid.to_string()])
            .status()
            .unwrap();
        env.sink.wait_for("both turns end", |e| turns(e) == 2);
        env.wait_status(ChatStatus::Error);
        let events = env.events();
        assert_eq!(unfinished_turns(&events), 0, "codex={codex}: {events:#?}");
        std::thread::sleep(Duration::from_millis(200));
        assert_eq!(turns(&env.sink.events.lock().unwrap()), 2, "codex={codex}");
    }
}

#[test]
fn the_unsaved_history_notice_shows_once_per_failure_streak() {
    // Review M-11: one notice while saving keeps failing, again after a save
    // succeeded and saving fails anew.
    let env = Env::new("replay", "simple_read.jsonl");
    let db = rusqlite::Connection::open(env.dir.path().join("chats.sqlite")).unwrap();
    let fail = || {
        db.execute_batch(
            "CREATE TRIGGER full BEFORE INSERT ON chat_events
             BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END;",
        )
        .unwrap()
    };
    let notices = || {
        env.sink
            .events
            .lock()
            .unwrap()
            .iter()
            .filter(|(_, e)| {
                matches!(&e.event,
                ChatEvent::RuntimeError { message, .. } if message.starts_with(HISTORY_NOT_SAVED))
            })
            .count()
    };
    let sup = env.supervisor().with_path_env(String::new());
    let send = || {
        sup.send(&env.chat.id, "hello", vec![], SendOptions::default())
            .unwrap()
    };
    fail();
    send();
    send();
    assert_eq!(notices(), 1);
    db.execute_batch("DROP TRIGGER full").unwrap();
    send();
    assert_eq!(notices(), 1);
    fail();
    send();
    assert_eq!(notices(), 2);
}
