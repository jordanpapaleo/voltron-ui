use tauri_plugin_voltron_chat::events::{ChatEvent, StepKind, StepStatus};
use tauri_plugin_voltron_chat::runtime::claude::parser::{excerpt, ClaudeStreamParser};

fn fixture(name: &str) -> String {
    std::fs::read_to_string(format!(
        "{}/tests/fixtures/claude/{name}",
        env!("CARGO_MANIFEST_DIR")
    ))
    .unwrap()
}

fn parse(name: &str) -> Vec<ChatEvent> {
    let mut p = ClaudeStreamParser::new();
    fixture(name).lines().flat_map(|l| p.feed(l)).collect()
}

fn stored(events: &[ChatEvent]) -> Vec<&ChatEvent> {
    events.iter().filter(|e| !e.is_delta()).collect()
}

fn steps_started(events: &[ChatEvent]) -> Vec<(StepKind, String, String)> {
    events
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
        .collect()
}

fn finished(events: &[ChatEvent]) -> Vec<(StepStatus, u32, u32, String)> {
    events
        .iter()
        .filter_map(|e| match e {
            ChatEvent::StepFinished {
                status,
                lines_added,
                lines_removed,
                output_excerpt,
                ..
            } => Some((
                *status,
                *lines_added,
                *lines_removed,
                output_excerpt.clone(),
            )),
            _ => None,
        })
        .collect()
}

#[test]
fn simple_read_yields_session_step_text_turn() {
    let events = parse("simple_read.jsonl");
    let kept = stored(&events);
    assert!(matches!(
        kept.first(),
        Some(ChatEvent::SessionStarted { .. })
    ));
    assert!(matches!(
        kept.last(),
        Some(ChatEvent::TurnFinished { stopped: false, .. })
    ));
    let steps = steps_started(&events);
    assert!(steps
        .iter()
        .any(|(k, t, _)| *k == StepKind::Read && t.ends_with("README.md")));
    assert!(finished(&events).iter().all(|f| f.0 == StepStatus::Done));
    assert!(events
        .iter()
        .any(|e| matches!(e, ChatEvent::TextDone { text } if text.contains("hello from forge"))));
}

#[test]
fn session_started_carries_model_version_skills_and_mcp() {
    let events = parse("simple_read.jsonl");
    let ChatEvent::SessionStarted {
        runtime_session_id,
        model,
        skills,
        mcp_servers,
        runtime_version,
        ..
    } = &events[0]
    else {
        panic!("first event was {:?}", events[0]);
    };
    assert!(!runtime_session_id.is_empty());
    assert_eq!(model, "claude-haiku-5-5");
    assert_eq!(runtime_version, "2.1.328");
    assert!(!skills.is_empty());
    assert!(mcp_servers.iter().all(|m| !m.name.is_empty()));
}

#[test]
fn partial_messages_stream_text_deltas() {
    let events = parse("simple_read.jsonl");
    let deltas: String = events
        .iter()
        .filter_map(|e| match e {
            ChatEvent::TextDelta { text } => Some(text.as_str()),
            _ => None,
        })
        .collect();
    assert!(deltas.contains("hello from forge"));
}

#[test]
fn edit_counts_lines_from_the_patch() {
    let events = parse("edit_and_bash.jsonl");
    let steps = steps_started(&events);
    let edit = steps
        .iter()
        .position(|(k, _, _)| *k == StepKind::Edited)
        .expect("an Edited step");
    assert!(steps[edit].1.ends_with("notes.txt"));
    let results = finished(&events);
    assert_eq!((results[edit].1, results[edit].2), (1, 1));
}

#[test]
fn bash_step_is_terminal_with_command_target() {
    let events = parse("edit_and_bash.jsonl");
    let (_, target, tool) = steps_started(&events)
        .into_iter()
        .find(|(k, _, _)| *k == StepKind::Terminal)
        .expect("a Terminal step");
    assert_eq!(tool, "Bash");
    assert!(target.contains("wc -l notes.txt"), "{target}");
}

#[test]
fn failed_tool_result_marks_failed() {
    let events = parse("denied_write.jsonl");
    let failed: Vec<_> = finished(&events)
        .into_iter()
        .filter(|f| f.0 == StepStatus::Failed)
        .collect();
    assert_eq!(failed.len(), 2);
    assert!(failed
        .iter()
        .any(|f| f.3.contains("operation not permitted")));
}

#[test]
fn turn_finished_reports_context_from_last_message_and_model_window() {
    let events = parse("edit_and_bash.jsonl");
    let Some(ChatEvent::TurnFinished {
        input_tokens,
        context_window,
        cost_usd,
        ..
    }) = events.last()
    else {
        panic!("last event was {:?}", events.last());
    };
    assert_eq!(*context_window, 1_000_000);
    assert!(*cost_usd > 0.0);
    // Context is the size of the last request, smaller than the turn's summed usage.
    assert!(
        *input_tokens > 0 && *input_tokens < 153_052,
        "{input_tokens}"
    );
}

#[test]
fn two_messages_make_two_turns() {
    let events = parse("two_messages.jsonl");
    let turns = events
        .iter()
        .filter(|e| matches!(e, ChatEvent::TurnFinished { .. }))
        .count();
    assert_eq!(turns, 2);
}

#[test]
fn interrupted_turn_finishes_as_stopped_without_an_error() {
    let mut p = ClaudeStreamParser::new();
    let mut events = Vec::new();
    for line in fixture("interrupted.jsonl").lines() {
        if line.contains("[Request interrupted by user]") {
            p.interrupt_requested();
        }
        events.extend(p.feed(line));
    }
    let first_turn: Vec<_> = events
        .iter()
        .take_while(|e| !matches!(e, ChatEvent::TurnFinished { .. }))
        .collect();
    assert!(!first_turn
        .iter()
        .any(|e| matches!(e, ChatEvent::RuntimeError { .. })));
    let turns: Vec<bool> = events
        .iter()
        .filter_map(|e| match e {
            ChatEvent::TurnFinished { stopped, .. } => Some(*stopped),
            _ => None,
        })
        .collect();
    assert_eq!(turns, vec![true, false]);
}

#[test]
fn error_result_without_interrupt_is_a_runtime_error() {
    let mut p = ClaudeStreamParser::new();
    let out = p.feed(r#"{"type":"result","subtype":"error_during_execution","is_error":true,"usage":{},"modelUsage":{},"total_cost_usd":0,"errors":["boom"]}"#);
    assert!(out
        .iter()
        .any(|e| matches!(e, ChatEvent::RuntimeError { message, .. } if message.contains("boom"))));
}

#[test]
fn hook_and_rate_limit_events_ignored() {
    let mut p = ClaudeStreamParser::new();
    assert!(p
        .feed(r#"{"type":"system","subtype":"hook_started","hook_name":"x"}"#)
        .is_empty());
    assert!(p
        .feed(r#"{"type":"rate_limit_event","rate_limit_info":{}}"#)
        .is_empty());
    assert!(p.feed(r#"{"type":"something_new","x":1}"#).is_empty());
}

#[test]
fn malformed_line_is_skipped() {
    let mut p = ClaudeStreamParser::new();
    assert!(p.feed("{not json").is_empty());
    assert!(p.feed("").is_empty());
}

#[test]
fn huge_output_is_excerpted() {
    let big = "x".repeat(100_000);
    let e = excerpt(&big);
    assert!(e.len() <= 8192 + 8, "{}", e.len());
    assert!(e.contains("\n…\n"));
    assert_eq!(excerpt("short"), "short");
}

#[test]
fn finish_abnormally_fails_running_steps() {
    let mut p = ClaudeStreamParser::new();
    p.feed(r#"{"type":"assistant","message":{"content":[{"type":"tool_use","id":"t1","name":"Bash","input":{"command":"sleep 100"}}]}}"#);
    let out = p.finish_abnormally("claude exited with code 1");
    assert!(matches!(
        &out[0],
        ChatEvent::StepFinished { step_id, status: StepStatus::Failed, .. } if step_id == "t1"
    ));
    assert!(out.iter().any(
        |e| matches!(e, ChatEvent::RuntimeError { message, retryable: true } if message.contains("exited"))
    ));
    // An abnormal end still ends the turn, so the UI stops showing it as running.
    assert!(matches!(
        out.last(),
        Some(ChatEvent::TurnFinished { stopped: false, .. })
    ));
}

#[test]
fn write_is_created_with_added_lines() {
    let mut p = ClaudeStreamParser::new();
    let started = p.feed(r#"{"type":"assistant","message":{"content":[{"type":"tool_use","id":"w1","name":"Write","input":{"file_path":"/a/new.txt","content":"a\nb\nc\n"}}]}}"#);
    assert!(matches!(
        &started[0],
        ChatEvent::StepStarted { kind: StepKind::Created, target, .. } if target == "/a/new.txt"
    ));
    let done = p.feed(r#"{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"w1","content":"ok"}]}}"#);
    assert!(matches!(
        &done[0],
        ChatEvent::StepFinished {
            lines_added: 3,
            lines_removed: 0,
            status: StepStatus::Done,
            ..
        }
    ));
}

#[test]
fn thinking_done_reports_duration_from_the_clock() {
    let mut now = 1_000u64;
    let mut p = ClaudeStreamParser::with_clock(Box::new(move || {
        now += 500;
        now
    }));
    p.feed(r#"{"type":"stream_event","event":{"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}}"#);
    let out = p.feed(r#"{"type":"assistant","message":{"content":[{"type":"thinking","thinking":"hmm"},{"type":"text","text":"hi"}]}}"#);
    assert!(out
        .iter()
        .any(|e| matches!(e, ChatEvent::ThinkingDone { duration_ms: 500, text } if text == "hmm")));
}

#[test]
fn turn_finished_reports_cache_and_request_totals() {
    let events = parse("edit_and_bash.jsonl");
    let Some(ChatEvent::TurnFinished {
        request_input_tokens,
        cache_read_tokens,
        cache_write_tokens,
        ..
    }) = events.last()
    else {
        panic!("last event was {:?}", events.last());
    };
    assert_eq!(*request_input_tokens, 8);
    assert_eq!(*cache_read_tokens, 126_358);
    assert_eq!(*cache_write_tokens, 26_686);
}

#[test]
fn old_turn_finished_without_usage_fields_deserializes() {
    let old = r#"{"type":"turnFinished","inputTokens":5,"outputTokens":1,"contextWindow":10,"costUsd":0.0,"stopped":false}"#;
    let e: ChatEvent = serde_json::from_str(old).unwrap();
    assert!(matches!(
        e,
        ChatEvent::TurnFinished {
            cache_read_tokens: 0,
            request_input_tokens: 0,
            ..
        }
    ));
}

#[test]
fn session_started_keeps_the_slash_commands() {
    let events = parse("simple_read.jsonl");
    let ChatEvent::SessionStarted { slash_commands, .. } = &events[0] else {
        panic!("first event was {:?}", events[0]);
    };
    assert!(!slash_commands.is_empty());
}

#[test]
fn old_session_started_without_slash_commands_deserializes() {
    let old = r#"{"type":"sessionStarted","runtimeSessionId":"s","model":"m","skills":[],"mcpServers":[],"tools":[],"runtimeVersion":"1"}"#;
    let e: ChatEvent = serde_json::from_str(old).unwrap();
    assert!(
        matches!(e, ChatEvent::SessionStarted { ref slash_commands, .. } if slash_commands.is_empty())
    );
}

#[test]
fn a_message_echoed_mid_turn_is_a_steer_and_one_echoed_when_idle_is_not() {
    use tauri_plugin_voltron_chat::events::ChatEvent;
    use tauri_plugin_voltron_chat::runtime::claude::parser::ClaudeStreamParser;
    let replay = |text: &str| {
        format!(
            r#"{{"type":"user","isReplay":true,"parent_tool_use_id":null,"message":{{"role":"user","content":[{{"type":"text","text":"{text}"}}]}}}}"#
        )
    };
    let text =
        r#"{"type":"assistant","message":{"content":[{"type":"text","text":"ALPHA"}],"usage":{}}}"#;
    let result = r#"{"type":"result","subtype":"success","is_error":false,"result":"ALPHA","usage":{},"modelUsage":{},"total_cost_usd":0}"#;
    let mut p = ClaudeStreamParser::new();
    let mut events = vec![];
    for line in [
        replay("first"),
        text.to_string(),
        replay("steer"),
        result.to_string(),
        replay("next"),
        text.to_string(),
        result.to_string(),
    ] {
        events.extend(p.feed(&line));
    }
    let steers = events
        .iter()
        .filter(|e| matches!(e, ChatEvent::MessageSteered))
        .count();
    assert_eq!(steers, 1, "{events:?}");
    let pos = |pred: &dyn Fn(&ChatEvent) -> bool| events.iter().position(pred).unwrap();
    assert!(
        pos(&|e| matches!(e, ChatEvent::MessageSteered))
            < pos(&|e| matches!(e, ChatEvent::TurnFinished { .. }))
    );
}

#[test]
fn compaction_shows_as_a_step() {
    let mut p = ClaudeStreamParser::new();
    let mut events = vec![];
    for line in [
        r#"{"type":"system","subtype":"status","status":"compacting"}"#,
        r#"{"type":"system","subtype":"status","status":null,"compact_result":"success"}"#,
        r#"{"type":"system","subtype":"compact_boundary","compact_metadata":{"trigger":"manual","pre_tokens":40000}}"#,
        r#"{"type":"result","subtype":"success","is_error":false,"result":"","usage":{},"modelUsage":{},"total_cost_usd":0}"#,
    ] {
        events.extend(p.feed(line));
    }
    assert!(
        matches!(&events[0], ChatEvent::StepStarted { kind: StepKind::Tool, target, .. } if target == "Compacting the conversation"),
        "{events:?}"
    );
    assert!(
        matches!(
            &events[1],
            ChatEvent::StepFinished {
                status: StepStatus::Done,
                ..
            }
        ),
        "{events:?}"
    );
    assert!(matches!(
        events.last(),
        Some(ChatEvent::TurnFinished { .. })
    ));
}
