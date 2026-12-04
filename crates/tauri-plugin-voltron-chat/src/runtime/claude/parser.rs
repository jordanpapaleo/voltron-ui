//! Turns Claude Code's `--output-format stream-json` lines into `ChatEvent`s.
//!
//! Stateful: pairs `tool_use` with its `tool_result`, times thinking, and
//! remembers the last request's context size for the turn summary. Unknown or
//! malformed lines are ignored, never fatal.

use std::collections::HashMap;

use serde_json::Value;

use crate::events::{ChatEvent, McpServer, StepKind, StepStatus};

const EXCERPT_HALF: usize = 4096;
const TARGET_MAX: usize = 120;
const DEFAULT_CONTEXT_WINDOW: u64 = 200_000;

type Clock = Box<dyn FnMut() -> u64 + Send>;

struct RunningStep {
    kind: StepKind,
    input: Value,
}

const COMPACT_STEP: &str = "compact";
/// The step shown while an agent compacts the conversation.
pub const COMPACT_TARGET: &str = "Compacting the conversation";

pub struct ClaudeStreamParser {
    clock: Clock,
    thinking_started_at: Option<u64>,
    running: HashMap<String, RunningStep>,
    /// Insertion order of running steps, so failures are reported in order.
    order: Vec<String>,
    last_context_tokens: u64,
    interrupted: bool,
    /// A turn is under way (its first message was echoed, or output began).
    in_turn: bool,
}

impl Default for ClaudeStreamParser {
    fn default() -> Self {
        Self::new()
    }
}

impl ClaudeStreamParser {
    pub fn new() -> Self {
        Self::with_clock(Box::new(|| {
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis() as u64)
                .unwrap_or(0)
        }))
    }

    pub fn with_clock(clock: Clock) -> Self {
        ClaudeStreamParser {
            clock,
            thinking_started_at: None,
            running: HashMap::new(),
            order: Vec::new(),
            last_context_tokens: 0,
            interrupted: false,
            in_turn: false,
        }
    }

    /// Call when Forge sends an interrupt, so the error result that follows
    /// is reported as a stopped turn rather than a failure.
    pub fn interrupt_requested(&mut self) {
        self.interrupted = true;
    }

    pub fn feed(&mut self, line: &str) -> Vec<ChatEvent> {
        let Ok(v) = serde_json::from_str::<Value>(line) else {
            return Vec::new();
        };
        match v["type"].as_str() {
            Some("system") if v["subtype"] == "init" => vec![session_started(&v)],
            // `/compact`: shown as a step while Claude Code summarizes.
            Some("system") if v["subtype"] == "status" && v["status"] == "compacting" => {
                vec![ChatEvent::StepStarted {
                    step_id: COMPACT_STEP.into(),
                    kind: StepKind::Tool,
                    target: COMPACT_TARGET.into(),
                    tool_name: "compact".into(),
                }]
            }
            Some("system") if v["subtype"] == "status" && !v["compact_result"].is_null() => {
                vec![ChatEvent::StepFinished {
                    step_id: COMPACT_STEP.into(),
                    status: if v["compact_result"] == "success" {
                        StepStatus::Done
                    } else {
                        StepStatus::Failed
                    },
                    lines_added: 0,
                    lines_removed: 0,
                    output_excerpt: String::new(),
                }]
            }
            Some("stream_event") => {
                self.in_turn = true;
                self.stream_event(&v["event"])
            }
            Some("assistant") => {
                self.in_turn = true;
                self.assistant(&v)
            }
            // `--replay-user-messages`: Claude Code echoes each message when it
            // takes it. One taken while a turn runs was steered into it.
            Some("user") if v["isReplay"] == true && v["parent_tool_use_id"].is_null() => {
                if std::mem::replace(&mut self.in_turn, true) {
                    vec![ChatEvent::MessageSteered]
                } else {
                    Vec::new()
                }
            }
            Some("user") => self.user(&v),
            Some("result") => {
                self.in_turn = false;
                self.result(&v)
            }
            _ => Vec::new(),
        }
    }

    /// The process ended without finishing the turn: fail running steps.
    pub fn finish_abnormally(&mut self, reason: &str) -> Vec<ChatEvent> {
        let mut out = self.close_running(StepStatus::Failed);
        out.push(ChatEvent::RuntimeError {
            message: reason.to_string(),
            retryable: true,
        });
        out.push(ChatEvent::TurnFinished {
            input_tokens: self.last_context_tokens,
            output_tokens: 0,
            context_window: DEFAULT_CONTEXT_WINDOW,
            cost_usd: 0.0,
            stopped: false,
            request_input_tokens: 0,
            cache_read_tokens: 0,
            cache_write_tokens: 0,
        });
        self.interrupted = false;
        self.thinking_started_at = None;
        out
    }

    fn stream_event(&mut self, e: &Value) -> Vec<ChatEvent> {
        match e["type"].as_str() {
            Some("content_block_start") if e["content_block"]["type"] == "thinking" => {
                if self.thinking_started_at.is_none() {
                    self.thinking_started_at = Some((self.clock)());
                }
                Vec::new()
            }
            Some("content_block_delta") => {
                let d = &e["delta"];
                match d["type"].as_str() {
                    Some("text_delta") => non_empty(d["text"].as_str())
                        .map(|t| vec![ChatEvent::TextDelta { text: t.into() }])
                        .unwrap_or_default(),
                    Some("thinking_delta") => non_empty(d["thinking"].as_str())
                        .map(|t| vec![ChatEvent::ThinkingDelta { text: t.into() }])
                        .unwrap_or_default(),
                    _ => Vec::new(),
                }
            }
            _ => Vec::new(),
        }
    }

    fn assistant(&mut self, v: &Value) -> Vec<ChatEvent> {
        let msg = &v["message"];
        let usage = &msg["usage"];
        let context = [
            "input_tokens",
            "cache_read_input_tokens",
            "cache_creation_input_tokens",
        ]
        .iter()
        .map(|k| usage[*k].as_u64().unwrap_or(0))
        .sum::<u64>();
        if context > 0 {
            self.last_context_tokens = context;
        }
        let mut out = Vec::new();
        for block in msg["content"].as_array().into_iter().flatten() {
            match block["type"].as_str() {
                Some("thinking") => {
                    let now = (self.clock)();
                    let started = self.thinking_started_at.take().unwrap_or(now);
                    out.push(ChatEvent::ThinkingDone {
                        text: block["thinking"].as_str().unwrap_or("").to_string(),
                        duration_ms: now.saturating_sub(started),
                    });
                }
                Some("text") => {
                    if let Some(text) = non_empty(block["text"].as_str()) {
                        out.push(ChatEvent::TextDone { text: text.into() });
                    }
                }
                Some("tool_use") => {
                    let id = block["id"].as_str().unwrap_or("").to_string();
                    let name = block["name"].as_str().unwrap_or("tool").to_string();
                    let input = block["input"].clone();
                    let kind = step_kind(&name);
                    out.push(ChatEvent::StepStarted {
                        step_id: id.clone(),
                        kind,
                        target: step_target(&name, &input),
                        tool_name: name,
                    });
                    self.order.push(id.clone());
                    self.running.insert(id, RunningStep { kind, input });
                }
                _ => {}
            }
        }
        out
    }

    fn user(&mut self, v: &Value) -> Vec<ChatEvent> {
        let mut out = Vec::new();
        for block in v["message"]["content"].as_array().into_iter().flatten() {
            if block["type"] != "tool_result" {
                continue;
            }
            let id = block["tool_use_id"].as_str().unwrap_or("");
            let Some(step) = self.running.remove(id) else {
                continue;
            };
            self.order.retain(|x| x != id);
            let failed = block["is_error"].as_bool().unwrap_or(false);
            let (added, removed) = if failed {
                (0, 0)
            } else {
                line_counts(step.kind, &step.input, &v["tool_use_result"])
            };
            out.push(ChatEvent::StepFinished {
                step_id: id.to_string(),
                status: if failed {
                    StepStatus::Failed
                } else {
                    StepStatus::Done
                },
                lines_added: added,
                lines_removed: removed,
                output_excerpt: excerpt(&result_text(&block["content"])),
            });
        }
        out
    }

    fn result(&mut self, v: &Value) -> Vec<ChatEvent> {
        let is_error = v["is_error"].as_bool().unwrap_or(false);
        let stopped = is_error && std::mem::take(&mut self.interrupted);
        let mut out = self.close_running(if stopped {
            StepStatus::Stopped
        } else {
            StepStatus::Failed
        });
        if is_error && !stopped {
            let detail = v["errors"]
                .as_array()
                .map(|a| {
                    a.iter()
                        .filter_map(|x| x.as_str())
                        .collect::<Vec<_>>()
                        .join("; ")
                })
                .filter(|s| !s.is_empty())
                .or_else(|| v["result"].as_str().map(str::to_string))
                .unwrap_or_else(|| "The agent stopped with an error.".into());
            out.push(ChatEvent::RuntimeError {
                message: detail,
                retryable: true,
            });
        }
        let model_usage = v["modelUsage"].as_object();
        let context_window = model_usage
            .and_then(|m| m.values().find_map(|u| u["contextWindow"].as_u64()))
            .unwrap_or(DEFAULT_CONTEXT_WINDOW);
        out.push(ChatEvent::TurnFinished {
            input_tokens: self.last_context_tokens,
            output_tokens: v["usage"]["output_tokens"].as_u64().unwrap_or(0),
            context_window,
            cost_usd: v["total_cost_usd"].as_f64().unwrap_or(0.0),
            stopped,
            request_input_tokens: v["usage"]["input_tokens"].as_u64().unwrap_or(0),
            cache_read_tokens: v["usage"]["cache_read_input_tokens"].as_u64().unwrap_or(0),
            cache_write_tokens: v["usage"]["cache_creation_input_tokens"]
                .as_u64()
                .unwrap_or(0),
        });
        self.thinking_started_at = None;
        out
    }

    fn close_running(&mut self, status: StepStatus) -> Vec<ChatEvent> {
        let ids = std::mem::take(&mut self.order);
        self.running.clear();
        ids.into_iter()
            .map(|step_id| ChatEvent::StepFinished {
                step_id,
                status,
                lines_added: 0,
                lines_removed: 0,
                output_excerpt: String::new(),
            })
            .collect()
    }
}

fn non_empty(s: Option<&str>) -> Option<&str> {
    s.filter(|t| !t.trim().is_empty())
}

fn session_started(v: &Value) -> ChatEvent {
    let strings = |key: &str| -> Vec<String> {
        v[key]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|x| {
                x.as_str()
                    .or_else(|| x["name"].as_str())
                    .map(str::to_string)
            })
            .collect()
    };
    ChatEvent::SessionStarted {
        runtime_session_id: v["session_id"].as_str().unwrap_or("").to_string(),
        model: v["model"].as_str().unwrap_or("").to_string(),
        skills: strings("skills"),
        mcp_servers: v["mcp_servers"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|m| McpServer {
                name: m["name"].as_str().unwrap_or("").to_string(),
                status: m["status"].as_str().unwrap_or("").to_string(),
            })
            .collect(),
        tools: strings("tools"),
        runtime_version: v["claude_code_version"].as_str().unwrap_or("").to_string(),
        slash_commands: strings("slash_commands"),
    }
}

fn step_kind(tool: &str) -> StepKind {
    let lower = tool.to_ascii_lowercase();
    match tool {
        "Read" | "Grep" | "Glob" => StepKind::Read,
        "Write" => StepKind::Created,
        "Edit" | "MultiEdit" | "NotebookEdit" => StepKind::Edited,
        "Bash" => StepKind::Terminal,
        _ if lower.contains("playwright") || lower.contains("browser") => StepKind::Browser,
        _ => StepKind::Tool,
    }
}

fn step_target(tool: &str, input: &Value) -> String {
    let pick = |k: &str| input[k].as_str().map(str::to_string);
    let raw = match tool {
        "Bash" => pick("command").map(|c| c.lines().next().unwrap_or("").to_string()),
        "Grep" | "Glob" => pick("pattern"),
        _ => pick("file_path")
            .or_else(|| pick("notebook_path"))
            .or_else(|| pick("url")),
    }
    .unwrap_or_else(|| tool.to_string());
    truncate_chars(&raw, TARGET_MAX)
}

fn truncate_chars(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        s.to_string()
    } else {
        format!("{}…", s.chars().take(max).collect::<String>())
    }
}

fn count_lines(s: &str) -> u32 {
    s.lines().count() as u32
}

/// `+/−` for file-changing steps: from Claude Code's structured patch when
/// present, otherwise from the tool input.
fn line_counts(kind: StepKind, input: &Value, tool_result: &Value) -> (u32, u32) {
    if let Some(hunks) = tool_result["structuredPatch"].as_array() {
        let lines = hunks
            .iter()
            .flat_map(|h| h["lines"].as_array().into_iter().flatten())
            .filter_map(|l| l.as_str());
        let (mut added, mut removed) = (0, 0);
        for l in lines {
            if l.starts_with('+') {
                added += 1;
            } else if l.starts_with('-') {
                removed += 1;
            }
        }
        return (added, removed);
    }
    match kind {
        StepKind::Created => (count_lines(input["content"].as_str().unwrap_or("")), 0),
        StepKind::Edited => (
            count_lines(input["new_string"].as_str().unwrap_or("")),
            count_lines(input["old_string"].as_str().unwrap_or("")),
        ),
        _ => (0, 0),
    }
}

fn result_text(content: &Value) -> String {
    match content {
        Value::String(s) => s.clone(),
        Value::Array(parts) => parts
            .iter()
            .filter_map(|p| p["text"].as_str())
            .collect::<Vec<_>>()
            .join("\n"),
        _ => String::new(),
    }
}

/// First and last 4 KB of long tool output, so stored events stay small.
pub fn excerpt(s: &str) -> String {
    if s.len() <= EXCERPT_HALF * 2 {
        return s.to_string();
    }
    let mut head = EXCERPT_HALF;
    while !s.is_char_boundary(head) {
        head -= 1;
    }
    let mut tail = s.len() - EXCERPT_HALF;
    while !s.is_char_boundary(tail) {
        tail += 1;
    }
    format!("{}\n…\n{}", &s[..head], &s[tail..])
}
