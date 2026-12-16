//! Speaks `codex app-server`'s JSON-RPC and turns its notifications into
//! `ChatEvent`s. Stateful: it tracks the thread, the running turn, queued
//! messages (Codex has no input queue of its own) and token usage.

use crate::events::{Attachment, ChatEvent, McpServer, StepKind, StepStatus};
use crate::runtime::claude::launch::AgentMode;
use crate::runtime::claude::parser::excerpt;
use crate::runtime::codex::launch::{thread_params, turn_params};
use crate::runtime::{AgentDriver, Fed};
use serde_json::{json, Value};
use std::collections::{HashMap, VecDeque};
use std::path::PathBuf;

/// The saved thread is gone. The supervisor clears the session and replaces
/// the process, so sending again starts a new thread.
pub const RESUME_FAILED: &str = "The previous conversation is gone; send again to start a new one.";
/// Leads the message when resuming failed for another reason (Codex's own
/// message follows). The session is kept; sending again resumes it on a new
/// process.
pub const RESUME_ERROR: &str = "Codex couldn't resume this conversation";
/// Leads the message when a new thread couldn't start.
pub const START_ERROR: &str = "Codex couldn't start a conversation";

/// Why a chat's Codex thread couldn't start or resume (see `thread_failure`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ThreadFailure {
    /// The saved thread is gone: clear the session.
    Missing,
    /// Anything else: keep the session, replace the process.
    Other,
}

/// Classifies a `RuntimeError` message the driver emitted for a thread that
/// couldn't start or resume; `None` for any other error.
pub fn thread_failure(message: &str) -> Option<ThreadFailure> {
    if message == RESUME_FAILED {
        Some(ThreadFailure::Missing)
    } else if message.starts_with(RESUME_ERROR) || message.starts_with(START_ERROR) {
        Some(ThreadFailure::Other)
    } else {
        None
    }
}

/// Whether Codex's `thread/resume` error says the thread itself doesn't exist
/// (as opposed to a transport, auth or server failure).
fn thread_missing(error: &Value) -> bool {
    let message = error["message"].as_str().unwrap_or_default().to_lowercase();
    message.contains("no rollout found")
        || (message.contains("not found")
            && ["thread", "conversation", "rollout"]
                .iter()
                .any(|w| message.contains(w)))
}

/// How a chat's Codex thread is started.
#[derive(Debug, Clone)]
pub struct CodexStart {
    pub cwd: PathBuf,
    /// The saved thread to continue, if any.
    pub resume: Option<String>,
    pub model: Option<String>,
    pub mode: AgentMode,
    /// Folders Codex may write in Agent mode (never the read-only ones).
    pub writable_roots: Vec<PathBuf>,
    /// AGENTS.md, the folder list, Plan-mode rules (see `launch::codex_start`).
    pub developer_instructions: Option<String>,
}

/// What a response we're waiting for answers.
#[derive(Debug, Clone, PartialEq)]
enum Pending {
    Initialize,
    Thread,
    Turn,
    /// `turn/steer` for this input; refused, it waits for its own turn.
    Steer(Vec<Value>),
    Other,
}

/// A message waiting for its turn.
#[derive(Debug, Clone, PartialEq)]
enum Queued {
    Input(Vec<Value>),
    /// `/compact`: compact the thread (Codex runs it as a turn).
    Compact,
}

#[derive(Debug, Default, Clone, Copy)]
struct Usage {
    input: u64,
    cached: u64,
    output: u64,
}

fn usage_of(v: &Value) -> Usage {
    Usage {
        input: v["inputTokens"].as_u64().unwrap_or(0),
        cached: v["cachedInputTokens"].as_u64().unwrap_or(0),
        output: v["outputTokens"].as_u64().unwrap_or(0),
    }
}

pub struct CodexDriver {
    start: CodexStart,
    next_id: u64,
    pending: HashMap<u64, Pending>,
    version: String,
    thread_id: Option<String>,
    turn_id: Option<String>,
    running: bool,
    interrupt_requested: bool,
    /// Set when the thread couldn't start or resume: later messages fail fast.
    failed: Option<String>,
    queue: VecDeque<Queued>,
    /// Text streamed so far per agent message (kept if the turn is stopped).
    open_text: HashMap<String, String>,
    thinking: HashMap<String, String>,
    /// Steps started and not yet finished (failed if the process dies).
    open_steps: Vec<String>,
    total_at_turn_start: Usage,
    total: Usage,
    last_context: u64,
    context_window: u64,
}

impl CodexDriver {
    pub fn new(start: CodexStart) -> Self {
        CodexDriver {
            start,
            next_id: 0,
            pending: HashMap::new(),
            version: "codex".into(),
            thread_id: None,
            turn_id: None,
            running: false,
            interrupt_requested: false,
            failed: None,
            queue: VecDeque::new(),
            open_text: HashMap::new(),
            thinking: HashMap::new(),
            open_steps: Vec::new(),
            total_at_turn_start: Usage::default(),
            total: Usage::default(),
            last_context: 0,
            context_window: 0,
        }
    }

    fn request(&mut self, method: &str, params: Value, kind: Pending) -> Value {
        self.next_id += 1;
        self.pending.insert(self.next_id, kind);
        json!({ "jsonrpc": "2.0", "id": self.next_id, "method": method, "params": params })
    }

    fn thread_params(&self) -> Value {
        thread_params(&self.start)
    }

    fn turn_start(&mut self, input: Vec<Value>) -> Value {
        self.running = true;
        self.turn_id = None;
        self.total_at_turn_start = self.total;
        let mut params = turn_params(&self.start);
        params["threadId"] = json!(self.thread_id);
        params["input"] = Value::Array(input);
        self.request("turn/start", params, Pending::Turn)
    }

    /// Starts the next queued message, if the thread is idle.
    fn next_turn(&mut self) -> Vec<Value> {
        if self.running || self.thread_id.is_none() {
            return vec![];
        }
        match self.queue.pop_front() {
            Some(Queued::Input(input)) => vec![self.turn_start(input)],
            Some(Queued::Compact) => {
                self.running = true;
                self.turn_id = None;
                self.total_at_turn_start = self.total;
                let thread = self.thread_id.clone();
                vec![self.request(
                    "thread/compact/start",
                    json!({ "threadId": thread }),
                    Pending::Turn,
                )]
            }
            None => vec![],
        }
    }

    fn turn_finished(&mut self, stopped: bool) -> ChatEvent {
        let t = self.total;
        let s = self.total_at_turn_start;
        let input = t.input.saturating_sub(s.input);
        let cached = t.cached.saturating_sub(s.cached);
        self.total_at_turn_start = t;
        ChatEvent::TurnFinished {
            input_tokens: self.last_context,
            output_tokens: t.output.saturating_sub(s.output),
            context_window: self.context_window,
            cost_usd: 0.0,
            stopped,
            request_input_tokens: input.saturating_sub(cached),
            cache_read_tokens: cached,
            cache_write_tokens: 0,
        }
    }

    /// Ends the running turn: keeps any half-streamed text, then finishes.
    fn end_turn(&mut self, stopped: bool, error: Option<String>) -> Vec<ChatEvent> {
        let mut out: Vec<ChatEvent> = self
            .open_text
            .drain()
            .filter(|(_, t)| !t.is_empty())
            .map(|(_, text)| ChatEvent::TextDone { text })
            .collect();
        if let Some(message) = error {
            out.push(ChatEvent::RuntimeError {
                message,
                retryable: true,
            });
        }
        out.push(self.turn_finished(stopped));
        self.running = false;
        self.turn_id = None;
        self.interrupt_requested = false;
        out
    }

    fn on_response(&mut self, v: &Value) -> Fed {
        let mut fed = Fed::default();
        let Some(kind) = v["id"].as_u64().and_then(|id| self.pending.remove(&id)) else {
            return fed;
        };
        let error = v.get("error").filter(|e| !e.is_null());
        match kind {
            Pending::Initialize => {
                // userAgent is "<our client name>/<codex version> (…)".
                if let Some(version) = v["result"]["userAgent"]
                    .as_str()
                    .and_then(|ua| ua.split_whitespace().next())
                    .and_then(|first| first.split('/').nth(1))
                {
                    self.version = format!("codex {version}");
                }
                fed.replies
                    .push(json!({ "jsonrpc": "2.0", "method": "initialized" }));
                let params = self.thread_params();
                let r = match self.start.resume.clone() {
                    Some(id) => {
                        let mut p = params;
                        p["threadId"] = json!(id);
                        self.request("thread/resume", p, Pending::Thread)
                    }
                    None => self.request("thread/start", params, Pending::Thread),
                };
                fed.replies.push(r);
            }
            Pending::Thread => {
                if let Some(e) = error {
                    let detail = e["message"].as_str().unwrap_or("unknown error");
                    // Only an explicit missing thread forgets the conversation;
                    // any other failure keeps it and shows Codex's reason.
                    let message = match self.start.resume {
                        Some(_) if thread_missing(e) => RESUME_FAILED.to_string(),
                        Some(_) => format!("{RESUME_ERROR}: {detail}"),
                        None => format!("{START_ERROR}: {detail}"),
                    };
                    self.failed = Some(message.clone());
                    fed.events.push(ChatEvent::RuntimeError {
                        // Sending again resumes (or starts) on a new process.
                        retryable: true,
                        message,
                    });
                    // Every waiting message's turn ends, so the chat isn't stuck.
                    for _ in self.queue.drain(..).collect::<Vec<_>>() {
                        fed.events.push(self.turn_finished(false));
                    }
                    return fed;
                }
                let r = &v["result"];
                let id = r["thread"]["id"].as_str().unwrap_or_default().to_string();
                self.thread_id = Some(id.clone());
                fed.events.push(ChatEvent::SessionStarted {
                    runtime_session_id: id,
                    model: r["model"].as_str().unwrap_or_default().to_string(),
                    skills: vec![],
                    mcp_servers: Vec::<McpServer>::new(),
                    tools: vec![],
                    runtime_version: self.version.clone(),
                    slash_commands: vec![],
                });
                fed.replies.extend(self.next_turn());
            }
            Pending::Turn => {
                if let Some(e) = error {
                    let message = e["message"]
                        .as_str()
                        .unwrap_or("Codex refused the message")
                        .to_string();
                    fed.events.extend(self.end_turn(false, Some(message)));
                    fed.replies.extend(self.next_turn());
                }
            }
            Pending::Steer(input) => {
                if error.is_some() {
                    // Not steerable (or the turn just ended): its own turn.
                    self.queue.push_back(Queued::Input(input));
                    fed.replies.extend(self.next_turn());
                } else {
                    fed.events.push(ChatEvent::MessageSteered);
                }
            }
            Pending::Other => {}
        }
        fed
    }

    /// Answers a request Codex sent us. Forge runs Codex without approvals,
    /// so anything that asks is declined; unknown requests get an error.
    fn on_server_request(&mut self, v: &Value) -> Fed {
        let id = v["id"].clone();
        let method = v["method"].as_str().unwrap_or("");
        let result = if method.ends_with("requestApproval")
            || method == "applyPatchApproval"
            || method == "execCommandApproval"
        {
            Some(json!({ "decision": "decline" }))
        } else if method == "item/tool/requestUserInput" {
            Some(json!({ "answers": {} }))
        } else if method == "mcpServer/elicitation/request" {
            Some(json!({ "action": "cancel" }))
        } else {
            None
        };
        let reply = match result {
            Some(result) => json!({ "jsonrpc": "2.0", "id": id, "result": result }),
            None => json!({ "jsonrpc": "2.0", "id": id,
                "error": { "code": -32601, "message": format!("Forge doesn't support {method}") } }),
        };
        Fed {
            events: vec![],
            replies: vec![reply],
        }
    }

    fn on_notification(&mut self, method: &str, p: &Value) -> Fed {
        let mut fed = Fed::default();
        match method {
            "turn/started" => {
                self.turn_id = p["turn"]["id"].as_str().map(String::from);
                if self.interrupt_requested {
                    fed.replies.extend(self.interrupt().replies);
                }
            }
            "item/agentMessage/delta" => {
                let delta = p["delta"].as_str().unwrap_or_default();
                let id = p["itemId"].as_str().unwrap_or_default().to_string();
                self.open_text.entry(id).or_default().push_str(delta);
                fed.events.push(ChatEvent::TextDelta { text: delta.into() });
            }
            "item/reasoning/summaryTextDelta" | "item/reasoning/textDelta" => {
                let delta = p["delta"].as_str().unwrap_or_default();
                let id = p["itemId"].as_str().unwrap_or_default().to_string();
                self.thinking.entry(id).or_default().push_str(delta);
                fed.events
                    .push(ChatEvent::ThinkingDelta { text: delta.into() });
            }
            "item/started" => {
                let events = self.item_started(&p["item"]);
                for e in &events {
                    if let ChatEvent::StepStarted { step_id, .. } = e {
                        self.open_steps.push(step_id.clone());
                    }
                }
                fed.events.extend(events);
            }
            "item/completed" => {
                let events = self.item_completed(&p["item"]);
                for e in &events {
                    if let ChatEvent::StepFinished { step_id, .. } = e {
                        self.open_steps.retain(|s| s != step_id);
                    }
                }
                fed.events.extend(events);
            }
            "thread/tokenUsage/updated" => {
                let u = &p["tokenUsage"];
                self.total = usage_of(&u["total"]);
                self.last_context = u["last"]["inputTokens"].as_u64().unwrap_or(0);
                if let Some(w) = u["modelContextWindow"].as_u64() {
                    self.context_window = w;
                }
            }
            "turn/completed" => {
                let turn = &p["turn"];
                let status = turn["status"].as_str().unwrap_or("completed");
                let error = (status == "failed").then(|| {
                    turn["error"]["message"]
                        .as_str()
                        .unwrap_or("The OpenAI turn failed.")
                        .to_string()
                });
                fed.events
                    .extend(self.end_turn(status == "interrupted", error));
                fed.replies.extend(self.next_turn());
            }
            "error" => {
                if !p["willRetry"].as_bool().unwrap_or(false) {
                    if let Some(message) = p["error"]["message"].as_str() {
                        fed.events.push(ChatEvent::RuntimeError {
                            message: message.into(),
                            retryable: true,
                        });
                    }
                }
            }
            _ => {}
        }
        fed
    }

    fn item_started(&mut self, item: &Value) -> Vec<ChatEvent> {
        let id = item["id"].as_str().unwrap_or_default();
        match item["type"].as_str().unwrap_or("") {
            "commandExecution" => vec![ChatEvent::StepStarted {
                step_id: id.into(),
                kind: StepKind::Terminal,
                target: shell_command(item["command"].as_str().unwrap_or_default()),
                tool_name: "Bash".into(),
            }],
            "fileChange" => changes(item)
                .iter()
                .enumerate()
                .map(|(i, c)| ChatEvent::StepStarted {
                    step_id: format!("{id}:{i}"),
                    kind: if c["kind"]["type"] == "add" {
                        StepKind::Created
                    } else {
                        StepKind::Edited
                    },
                    target: c["path"].as_str().unwrap_or_default().into(),
                    tool_name: "Edit".into(),
                })
                .collect(),
            "mcpToolCall" => vec![ChatEvent::StepStarted {
                step_id: id.into(),
                kind: StepKind::Tool,
                target: format!(
                    "{}.{}",
                    item["server"].as_str().unwrap_or_default(),
                    item["tool"].as_str().unwrap_or_default()
                ),
                tool_name: item["tool"].as_str().unwrap_or("mcp").into(),
            }],
            "contextCompaction" => vec![ChatEvent::StepStarted {
                step_id: id.into(),
                kind: StepKind::Tool,
                target: crate::runtime::claude::parser::COMPACT_TARGET.into(),
                tool_name: "compact".into(),
            }],
            "webSearch" => vec![ChatEvent::StepStarted {
                step_id: id.into(),
                kind: StepKind::Browser,
                target: item["query"].as_str().unwrap_or_default().into(),
                tool_name: "WebSearch".into(),
            }],
            _ => vec![],
        }
    }

    fn item_completed(&mut self, item: &Value) -> Vec<ChatEvent> {
        let id = item["id"].as_str().unwrap_or_default();
        let status = item["status"].as_str().unwrap_or("completed");
        match item["type"].as_str().unwrap_or("") {
            "agentMessage" => {
                self.open_text.remove(id);
                let text = item["text"].as_str().unwrap_or_default();
                if text.is_empty() {
                    vec![]
                } else {
                    vec![ChatEvent::TextDone { text: text.into() }]
                }
            }
            "reasoning" => {
                let streamed = self.thinking.remove(id).unwrap_or_default();
                let summary = strings(&item["summary"]).join("\n");
                let text = if summary.is_empty() {
                    streamed
                } else {
                    summary
                };
                if text.is_empty() {
                    return vec![];
                }
                let ms = |k: &str| item[k].as_u64().unwrap_or(0);
                vec![ChatEvent::ThinkingDone {
                    text,
                    duration_ms: ms("completedAtMs").saturating_sub(ms("startedAtMs")),
                }]
            }
            "commandExecution" => {
                let (st, out) = if status == "declined" {
                    (StepStatus::Failed, "Declined".to_string())
                } else {
                    let ok = status == "completed" && item["exitCode"].as_i64().unwrap_or(0) == 0;
                    (
                        if ok {
                            StepStatus::Done
                        } else {
                            StepStatus::Failed
                        },
                        excerpt(item["aggregatedOutput"].as_str().unwrap_or_default()),
                    )
                };
                vec![ChatEvent::StepFinished {
                    step_id: id.into(),
                    status: st,
                    lines_added: 0,
                    lines_removed: 0,
                    output_excerpt: out,
                }]
            }
            "fileChange" => changes(item)
                .iter()
                .enumerate()
                .map(|(i, c)| {
                    let (added, removed) = count_diff(c["diff"].as_str().unwrap_or_default());
                    ChatEvent::StepFinished {
                        step_id: format!("{id}:{i}"),
                        status: step_status(status),
                        lines_added: added,
                        lines_removed: removed,
                        output_excerpt: if status == "declined" {
                            "Declined".into()
                        } else {
                            String::new()
                        },
                    }
                })
                .collect(),
            "mcpToolCall" | "webSearch" | "contextCompaction" => vec![ChatEvent::StepFinished {
                step_id: id.into(),
                status: if item["error"].is_null() {
                    step_status(status)
                } else {
                    StepStatus::Failed
                },
                lines_added: 0,
                lines_removed: 0,
                output_excerpt: String::new(),
            }],
            _ => vec![],
        }
    }
}

impl AgentDriver for CodexDriver {
    fn start(&mut self) -> Vec<Value> {
        let init = self.request(
            "initialize",
            json!({ "clientInfo": { "name": "forge", "version": env!("CARGO_PKG_VERSION") } }),
            Pending::Initialize,
        );
        vec![init]
    }

    fn user_message(
        &mut self,
        text: &str,
        attachments: &[Attachment],
    ) -> Result<Vec<Value>, String> {
        if let Some(message) = &self.failed {
            return Err(message.clone());
        }
        if text.trim() == "/compact" && attachments.is_empty() {
            self.queue.push_back(Queued::Compact);
            return Ok(self.next_turn());
        }
        let mut input = Vec::new();
        if !text.trim().is_empty() || attachments.is_empty() {
            input.push(json!({ "type": "text", "text": text }));
        }
        for a in attachments {
            input.push(json!({ "type": "localImage", "path": a.path }));
        }
        // A running turn takes the message now (steering), unless others
        // are already waiting, which keeps the order.
        if self.running && self.queue.is_empty() {
            if let (Some(thread), Some(turn)) = (self.thread_id.clone(), self.turn_id.clone()) {
                return Ok(vec![self.request(
                    "turn/steer",
                    json!({ "threadId": thread, "expectedTurnId": turn, "input": input }),
                    Pending::Steer(input),
                )]);
            }
        }
        self.queue.push_back(Queued::Input(input));
        Ok(self.next_turn())
    }

    fn interrupt(&mut self) -> Fed {
        let mut fed = Fed::default();
        if !self.running {
            // Messages waiting for the thread to start: cancel them.
            for _ in self.queue.drain(..).collect::<Vec<_>>() {
                fed.events.push(self.turn_finished(true));
            }
            return fed;
        }
        match (self.thread_id.clone(), self.turn_id.clone()) {
            (Some(thread), Some(turn)) => {
                self.interrupt_requested = false;
                fed.replies.push(self.request(
                    "turn/interrupt",
                    json!({ "threadId": thread, "turnId": turn }),
                    Pending::Other,
                ));
            }
            // The turn hasn't reported its id yet: interrupt once it does.
            _ => self.interrupt_requested = true,
        }
        fed
    }

    fn finish_abnormally(&mut self, reason: &str) -> Vec<ChatEvent> {
        let mut out: Vec<ChatEvent> = self
            .open_steps
            .drain(..)
            .map(|step_id| ChatEvent::StepFinished {
                step_id,
                status: StepStatus::Failed,
                lines_added: 0,
                lines_removed: 0,
                output_excerpt: String::new(),
            })
            .collect();
        out.extend(self.end_turn(false, Some(reason.to_string())));
        self.queue.clear();
        out
    }

    fn feed(&mut self, line: &str) -> Fed {
        let Ok(v) = serde_json::from_str::<Value>(line) else {
            return Fed::default();
        };
        match (v.get("method").and_then(Value::as_str), v.get("id")) {
            (Some(_), Some(_)) => self.on_server_request(&v),
            (Some(method), None) => {
                let method = method.to_string();
                self.on_notification(&method, &v["params"])
            }
            (None, Some(_)) => self.on_response(&v),
            _ => Fed::default(),
        }
    }
}

fn changes(item: &Value) -> Vec<Value> {
    item["changes"].as_array().cloned().unwrap_or_default()
}

fn strings(v: &Value) -> Vec<String> {
    v.as_array()
        .map(|a| {
            a.iter()
                .filter_map(|x| x.as_str().or_else(|| x["text"].as_str()).map(String::from))
                .collect()
        })
        .unwrap_or_default()
}

fn step_status(status: &str) -> StepStatus {
    match status {
        "completed" => StepStatus::Done,
        _ => StepStatus::Failed,
    }
}

/// `/bin/zsh -lc 'cat a.txt'` → `cat a.txt`.
pub fn shell_command(command: &str) -> String {
    for prefix in [
        "/bin/zsh -lc ",
        "/bin/bash -lc ",
        "bash -lc ",
        "zsh -lc ",
        "/bin/sh -c ",
    ] {
        if let Some(rest) = command.strip_prefix(prefix) {
            let rest = rest.trim();
            for q in ['\'', '"'] {
                if rest.len() >= 2 && rest.starts_with(q) && rest.ends_with(q) {
                    return rest[1..rest.len() - 1].to_string();
                }
            }
            return rest.to_string();
        }
    }
    command.to_string()
}

/// Lines added/removed in a unified diff (an `add` change is all `+` lines).
fn count_diff(diff: &str) -> (u32, u32) {
    let mut added = 0;
    let mut removed = 0;
    for l in diff.lines() {
        if l.starts_with("+++") || l.starts_with("---") {
            continue;
        }
        if l.starts_with('+') {
            added += 1;
        } else if l.starts_with('-') {
            removed += 1;
        }
    }
    (added, removed)
}
