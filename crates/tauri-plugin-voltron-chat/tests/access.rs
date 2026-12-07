//! Access requests: the `request_folder_access` tool server (`mcp`), the
//! app's socket, the card sent to the sink, and the user's answer.

mod common;

use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::time::Duration;

use common::{turns, Env};
use serde_json::{json, Value};
use tauri_plugin_voltron_chat::events::ChatEvent;
use tauri_plugin_voltron_chat::mcp;
use tauri_plugin_voltron_chat::store::ChatStatus;
use tauri_plugin_voltron_chat::supervisor::{AccessReply, Supervisor};

fn folder(env: &Env, name: &str) -> PathBuf {
    let p = env.dir.path().join(name);
    std::fs::create_dir_all(&p).unwrap();
    p
}

/// What the MCP process does: ask the app over its socket, on a thread
/// (it blocks until the user answers).
fn ask(
    sup: &Supervisor,
    chat_id: &str,
    path: &Path,
) -> mpsc::Receiver<Result<AccessReply, String>> {
    let socket = sup.access_socket().expect("socket");
    let (tx, rx) = mpsc::channel();
    let chat_id = chat_id.to_string();
    let path = path.display().to_string();
    std::thread::spawn(move || {
        let _ = tx.send(mcp::ask_app(&socket, &chat_id, &path, "to read the docs"));
    });
    rx
}

fn answer(rx: &mpsc::Receiver<Result<AccessReply, String>>) -> AccessReply {
    rx.recv_timeout(Duration::from_secs(10))
        .expect("no answer")
        .expect("socket error")
}

fn no_answer_yet(rx: &mpsc::Receiver<Result<AccessReply, String>>) {
    assert!(
        rx.recv_timeout(Duration::from_millis(200)).is_err(),
        "answered without the user"
    );
}

/// An env whose chat has run one turn and is idle.
fn idle_env() -> Env {
    let env = Env::new("replay", "simple_read.jsonl");
    env.send("hi");
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    env.wait_status(ChatStatus::Idle);
    env
}

// ---- Offering the tool server ----

fn with_mcp(env: &mut Env, codex: bool) {
    let mut sup = env
        .supervisor()
        .with_mcp_command(PathBuf::from("/Apps/Helm"), vec![]);
    sup = if codex {
        sup.with_codex_path(PathBuf::from(format!(
            "{}/tests/fake-codex.py",
            common::manifest()
        )))
        .with_env(Env::codex_env(env.dir.path(), "replay"))
    } else {
        sup.with_claude_path(PathBuf::from(format!(
            "{}/tests/fake-claude.sh",
            common::manifest()
        )))
        .with_env(Env::claude_env(
            env.dir.path(),
            "replay",
            "simple_read.jsonl",
        ))
    };
    env.sup.shutdown_all();
    env.sup = sup;
}

#[test]
fn claude_chats_are_offered_the_access_tool_preapproved() {
    let mut env = Env::new("replay", "simple_read.jsonl");
    with_mcp(&mut env, false);
    env.send("hi");
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    let args = env.file("args.log");
    let socket = env.sup.access_socket().unwrap();
    assert!(args.contains("--mcp-config"), "{args}");
    assert!(args.contains(r#""voltron-chat":{"#), "{args}");
    assert!(args.contains(r#""command":"/Apps/Helm""#), "{args}");
    assert!(args.contains(r#""args":["--voltron-chat-mcp"]"#), "{args}");
    assert!(
        args.contains(&format!(r#""VOLTRON_CHAT_SOCKET":"{}""#, socket.display())),
        "{args}"
    );
    assert!(
        args.contains(&format!(r#""VOLTRON_CHAT_ID":"{}""#, env.chat.id)),
        "{args}"
    );
    assert!(args.contains("mcp__voltron-chat"), "{args}");
}

#[test]
fn the_access_tool_sits_beside_the_hooks_tool_servers() {
    let mut env = Env::new("replay", "simple_read.jsonl");
    with_mcp(&mut env, false);
    env.hooks.ctx.lock().unwrap().mcp_servers = vec![(
        "forge".into(),
        vec!["/Apps/Forge".into(), "--mcp-todos".into()],
        vec![],
    )];
    env.send("hi");
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    let args = env.file("args.log");
    assert!(args.contains(r#""forge":{"#), "{args}");
    assert!(args.contains(r#""voltron-chat":{"#), "{args}");
    assert!(
        args.contains("--allowedTools mcp__forge mcp__voltron-chat"),
        "{args}"
    );
}

#[test]
fn codex_chats_are_offered_the_access_tool_preapproved() {
    let mut env = Env::codex("replay");
    with_mcp(&mut env, true);
    env.send("hi");
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    let args = env.file("args.log");
    assert!(
        args.contains(r#"mcp_servers.voltron-chat.command="/Apps/Helm""#),
        "{args}"
    );
    assert!(
        args.contains(r#"mcp_servers.voltron-chat.args=["--voltron-chat-mcp"]"#),
        "{args}"
    );
    assert!(
        args.contains(&format!(r#"VOLTRON_CHAT_ID="{}""#, env.chat.id)),
        "{args}"
    );
    assert!(
        args.contains(r#"mcp_servers.voltron-chat.default_tools_approval_mode="approve""#),
        "{args}"
    );
    // The user may take minutes to answer: Codex's 60 s default would time
    // the call out on the agent's side.
    assert!(
        args.contains(&format!(
            "mcp_servers.voltron-chat.tool_timeout_sec={}",
            tauri_plugin_voltron_chat::mcp::TOOL_TIMEOUT_SECS
        )),
        "{args}"
    );
    const { assert!(tauri_plugin_voltron_chat::mcp::TOOL_TIMEOUT_SECS >= 3600) };
}

#[test]
fn only_the_access_tool_gets_the_long_codex_timeout() {
    let mut env = Env::codex("replay");
    with_mcp(&mut env, true);
    env.hooks.ctx.lock().unwrap().mcp_servers = vec![(
        "forge".into(),
        vec!["/Apps/Forge".into(), "--mcp-todos".into()],
        vec![],
    )];
    env.send("hi");
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    let args = env.file("args.log");
    assert!(args.contains("mcp_servers.forge.command="), "{args}");
    assert!(
        !args.contains("mcp_servers.forge.tool_timeout_sec"),
        "{args}"
    );
}

#[test]
fn without_an_mcp_command_no_access_tool_is_offered() {
    let env = Env::new("replay", "simple_read.jsonl");
    env.send("hi");
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    assert!(!env.file("args.log").contains("voltron-chat"));
}

// ---- Asking and answering ----

#[test]
fn an_outside_folder_reaches_the_sink_and_allowing_adds_it_and_respawns() {
    let env = idle_env();
    // The real folder (temp folders sit behind /var -> /private/var on macOS).
    let outside = folder(&env, "outside").canonicalize().unwrap();
    let rx = ask(&env.sup, &env.chat.id, &outside);
    let (chat_id, req) = env.sink.wait_access(1);
    assert_eq!(chat_id, env.chat.id);
    assert_eq!(req.path, outside);
    assert_eq!(req.reason, "to read the docs");
    assert!(req.exists);
    assert_eq!(env.sup.pending_access(&env.chat.id), vec![req.clone()]);
    no_answer_yet(&rx);

    let pid = env.sup.child_pids()[0];
    env.sup.respond_access(&env.chat.id, &req.id, true).unwrap();
    let reply = answer(&rx);
    assert!(reply.allowed);
    assert!(reply.message.contains("allowed"), "{}", reply.message);
    assert_eq!(
        env.store.get_chat(&env.chat.id).unwrap().folders,
        vec![outside.clone()]
    );
    assert!(env
        .sink
        .chats
        .lock()
        .unwrap()
        .iter()
        .any(|c| c.folders == vec![outside.clone()]));
    // The idle process was closed so the next message launches with it.
    assert!(env.sup.child_pids().is_empty());
    assert!(!common::alive(pid));
    assert!(env.sup.pending_access(&env.chat.id).is_empty());
    env.send("now read it");
    env.sink.wait_for("second turn", |e| turns(e) == 2);
    let second = env.file("args.log").lines().nth(1).unwrap().to_string();
    assert!(
        second.contains(&format!("--add-dir {}", outside.display())),
        "{second}"
    );
    assert!(second.contains("--resume"), "{second}");
}

#[test]
fn allowing_mid_turn_keeps_the_turn_and_applies_on_the_next_spawn() {
    let env = Env::new("hang", "simple_read.jsonl");
    env.send("long");
    env.wait_step();
    // The real folder (temp folders sit behind /var -> /private/var on macOS).
    let outside = folder(&env, "outside").canonicalize().unwrap();
    let rx = ask(&env.sup, &env.chat.id, &outside);
    let (_, req) = env.sink.wait_access(1);
    env.sup.respond_access(&env.chat.id, &req.id, true).unwrap();
    assert!(answer(&rx).allowed);
    assert_eq!(env.sup.child_pids().len(), 1, "a running turn was killed");
    env.sup.stop(&env.chat.id).unwrap();
    env.sink.wait_for("stopped", |e| turns(e) == 1);
    env.send("again");
    env.wait_spawns(2);
    let second = env.file("args.log").lines().nth(1).unwrap().to_string();
    assert!(
        second.contains(&format!("--add-dir {}", outside.display())),
        "{second}"
    );
}

#[test]
fn denying_leaves_the_chat_alone() {
    let env = idle_env();
    let outside = folder(&env, "outside");
    let rx = ask(&env.sup, &env.chat.id, &outside);
    let (_, req) = env.sink.wait_access(1);
    env.sup
        .respond_access(&env.chat.id, &req.id, false)
        .unwrap();
    let reply = answer(&rx);
    assert!(!reply.allowed);
    assert!(reply.message.contains("denied"), "{}", reply.message);
    assert!(env.store.get_chat(&env.chat.id).unwrap().folders.is_empty());
    assert_eq!(env.sup.child_pids().len(), 1, "process was closed");
}

#[test]
fn a_missing_folder_is_flagged_and_cannot_be_allowed() {
    // Review Focus 2.
    let env = idle_env();
    let missing = env.dir.path().join("not-there");
    let rx = ask(&env.sup, &env.chat.id, &missing);
    let (_, req) = env.sink.wait_access(1);
    assert!(!req.exists);
    let err = env
        .sup
        .respond_access(&env.chat.id, &req.id, true)
        .unwrap_err();
    assert_eq!(err, "That folder doesn't exist");
    assert!(env.store.get_chat(&env.chat.id).unwrap().folders.is_empty());
    // Still waiting: the user can deny it.
    no_answer_yet(&rx);
    env.sup
        .respond_access(&env.chat.id, &req.id, false)
        .unwrap();
    assert!(!answer(&rx).allowed);
}

#[test]
fn a_folder_already_in_the_chat_is_answered_without_a_card() {
    // Review Focus 2.
    let env = idle_env();
    let hook = folder(&env, "hook");
    let own = folder(&env, "own");
    env.hooks.ctx.lock().unwrap().folders = vec![hook.clone()];
    env.store
        .set_folders(&env.chat.id, None, std::slice::from_ref(&own))
        .unwrap();
    let inside = folder(&env, "ws/src");
    let file = env.ws.join("README.md");
    std::fs::write(&file, "x").unwrap();
    for path in [env.ws.clone(), inside, hook, own.join("."), file] {
        let reply = answer(&ask(&env.sup, &env.chat.id, &path));
        assert!(reply.allowed, "{path:?}");
        assert!(
            reply.message.contains("already available"),
            "{path:?}: {}",
            reply.message
        );
    }
    assert!(
        env.sink.access.lock().unwrap().is_empty(),
        "a card was shown"
    );
}

#[test]
fn a_relative_path_is_refused_without_a_card() {
    let env = idle_env();
    let reply = answer(&ask(&env.sup, &env.chat.id, Path::new("docs")));
    assert!(!reply.allowed);
    assert!(reply.message.contains("full path"), "{}", reply.message);
    assert!(env.sink.access.lock().unwrap().is_empty());
}

#[test]
fn a_tilde_path_is_expanded_to_home() {
    let env = idle_env();
    let rx = ask(
        &env.sup,
        &env.chat.id,
        Path::new("~/voltron-chat-test-nowhere"),
    );
    let (_, req) = env.sink.wait_access(1);
    let home = PathBuf::from(std::env::var("HOME").unwrap());
    assert_eq!(req.path, home.join("voltron-chat-test-nowhere"));
    env.sup
        .respond_access(&env.chat.id, &req.id, false)
        .unwrap();
    answer(&rx);
}

#[test]
fn answering_an_unknown_or_other_chats_request_fails() {
    let env = idle_env();
    assert!(env.sup.respond_access(&env.chat.id, "nope", true).is_err());
    let outside = folder(&env, "outside");
    let rx = ask(&env.sup, &env.chat.id, &outside);
    let (_, req) = env.sink.wait_access(1);
    assert!(env.sup.respond_access("other-chat", &req.id, true).is_err());
    env.sup
        .respond_access(&env.chat.id, &req.id, false)
        .unwrap();
    answer(&rx);
}

#[test]
fn shutting_down_answers_waiting_requests() {
    let env = idle_env();
    let outside = folder(&env, "outside");
    let rx = ask(&env.sup, &env.chat.id, &outside);
    env.sink.wait_access(1);
    env.sup.shutdown_all();
    let reply = answer(&rx);
    assert!(!reply.allowed);
    assert!(env.sup.pending_access(&env.chat.id).is_empty());
}

/// The request was answered "denied" with a message containing `why`, the
/// card is gone from the pending list, and the sink heard it resolved.
fn denied_and_resolved(
    env: &Env,
    rx: &mpsc::Receiver<Result<AccessReply, String>>,
    id: &str,
    why: &str,
) {
    let reply = answer(rx);
    assert!(!reply.allowed);
    assert!(reply.message.contains(why), "{}", reply.message);
    assert!(env.sup.pending_access(&env.chat.id).is_empty());
    assert!(
        env.sink
            .resolved
            .lock()
            .unwrap()
            .contains(&(env.chat.id.clone(), id.to_string())),
        "the sink never heard {id} resolved"
    );
}

#[test]
fn answering_a_request_tells_the_sink_it_is_resolved() {
    let env = idle_env();
    let outside = folder(&env, "outside");
    let rx = ask(&env.sup, &env.chat.id, &outside);
    let (_, req) = env.sink.wait_access(1);
    env.sup
        .respond_access(&env.chat.id, &req.id, false)
        .unwrap();
    denied_and_resolved(&env, &rx, &req.id, "denied");
}

#[test]
fn stopping_a_turn_answers_its_waiting_requests() {
    let env = Env::new("hang", "simple_read.jsonl");
    env.send("long");
    env.wait_step();
    let outside = folder(&env, "outside");
    let rx = ask(&env.sup, &env.chat.id, &outside);
    let (_, req) = env.sink.wait_access(1);
    env.sup.stop(&env.chat.id).unwrap();
    denied_and_resolved(&env, &rx, &req.id, "stopped");
}

#[test]
fn a_turn_that_ends_answers_its_waiting_requests() {
    let env = Env::new("replay", "simple_read.jsonl");
    let outside = folder(&env, "outside");
    let rx = ask(&env.sup, &env.chat.id, &outside);
    let (_, req) = env.sink.wait_access(1);
    env.send("hi");
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    denied_and_resolved(&env, &rx, &req.id, "turn ended");
}

#[test]
fn closing_a_chats_process_answers_its_waiting_requests() {
    let env = idle_env();
    let outside = folder(&env, "outside");
    let rx = ask(&env.sup, &env.chat.id, &outside);
    let (_, req) = env.sink.wait_access(1);
    env.sup.close_chat(&env.chat.id);
    denied_and_resolved(&env, &rx, &req.id, "stopped");
}

#[test]
fn closing_an_idle_process_answers_its_waiting_requests() {
    let env = idle_env();
    let outside = folder(&env, "outside");
    let rx = ask(&env.sup, &env.chat.id, &outside);
    let (_, req) = env.sink.wait_access(1);
    assert!(env.sup.close_if_idle(&env.chat.id));
    denied_and_resolved(&env, &rx, &req.id, "stopped");
}

#[test]
fn reaping_an_idle_process_answers_its_waiting_requests() {
    let env = Env::with_idle("replay", "simple_read.jsonl", Duration::ZERO);
    env.send("hi");
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    env.wait_status(ChatStatus::Idle);
    let outside = folder(&env, "outside");
    let rx = ask(&env.sup, &env.chat.id, &outside);
    let (_, req) = env.sink.wait_access(1);
    env.sup.reap_idle();
    assert!(env.sup.child_pids().is_empty());
    denied_and_resolved(&env, &rx, &req.id, "stopped");
}

#[test]
fn a_crashed_agent_answers_its_waiting_requests() {
    let env = idle_env();
    let pid = env.sup.child_pids()[0];
    let outside = folder(&env, "outside");
    let rx = ask(&env.sup, &env.chat.id, &outside);
    let (_, req) = env.sink.wait_access(1);
    std::process::Command::new("kill")
        .args(["-9", &pid.to_string()])
        .status()
        .unwrap();
    denied_and_resolved(&env, &rx, &req.id, "stopped");
}

#[test]
fn a_new_request_after_a_dead_one_still_gets_a_card() {
    // The stale request is answered on stop, so the agent's next one is seen.
    let env = Env::new("hang", "simple_read.jsonl");
    env.send("long");
    env.wait_step();
    let outside = folder(&env, "outside");
    let rx = ask(&env.sup, &env.chat.id, &outside);
    env.sink.wait_access(1);
    env.sup.stop(&env.chat.id).unwrap();
    assert!(!answer(&rx).allowed);
    env.sink.wait_for("stopped", |e| turns(e) == 1);
    let rx2 = ask(&env.sup, &env.chat.id, &outside);
    let (_, req2) = env.sink.wait_access(2);
    assert_eq!(env.sup.pending_access(&env.chat.id), vec![req2.clone()]);
    env.sup
        .respond_access(&env.chat.id, &req2.id, false)
        .unwrap();
    assert!(!answer(&rx2).allowed);
}

#[test]
fn deleting_a_chat_answers_its_waiting_requests() {
    let env = idle_env();
    let outside = folder(&env, "outside");
    let rx = ask(&env.sup, &env.chat.id, &outside);
    env.sink.wait_access(1);
    env.sup.delete_chat(&env.chat.id).unwrap();
    assert!(!answer(&rx).allowed);
}

#[test]
fn an_unknown_chat_is_refused_without_a_card() {
    let env = idle_env();
    let outside = folder(&env, "outside");
    let reply = answer(&ask(&env.sup, "no-such-chat", &outside));
    assert!(!reply.allowed);
    assert!(env.sink.access.lock().unwrap().is_empty());
}

// ---- The tool server (MCP over stdio) ----

fn serve(
    lines: &[Value],
    ask: &(dyn Fn(&str, &str) -> Result<String, String> + Sync),
) -> Vec<Value> {
    let input: String = lines.iter().map(|l| format!("{l}\n")).collect();
    let mut out = Vec::new();
    mcp::serve(input.as_bytes(), &mut out, ask);
    String::from_utf8(out)
        .unwrap()
        .lines()
        .map(|l| serde_json::from_str(l).unwrap())
        .collect()
}

fn call(id: u32, args: Value) -> Value {
    json!({"jsonrpc":"2.0","id":id,"method":"tools/call","params":{"name":"request_folder_access","arguments":args}})
}

#[test]
fn handshake_lists_request_folder_access_and_ignores_notifications() {
    let out = serve(
        &[
            json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}),
            json!({"jsonrpc":"2.0","method":"notifications/initialized"}),
            json!({"jsonrpc":"2.0","id":2,"method":"tools/list"}),
            json!({"jsonrpc":"2.0","id":3,"method":"ping"}),
            json!({"jsonrpc":"2.0","id":4,"method":"bogus"}),
        ],
        &|_, _| unreachable!(),
    );
    assert_eq!(out.len(), 4);
    assert_eq!(out[0]["result"]["serverInfo"]["name"], "voltron-chat");
    assert_eq!(out[0]["result"]["protocolVersion"], "2025-06-18");
    let tools = out[1]["result"]["tools"].as_array().unwrap();
    assert_eq!(tools.len(), 1);
    assert_eq!(tools[0]["name"], "request_folder_access");
    assert_eq!(
        tools[0]["inputSchema"]["required"],
        json!(["path", "reason"])
    );
    assert_eq!(out[2]["result"], json!({}));
    assert_eq!(out[3]["error"]["code"], -32601);
}

#[test]
fn a_call_asks_the_app_and_returns_its_answer() {
    let asked = std::sync::Mutex::new(Vec::new());
    let out = serve(
        &[
            call(1, json!({"path":"/x","reason":"docs"})),
            call(2, json!({"path":"/y"})),
            json!({"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"nope","arguments":{}}}),
        ],
        &|path, reason| {
            asked
                .lock()
                .unwrap()
                .push((path.to_string(), reason.to_string()));
            if path == "/x" {
                Ok("The user allowed access to /x.".into())
            } else {
                Err("Couldn't reach the app.".into())
            }
        },
    );
    // Calls run side by side, so replies come back by id, in any order.
    let mut asked = asked.into_inner().unwrap();
    asked.sort();
    assert_eq!(
        asked,
        vec![
            ("/x".to_string(), "docs".to_string()),
            ("/y".to_string(), String::new())
        ]
    );
    let by_id = |id: u32| out.iter().find(|r| r["id"] == id).expect("reply").clone();
    assert_eq!(
        by_id(1)["result"]["content"][0]["text"],
        "The user allowed access to /x."
    );
    assert!(by_id(1)["result"].get("isError").is_none());
    assert_eq!(by_id(2)["result"]["isError"], true);
    assert_eq!(by_id(3)["result"]["isError"], true);
}

#[test]
fn a_call_waiting_for_the_user_does_not_block_the_next_one() {
    // The first call waits until the second has been asked: a server that
    // handles one call at a time would never ask the second.
    let (tx, rx) = mpsc::channel::<()>();
    let tx = std::sync::Mutex::new(tx);
    let rx = std::sync::Mutex::new(rx);
    let out = serve(
        &[
            call(1, json!({"path":"/slow","reason":"a"})),
            call(2, json!({"path":"/fast","reason":"b"})),
        ],
        &|path, _| {
            if path == "/slow" {
                match rx.lock().unwrap().recv_timeout(Duration::from_secs(5)) {
                    Ok(()) => Ok("slow answered".into()),
                    Err(_) => Err("blocked".into()),
                }
            } else {
                let _ = tx.lock().unwrap().send(());
                Ok("fast answered".into())
            }
        },
    );
    let by_id = |id: u32| out.iter().find(|r| r["id"] == id).expect("reply").clone();
    assert_eq!(by_id(1)["result"]["content"][0]["text"], "slow answered");
    assert_eq!(by_id(2)["result"]["content"][0]["text"], "fast answered");
}

#[test]
fn a_call_without_a_path_is_a_tool_error() {
    let out = serve(&[call(1, json!({"reason":"x"}))], &|_, _| unreachable!());
    assert_eq!(out[0]["result"]["isError"], true);
}

#[test]
fn garbage_input_gets_a_parse_error_and_the_server_keeps_going() {
    let mut out = Vec::new();
    mcp::serve(
        "not json\n{\"jsonrpc\":\"2.0\",\"id\":9,\"method\":\"ping\"}\n".as_bytes(),
        &mut out,
        &|_, _| unreachable!(),
    );
    let text = String::from_utf8(out).unwrap();
    assert!(text.contains("-32700"));
    assert!(text.contains("\"id\":9"));
}

#[test]
fn the_tool_server_reaches_the_app_over_its_socket() {
    let env = idle_env();
    let outside = folder(&env, "outside");
    let socket = env.sup.access_socket().unwrap();
    let chat_id = env.chat.id.clone();
    let line = call(1, json!({"path": outside, "reason": "docs"}));
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let mut out = Vec::new();
        let input = format!("{line}\n");
        mcp::serve(input.as_bytes(), &mut out, &|path, reason| {
            mcp::ask_app(&socket, &chat_id, path, reason).map(|r| r.message)
        });
        let _ = tx.send(String::from_utf8(out).unwrap());
    });
    let (_, req) = env.sink.wait_access(1);
    env.sup.respond_access(&env.chat.id, &req.id, true).unwrap();
    let out = rx.recv_timeout(Duration::from_secs(10)).unwrap();
    assert!(out.contains("allowed"), "{out}");
}

#[test]
fn a_missing_socket_is_a_tool_error_not_a_hang() {
    let err = mcp::ask_app(Path::new("/nonexistent/voltron.sock"), "c", "/x", "r").unwrap_err();
    assert!(err.contains("Couldn't reach"), "{err}");
}

#[test]
fn maybe_run_does_nothing_without_its_flag() {
    assert!(!mcp::maybe_run());
}

#[test]
fn an_access_request_does_not_touch_the_chats_events() {
    let env = idle_env();
    let before = env.events().len();
    let outside = folder(&env, "outside");
    let rx = ask(&env.sup, &env.chat.id, &outside);
    let (_, req) = env.sink.wait_access(1);
    env.sup
        .respond_access(&env.chat.id, &req.id, false)
        .unwrap();
    answer(&rx);
    assert_eq!(env.events().len(), before);
    assert!(!env
        .events()
        .iter()
        .any(|e| matches!(e.event, ChatEvent::RuntimeError { .. })));
}

// ---- Symlinks: the card and the grant are the real folder (V-ISSUE-2) ----

#[test]
fn symlink_to_home_is_presented_and_granted_as_home() {
    // An agent that can write in its folder links a harmless-looking name to
    // a much larger folder (here a stand-in for the home folder) and asks for
    // it. The card shows, and Allow grants, the real folder.
    let env = idle_env();
    let home = folder(&env, "home").canonicalize().unwrap();
    let link = env.ws.join("cache");
    std::os::unix::fs::symlink(&home, &link).unwrap();
    let rx = ask(&env.sup, &env.chat.id, &link);
    let (_, req) = env.sink.wait_access(1);
    assert_eq!(req.path, home);
    assert_eq!(req.requested, link);
    assert!(req.exists);

    env.sup.respond_access(&env.chat.id, &req.id, true).unwrap();
    let reply = answer(&rx);
    assert!(reply.allowed);
    assert!(
        reply.message.contains(&home.display().to_string()),
        "{}",
        reply.message
    );
    assert_eq!(
        env.store.get_chat(&env.chat.id).unwrap().folders,
        vec![home.clone()]
    );
    env.send("now read it");
    env.sink.wait_for("second turn", |e| turns(e) == 2);
    let second = env.file("args.log").lines().nth(1).unwrap().to_string();
    assert!(
        second.contains(&format!("--add-dir {}", home.display())),
        "{second}"
    );
    assert!(!second.contains(&link.display().to_string()), "{second}");
}

#[test]
fn target_changed_between_request_and_approval_is_refused() {
    let env = idle_env();
    let first = folder(&env, "first").canonicalize().unwrap();
    let second = folder(&env, "second").canonicalize().unwrap();
    let link = env.ws.join("cache");
    std::os::unix::fs::symlink(&first, &link).unwrap();
    let rx = ask(&env.sup, &env.chat.id, &link);
    let (_, req) = env.sink.wait_access(1);
    assert_eq!(req.path, first);

    // The link now points elsewhere: Allow on the old card grants nothing.
    std::fs::remove_file(&link).unwrap();
    std::os::unix::fs::symlink(&second, &link).unwrap();
    let err = env
        .sup
        .respond_access(&env.chat.id, &req.id, true)
        .unwrap_err();
    assert!(err.contains("changed"), "{err}");
    assert!(env.store.get_chat(&env.chat.id).unwrap().folders.is_empty());
    no_answer_yet(&rx);
    // The old card goes; a new one asks about the real target.
    assert!(env
        .sink
        .resolved
        .lock()
        .unwrap()
        .contains(&(env.chat.id.clone(), req.id.clone())));
    let (_, again) = env.sink.wait_access(2);
    assert_ne!(again.id, req.id);
    assert_eq!(again.path, second);
    assert_eq!(again.requested, link);
    // The new card says what changed.
    assert_eq!(again.changed_from.as_deref(), Some(first.as_path()));
    assert_eq!(req.changed_from, None);
    assert_eq!(env.sup.pending_access(&env.chat.id), vec![again.clone()]);

    env.sup
        .respond_access(&env.chat.id, &again.id, true)
        .unwrap();
    assert!(answer(&rx).allowed);
    assert_eq!(
        env.store.get_chat(&env.chat.id).unwrap().folders,
        vec![second]
    );
}

#[test]
fn a_file_through_a_symlink_asks_for_its_real_folder() {
    let env = idle_env();
    let real = folder(&env, "real").canonicalize().unwrap();
    std::fs::write(real.join("notes.md"), "x").unwrap();
    let link = env.ws.join("docs");
    std::os::unix::fs::symlink(&real, &link).unwrap();
    let rx = ask(&env.sup, &env.chat.id, &link.join("notes.md"));
    let (_, req) = env.sink.wait_access(1);
    assert_eq!(req.path, real);
    assert_eq!(req.requested, link);
    env.sup
        .respond_access(&env.chat.id, &req.id, false)
        .unwrap();
    answer(&rx);
}
