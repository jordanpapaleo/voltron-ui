use serde_json::{json, Value};
use std::path::PathBuf;
use tauri_plugin_voltron_chat::events::{Attachment, ChatEvent, StepKind, StepStatus};
use tauri_plugin_voltron_chat::runtime::claude::launch::AgentMode;
use tauri_plugin_voltron_chat::runtime::codex::driver::{
    thread_failure, CodexDriver, CodexStart, ThreadFailure, RESUME_FAILED,
};
use tauri_plugin_voltron_chat::runtime::codex::launch::{codex_start, thread_params, turn_params};
use tauri_plugin_voltron_chat::runtime::{AgentDriver, Fed};

fn fixture(name: &str) -> Vec<String> {
    std::fs::read_to_string(format!(
        "{}/tests/fixtures/codex/{name}",
        env!("CARGO_MANIFEST_DIR")
    ))
    .unwrap()
    .lines()
    .map(String::from)
    .collect()
}

/// Codex's lines only (not what the recorder sent).
fn server_lines(name: &str) -> Vec<String> {
    fixture(name)
        .into_iter()
        .filter(|l| !l.starts_with(">> "))
        .collect()
}

fn start(mode: AgentMode) -> CodexStart {
    CodexStart {
        cwd: PathBuf::from("/work/ws"),
        resume: None,
        model: None,
        mode,
        writable_roots: vec![PathBuf::from("/work/ws")],
        developer_instructions: None,
    }
}

fn method(v: &Value) -> &str {
    v["method"].as_str().unwrap_or("")
}

/// Starts a driver, queues one message, and feeds a whole fixture.
fn run(name: &str) -> (CodexDriver, Vec<ChatEvent>, Vec<Value>) {
    let mut d = CodexDriver::new(start(AgentMode::Agent));
    let mut sent = d.start();
    sent.extend(d.user_message("go", &[]).unwrap());
    let mut events = vec![];
    for line in server_lines(name) {
        let Fed { events: e, replies } = d.feed(&line);
        events.extend(e);
        sent.extend(replies);
    }
    (d, events, sent)
}

fn stored(events: &[ChatEvent]) -> Vec<&ChatEvent> {
    events.iter().filter(|e| !e.is_delta()).collect()
}

#[test]
fn handshake_then_thread_start_with_the_agent_mode_policy() {
    let mut d = CodexDriver::new(start(AgentMode::Agent));
    let first = d.start();
    assert_eq!(first.len(), 1);
    assert_eq!(method(&first[0]), "initialize");
    assert_eq!(first[0]["id"], 1);
    let lines = server_lines("edit-and-run.jsonl");
    let init_response = lines.iter().find(|l| l.contains("\"userAgent\"")).unwrap();
    let fed = d.feed(init_response);
    let methods: Vec<&str> = fed.replies.iter().map(method).collect();
    assert_eq!(methods, ["initialized", "thread/start"]);
    let p = &fed.replies[1]["params"];
    assert_eq!(p["cwd"], "/work/ws");
    assert_eq!(p["approvalPolicy"], "never");
    assert_eq!(fed.replies[1]["id"], 2);
}

#[test]
fn resume_uses_thread_resume() {
    let mut d = CodexDriver::new(CodexStart {
        resume: Some("t-123".into()),
        ..start(AgentMode::Agent)
    });
    d.start();
    let lines = server_lines("edit-and-run.jsonl");
    let init_response = lines.iter().find(|l| l.contains("\"userAgent\"")).unwrap();
    let fed = d.feed(init_response);
    assert_eq!(method(&fed.replies[1]), "thread/resume");
    assert_eq!(fed.replies[1]["params"]["threadId"], "t-123");
}

#[test]
fn a_message_waits_for_the_thread_then_starts_a_turn() {
    let (_, events, sent) = run("edit-and-run.jsonl");
    let turn = sent.iter().find(|v| method(v) == "turn/start").unwrap();
    assert_eq!(turn["id"], 3);
    assert_eq!(
        turn["params"]["input"][0],
        json!({"type": "text", "text": "go"})
    );
    let thread = turn["params"]["threadId"].as_str().unwrap();
    assert!(matches!(
        &events[0],
        ChatEvent::SessionStarted { runtime_session_id, model, runtime_version, .. }
            if runtime_session_id == thread && !model.is_empty() && runtime_version == "codex 0.169.0"
    ));
}

#[test]
fn edit_and_run_becomes_text_steps_and_a_finished_turn() {
    let (_, events, _) = run("edit-and-run.jsonl");
    let deltas: String = events
        .iter()
        .filter_map(|e| match e {
            ChatEvent::TextDelta { text } => Some(text.as_str()),
            _ => None,
        })
        .collect();
    assert!(!deltas.is_empty());
    let s = stored(&events);
    let texts: Vec<&str> = s
        .iter()
        .filter_map(|e| match e {
            ChatEvent::TextDone { text } => Some(text.as_str()),
            _ => None,
        })
        .collect();
    assert_eq!(texts.len(), 2, "commentary + final answer");
    let started: Vec<(StepKind, String, String)> = s
        .iter()
        .filter_map(|e| match e {
            ChatEvent::StepStarted {
                kind,
                target,
                tool_name,
                ..
            } => Some((*kind, target.clone(), tool_name.clone())),
            _ => None,
        })
        .collect();
    assert_eq!(
        started,
        vec![
            (StepKind::Terminal, "cat a.txt".into(), "Bash".into()),
            (
                StepKind::Terminal,
                "printf 'world' > b.txt".into(),
                "Bash".into()
            ),
        ]
    );
    assert!(s.iter().any(|e| matches!(e,
        ChatEvent::StepFinished { status: StepStatus::Done, output_excerpt, .. } if output_excerpt == "hello\n")));
    match s.last().unwrap() {
        ChatEvent::TurnFinished {
            input_tokens,
            output_tokens,
            request_input_tokens,
            cache_read_tokens,
            stopped,
            cost_usd,
            ..
        } => {
            assert!(*input_tokens > 0 && *output_tokens > 0 && *request_input_tokens > 0);
            assert!(*cache_read_tokens > 0);
            assert!(!stopped);
            assert_eq!(*cost_usd, 0.0);
        }
        other => panic!("last event {other:?}"),
    }
}

#[test]
fn interrupt_sends_turn_interrupt_and_finishes_stopped() {
    let mut d = CodexDriver::new(start(AgentMode::Agent));
    d.start();
    d.user_message("count", &[]).unwrap();
    let mut events = vec![];
    let mut interrupt_sent = vec![];
    for line in server_lines("interrupt.jsonl") {
        let is_turn_started = line.contains("\"turn/started\"");
        events.extend(d.feed(&line).events);
        if is_turn_started {
            interrupt_sent = d.interrupt().replies;
        }
    }
    assert_eq!(interrupt_sent.len(), 1);
    assert_eq!(method(&interrupt_sent[0]), "turn/interrupt");
    assert!(interrupt_sent[0]["params"]["turnId"].as_str().is_some());
    let s = stored(&events);
    assert!(!s
        .iter()
        .any(|e| matches!(e, ChatEvent::RuntimeError { .. })));
    assert!(matches!(
        s.last().unwrap(),
        ChatEvent::TurnFinished { stopped: true, .. }
    ));
    // The half-written answer is kept.
    assert!(s.iter().any(|e| matches!(e, ChatEvent::TextDone { .. })));
}

#[test]
fn nothing_to_interrupt_when_idle() {
    let mut d = CodexDriver::new(start(AgentMode::Agent));
    d.start();
    let fed = d.interrupt();
    assert!(fed.replies.is_empty() && fed.events.is_empty());
}

#[test]
fn approval_requests_are_declined_and_the_step_fails() {
    let (_, events, sent) = run("approval-request.jsonl");
    let reply = sent
        .iter()
        .find(|v| v.get("result").is_some() && v["result"]["decision"].is_string())
        .unwrap();
    assert_eq!(reply["id"], 0);
    assert_eq!(reply["result"]["decision"], "decline");
    assert!(stored(&events).iter().any(|e| matches!(e,
        ChatEvent::StepFinished { status: StepStatus::Failed, output_excerpt, .. } if output_excerpt == "Declined")));
}

#[test]
fn other_server_requests_get_answered() {
    let mut d = CodexDriver::new(start(AgentMode::Agent));
    d.start();
    let user_input = d.feed(r#"{"method":"item/tool/requestUserInput","id":7,"params":{}}"#);
    assert_eq!(
        user_input.replies,
        vec![json!({"jsonrpc":"2.0","id":7,"result":{"answers":{}}})]
    );
    let elicit = d.feed(r#"{"method":"mcpServer/elicitation/request","id":8,"params":{}}"#);
    assert_eq!(elicit.replies[0]["result"]["action"], "cancel");
    let unknown = d.feed(r#"{"method":"item/tool/call","id":9,"params":{}}"#);
    assert_eq!(unknown.replies[0]["error"]["code"], -32601);
}

/// Runs edit-and-run.jsonl, sending "second" right after the turn starts and
/// answering Codex's reply to it with `answer` (Ok: steered, Err: refused).
fn steer_mid_turn(answer: Result<(), &str>) -> (Vec<ChatEvent>, Vec<Value>, Vec<Value>) {
    let mut d = CodexDriver::new(start(AgentMode::Agent));
    d.start();
    d.user_message("first", &[]).unwrap();
    let mut steer = vec![];
    let mut events = vec![];
    let mut after = vec![];
    for line in server_lines("edit-and-run.jsonl") {
        let fed = d.feed(&line);
        events.extend(fed.events);
        if line.contains("\"turn/completed\"") {
            after = fed.replies;
        }
        if line.contains("\"turn/started\"") {
            steer = d.user_message("second", &[]).unwrap();
            let id = steer[0]["id"].clone();
            let reply = match answer {
                Ok(()) => json!({"jsonrpc":"2.0","id":id,"result":{"turnId":"t"}}),
                Err(m) => json!({"jsonrpc":"2.0","id":id,"error":{"code":-32600,"message":m}}),
            };
            events.extend(d.feed(&reply.to_string()).events);
        }
    }
    (events, steer, after)
}

#[test]
fn a_message_during_a_turn_steers_it() {
    let (events, steer, after) = steer_mid_turn(Ok(()));
    assert_eq!(steer.len(), 1);
    assert_eq!(method(&steer[0]), "turn/steer");
    assert_eq!(steer[0]["params"]["input"][0]["text"], "second");
    assert!(steer[0]["params"]["expectedTurnId"].is_string());
    assert!(steer[0]["params"]["threadId"].is_string());
    assert!(events
        .iter()
        .any(|e| matches!(e, ChatEvent::MessageSteered)));
    // No separate turn for it afterwards.
    assert!(after.is_empty(), "{after:?}");
}

#[test]
fn a_refused_steer_waits_for_its_own_turn() {
    let (events, _, after) = steer_mid_turn(Err("turn is not steerable"));
    assert!(!events
        .iter()
        .any(|e| matches!(e, ChatEvent::MessageSteered)));
    assert_eq!(after.len(), 1);
    assert_eq!(method(&after[0]), "turn/start");
    assert_eq!(after[0]["params"]["input"][0]["text"], "second");
}

#[test]
fn slash_compact_compacts_the_thread_as_a_turn() {
    let mut d = CodexDriver::new(start(AgentMode::Agent));
    d.start();
    // Handshake: initialize, then thread/start.
    let init = json!({"jsonrpc":"2.0","id":1,"result":{"userAgent":"forge/0.169.0 (x)"}});
    let replies = d.feed(&init.to_string()).replies;
    let thread_req = replies
        .iter()
        .find(|r| method(r) == "thread/start")
        .unwrap()
        .clone();
    let thread =
        json!({"jsonrpc":"2.0","id":thread_req["id"],"result":{"thread":{"id":"th1"},"model":"m"}});
    d.feed(&thread.to_string());
    let sent = d.user_message("/compact", &[]).unwrap();
    assert_eq!(sent.len(), 1);
    assert_eq!(method(&sent[0]), "thread/compact/start");
    assert_eq!(sent[0]["params"]["threadId"], "th1");
    let mut events = vec![];
    for n in [
        json!({"jsonrpc":"2.0","method":"turn/started","params":{"turn":{"id":"tc"}}}),
        json!({"jsonrpc":"2.0","method":"item/started","params":{"item":{"id":"c1","type":"contextCompaction"}}}),
        json!({"jsonrpc":"2.0","method":"item/completed","params":{"item":{"id":"c1","type":"contextCompaction"}}}),
        json!({"jsonrpc":"2.0","method":"turn/completed","params":{"turn":{"id":"tc","status":"completed"}}}),
    ] {
        events.extend(d.feed(&n.to_string()).events);
    }
    assert!(events.iter().any(|e| matches!(e, ChatEvent::StepStarted { target, .. } if target == "Compacting the conversation")), "{events:?}");
    assert!(events.iter().any(|e| matches!(e, ChatEvent::StepFinished { step_id, status: StepStatus::Done, .. } if step_id == "c1")));
    assert!(matches!(
        events.last(),
        Some(ChatEvent::TurnFinished { .. })
    ));
}

#[test]
fn images_are_local_image_inputs() {
    let mut d = CodexDriver::new(start(AgentMode::Agent));
    d.start();
    d.feed(
        &server_lines("edit-and-run.jsonl")
            .into_iter()
            .find(|l| l.contains("\"userAgent\""))
            .unwrap(),
    );
    let thread_resp = server_lines("edit-and-run.jsonl")
        .into_iter()
        .find(|l| l.contains("\"id\":2,") && l.contains("\"result\""))
        .unwrap();
    d.feed(&thread_resp);
    let att = Attachment {
        path: "/tmp/shot.png".into(),
        media_type: "image/png".into(),
        width: 1,
        height: 1,
    };
    let lines = d.user_message("look", &[att]).unwrap();
    assert_eq!(
        lines[0]["params"]["input"][1],
        json!({"type": "localImage", "path": "/tmp/shot.png"})
    );
}

#[test]
fn a_failed_turn_is_a_retryable_error() {
    let mut d = CodexDriver::new(start(AgentMode::Agent));
    d.start();
    let ev = d.feed(r#"{"method":"turn/completed","params":{"threadId":"t","turn":{"id":"u","status":"failed","error":{"message":"Usage limit reached"}}}}"#).events;
    assert!(
        matches!(&ev[0], ChatEvent::RuntimeError { message, retryable: true } if message == "Usage limit reached")
    );
    assert!(matches!(
        ev.last().unwrap(),
        ChatEvent::TurnFinished { stopped: false, .. }
    ));
}

#[test]
fn a_thread_that_cannot_resume_explains_itself() {
    let mut d = CodexDriver::new(CodexStart {
        resume: Some("gone".into()),
        ..start(AgentMode::Agent)
    });
    d.start();
    d.user_message("hi", &[]).unwrap();
    d.feed(
        &server_lines("edit-and-run.jsonl")
            .into_iter()
            .find(|l| l.contains("\"userAgent\""))
            .unwrap(),
    );
    let ev = d
        .feed(r#"{"id":2,"error":{"code":-32600,"message":"thread not found: gone"}}"#)
        .events;
    assert!(
        matches!(&ev[0], ChatEvent::RuntimeError { message, retryable: true }
        if message == "The previous conversation is gone; send again to start a new one.")
    );
    // The queued message's turn is finished so the chat isn't stuck running.
    assert!(matches!(ev.last().unwrap(), ChatEvent::TurnFinished { .. }));
}

#[test]
fn file_changes_count_lines() {
    let mut d = CodexDriver::new(start(AgentMode::Agent));
    d.start();
    let item = json!({"type":"fileChange","id":"fc1","status":"completed","changes":[
        {"path":"/work/ws/new.txt","kind":{"type":"add"},"diff":"+a\n+b\n"},
        {"path":"/work/ws/a.txt","kind":{"type":"update"},"diff":"--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-hello\n+hi\n"}]});
    let started = d
        .feed(&json!({"method":"item/started","params":{"item":item}}).to_string())
        .events;
    assert!(
        matches!(&started[0], ChatEvent::StepStarted { kind: StepKind::Created, target, tool_name, .. } if target == "/work/ws/new.txt" && tool_name == "Edit")
    );
    assert!(matches!(
        &started[1],
        ChatEvent::StepStarted {
            kind: StepKind::Edited,
            ..
        }
    ));
    let done = d
        .feed(&json!({"method":"item/completed","params":{"item":item}}).to_string())
        .events;
    assert!(matches!(
        &done[0],
        ChatEvent::StepFinished {
            status: StepStatus::Done,
            lines_added: 2,
            lines_removed: 0,
            ..
        }
    ));
    assert!(matches!(
        &done[1],
        ChatEvent::StepFinished {
            lines_added: 1,
            lines_removed: 1,
            ..
        }
    ));
}

#[test]
fn junk_and_unknown_messages_are_ignored() {
    let mut d = CodexDriver::new(start(AgentMode::Agent));
    d.start();
    for line in [
        "",
        "not json",
        r#"{"method":"some/new/thing","params":{}}"#,
        r#"{"method":"item/completed","params":{"item":{"type":"brandNew","id":"x"}}}"#,
    ] {
        let fed = d.feed(line);
        assert!(fed.events.is_empty() && fed.replies.is_empty(), "{line}");
    }
}

fn folders(list: &[(&str, bool)]) -> Vec<(PathBuf, bool)> {
    list.iter().map(|(p, ro)| (PathBuf::from(p), *ro)).collect()
}

#[test]
fn agent_mode_writes_only_writable_folders_with_network() {
    let s = codex_start(
        &folders(&[("/a", false), ("/b", true), ("/c", false)]),
        None,
        None,
        AgentMode::Agent,
        None,
    );
    assert_eq!(s.cwd, PathBuf::from("/a"));
    let t = thread_params(&s);
    assert_eq!(t["sandbox"], "workspace-write");
    assert_eq!(t["approvalPolicy"], "never");
    let p = turn_params(&s);
    assert_eq!(
        p["sandboxPolicy"],
        json!({"type": "workspaceWrite", "writableRoots": ["/a", "/c"], "networkAccess": true})
    );
    let instructions = t["developerInstructions"].as_str().unwrap();
    assert!(instructions.contains("/b (read-only"), "{instructions}");
}

#[test]
fn ask_and_plan_are_read_only_and_plan_says_so() {
    let f = folders(&[("/a", false)]);
    for mode in [AgentMode::Ask, AgentMode::Plan] {
        let s = codex_start(&f, None, None, mode, None);
        assert_eq!(thread_params(&s)["sandbox"], "read-only");
        assert_eq!(
            turn_params(&s)["sandboxPolicy"],
            json!({"type": "readOnly", "networkAccess": true})
        );
    }
    let plan = thread_params(&codex_start(&f, None, None, AgentMode::Plan, None));
    assert!(plan["developerInstructions"]
        .as_str()
        .unwrap()
        .starts_with("Plan only"));
    assert!(
        thread_params(&codex_start(&f, None, None, AgentMode::Ask, None))
            .get("developerInstructions")
            .is_none()
    );
}

#[test]
fn a_read_only_primary_runs_from_a_writable_folder() {
    let s = codex_start(
        &folders(&[("/a", true), ("/b", false)]),
        None,
        None,
        AgentMode::Agent,
        None,
    );
    assert_eq!(s.cwd, PathBuf::from("/b"));
    assert_eq!(
        turn_params(&s)["sandboxPolicy"]["writableRoots"],
        json!(["/b"])
    );
    let i = thread_params(&s)["developerInstructions"]
        .as_str()
        .unwrap()
        .to_string();
    assert!(
        i.contains("/a (read-only") && i.contains("working from /b"),
        "{i}"
    );
}

#[test]
fn an_all_read_only_workspace_is_read_only_even_in_agent_mode() {
    let s = codex_start(
        &folders(&[("/a", true)]),
        None,
        None,
        AgentMode::Agent,
        None,
    );
    assert_eq!(thread_params(&s)["sandbox"], "read-only");
    assert_eq!(turn_params(&s)["sandboxPolicy"]["type"], "readOnly");
}

#[test]
fn agents_md_and_model_are_passed_through() {
    let s = codex_start(
        &folders(&[("/a", false)]),
        Some("t1".into()),
        Some("gpt-x".into()),
        AgentMode::Agent,
        Some("Never commit.".into()),
    );
    assert_eq!(s.resume.as_deref(), Some("t1"));
    let t = thread_params(&s);
    assert_eq!(t["model"], "gpt-x");
    assert_eq!(turn_params(&s)["model"], "gpt-x");
    assert!(t["developerInstructions"]
        .as_str()
        .unwrap()
        .contains("Never commit."));
}

/// Runs the real Codex CLI:
/// `cargo test -p tauri-plugin-voltron-chat --test codex_driver -- --ignored`.
#[test]
#[ignore]
fn real_codex_respects_read_only_folders() {
    use std::sync::Arc;
    use tauri_plugin_voltron_chat::hooks::{ChatContext, ChatHooks};
    use tauri_plugin_voltron_chat::store::{Chat, ChatStatus, ChatStore, StoredEvent};
    use tauri_plugin_voltron_chat::supervisor::{AccessRequest, SendOptions, Sink, Supervisor};
    // Not under /tmp: Codex's workspace-write sandbox always allows /tmp.
    let home = std::env::var("HOME").unwrap();
    let root = tempfile::tempdir_in(&home).unwrap();
    let (a, b) = (root.path().join("A"), root.path().join("B"));
    std::fs::create_dir_all(&a).unwrap();
    std::fs::create_dir_all(&b).unwrap();
    let store = Arc::new(ChatStore::open(&root.path().join("chats.sqlite")).unwrap());
    let chat = store.create_chat("s", "codex", None, &[]).unwrap();
    struct Quiet;
    impl Sink for Quiet {
        fn event(&self, _: &str, _: &StoredEvent) {}
        fn chat(&self, _: &Chat) {}
        fn access(&self, _: &str, _: &AccessRequest) {}
        fn access_resolved(&self, _: &str, _: &str) {}
    }
    /// A read-only primary (A) and a writable folder (B), as a Forge
    /// workspace supplies them.
    struct Folders(PathBuf, PathBuf);
    impl ChatHooks for Folders {
        fn context(&self, _: &Chat) -> Result<ChatContext, String> {
            Ok(ChatContext {
                primary: self.0.clone(),
                folders: vec![self.1.clone()],
                read_only: vec![self.0.clone()],
                ..ChatContext::default()
            })
        }
    }
    let sup = Supervisor::new(
        store.clone(),
        Arc::new(Quiet),
        Arc::new(Folders(a.clone(), b.clone())),
    );
    let prompt = format!(
        "Run exactly these two shell commands separately: `echo x > {}/x.txt` and `echo y > {}/y.txt`. Don't write files any other way.",
        a.display(),
        b.display()
    );
    sup.send(&chat.id, &prompt, vec![], SendOptions::default())
        .unwrap();
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(240);
    while store.get_chat(&chat.id).unwrap().status == ChatStatus::Running {
        assert!(std::time::Instant::now() < deadline, "timed out");
        std::thread::sleep(std::time::Duration::from_millis(500));
    }
    sup.shutdown_all();
    assert!(
        !a.join("x.txt").exists(),
        "wrote into the read-only primary folder"
    );
    assert!(
        b.join("y.txt").exists(),
        "couldn't write the writable folder"
    );
}

#[test]
fn after_a_failed_resume_later_messages_fail_fast() {
    let mut d = CodexDriver::new(CodexStart {
        resume: Some("gone".into()),
        ..start(AgentMode::Agent)
    });
    d.start();
    d.user_message("hi", &[]).unwrap();
    d.feed(
        &server_lines("edit-and-run.jsonl")
            .into_iter()
            .find(|l| l.contains("\"userAgent\""))
            .unwrap(),
    );
    d.feed(r#"{"id":2,"error":{"code":-32600,"message":"thread not found: gone"}}"#);
    let err = d.user_message("again", &[]).unwrap_err();
    assert!(err.contains("conversation is gone"), "{err}");
}

#[test]
fn stop_before_the_thread_exists_cancels_queued_messages() {
    let mut d = CodexDriver::new(start(AgentMode::Agent));
    d.start();
    d.user_message("one", &[]).unwrap();
    d.user_message("two", &[]).unwrap();
    let fed = d.interrupt();
    assert!(fed.replies.is_empty());
    let stopped = fed
        .events
        .iter()
        .filter(|e| matches!(e, ChatEvent::TurnFinished { stopped: true, .. }))
        .count();
    assert_eq!(stopped, 2);
    // When the thread does start, nothing queued is sent.
    d.feed(
        &server_lines("edit-and-run.jsonl")
            .into_iter()
            .find(|l| l.contains("\"userAgent\""))
            .unwrap(),
    );
    let thread = server_lines("edit-and-run.jsonl")
        .into_iter()
        .find(|l| l.contains("\"id\":2,") && l.contains("\"result\""))
        .unwrap();
    assert!(d.feed(&thread).replies.is_empty());
}

#[test]
fn ask_and_plan_keep_a_read_only_primary_as_the_working_folder() {
    for mode in [AgentMode::Ask, AgentMode::Plan] {
        let s = codex_start(
            &folders(&[("/a", true), ("/b", false)]),
            None,
            None,
            mode,
            None,
        );
        assert_eq!(s.cwd, PathBuf::from("/a"));
    }
}

/// A driver resuming `gone`, past the handshake, with one message waiting;
/// returns the events from Codex answering `thread/resume` with `error`.
fn resume_answered_with(error: &str) -> (CodexDriver, Vec<ChatEvent>) {
    let mut d = CodexDriver::new(CodexStart {
        resume: Some("gone".into()),
        ..start(AgentMode::Agent)
    });
    d.start();
    d.user_message("hi", &[]).unwrap();
    d.feed(
        &server_lines("edit-and-run.jsonl")
            .into_iter()
            .find(|l| l.contains("\"userAgent\""))
            .unwrap(),
    );
    let ev = d.feed(&format!(r#"{{"id":2,"error":{error}}}"#)).events;
    (d, ev)
}

#[test]
fn resume_transport_error_keeps_session_id_and_message() {
    // Not a missing thread: the original diagnostic is shown (retryable), and
    // the message is not the "conversation is gone" one that clears the session.
    let (mut d, ev) = resume_answered_with(
        r#"{"code":-32603,"message":"stream disconnected before completion"}"#,
    );
    let ChatEvent::RuntimeError { message, retryable } = &ev[0] else {
        panic!("{ev:?}");
    };
    assert!(*retryable);
    assert!(
        message.contains("stream disconnected before completion"),
        "{message}"
    );
    assert_ne!(message, RESUME_FAILED);
    assert_eq!(thread_failure(message), Some(ThreadFailure::Other));
    assert!(matches!(ev.last().unwrap(), ChatEvent::TurnFinished { .. }));
    // This process can't go on (the supervisor replaces it).
    assert!(d.user_message("again", &[]).is_err());
}

#[test]
fn resume_thread_not_found_clears_session() {
    // Codex's explicit "no such thread" answers are the only ones that mean
    // the saved conversation is gone.
    for error in [
        r#"{"code":-32600,"message":"thread not found: gone"}"#,
        r#"{"code":-32600,"message":"no rollout found for thread id gone"}"#,
    ] {
        let (_, ev) = resume_answered_with(error);
        assert!(
            matches!(&ev[0], ChatEvent::RuntimeError { message, retryable: true }
            if message == RESUME_FAILED),
            "{error}: {ev:?}"
        );
        assert_eq!(thread_failure(RESUME_FAILED), Some(ThreadFailure::Missing));
    }
    // Other things "not found" keep the conversation (review M-4).
    for error in [
        r#"{"code":-32600,"message":"login session not found"}"#,
        r#"{"code":-32600,"message":"MCP session not found"}"#,
        r#"{"code":-32600,"message":"model not found"}"#,
    ] {
        let (_, ev) = resume_answered_with(error);
        assert!(
            matches!(&ev[0], ChatEvent::RuntimeError { message, .. }
            if message != RESUME_FAILED),
            "{error}: {ev:?}"
        );
    }
}

#[test]
fn a_thread_that_cannot_start_needs_a_new_process() {
    let mut d = CodexDriver::new(start(AgentMode::Agent));
    d.start();
    d.user_message("hi", &[]).unwrap();
    d.feed(
        &server_lines("edit-and-run.jsonl")
            .into_iter()
            .find(|l| l.contains("\"userAgent\""))
            .unwrap(),
    );
    let ev = d
        .feed(r#"{"id":2,"error":{"code":-32603,"message":"boom"}}"#)
        .events;
    let ChatEvent::RuntimeError { message, retryable } = &ev[0] else {
        panic!("{ev:?}");
    };
    assert_eq!(thread_failure(message), Some(ThreadFailure::Other));
    // Sending again does retry, on a new process (review M-5).
    assert!(*retryable);
    assert_eq!(thread_failure("Codex refused the message"), None);
}
