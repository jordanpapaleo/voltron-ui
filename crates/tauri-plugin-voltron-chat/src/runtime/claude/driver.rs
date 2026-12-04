//! Claude Code's side of the `AgentDriver` interface: stream-json user lines
//! in, `ClaudeStreamParser` out, interrupts as control requests.

use base64::Engine;
use serde_json::{json, Value};

use crate::events::{Attachment, ChatEvent};
use crate::runtime::claude::parser::ClaudeStreamParser;
use crate::runtime::{AgentDriver, Fed};

#[derive(Default)]
pub struct ClaudeDriver {
    parser: ClaudeStreamParser,
}

impl ClaudeDriver {
    pub fn new() -> Self {
        Self::default()
    }
}

impl AgentDriver for ClaudeDriver {
    fn start(&mut self) -> Vec<Value> {
        Vec::new()
    }

    fn user_message(
        &mut self,
        text: &str,
        attachments: &[Attachment],
    ) -> Result<Vec<Value>, String> {
        Ok(vec![user_line(text, attachments)?])
    }

    fn interrupt(&mut self) -> Fed {
        self.parser.interrupt_requested();
        Fed {
            events: Vec::new(),
            replies: vec![json!({
                "type": "control_request",
                "request_id": uuid::Uuid::new_v4().to_string(),
                "request": { "subtype": "interrupt" },
            })],
        }
    }

    fn feed(&mut self, line: &str) -> Fed {
        Fed {
            events: self.parser.feed(line),
            replies: Vec::new(),
        }
    }

    fn finish_abnormally(&mut self, reason: &str) -> Vec<ChatEvent> {
        self.parser.finish_abnormally(reason)
    }
}

/// A stream-json user message: text plus base64 image blocks.
fn user_line(text: &str, attachments: &[Attachment]) -> Result<Value, String> {
    let mut content = Vec::new();
    if !text.trim().is_empty() || attachments.is_empty() {
        content.push(json!({ "type": "text", "text": text }));
    }
    for a in attachments {
        let bytes = std::fs::read(&a.path).map_err(|e| format!("Couldn't read {}: {e}", a.path))?;
        content.push(json!({
            "type": "image",
            "source": {
                "type": "base64",
                "media_type": a.media_type,
                "data": base64::engine::general_purpose::STANDARD.encode(bytes),
            },
        }));
    }
    Ok(json!({ "type": "user", "message": { "role": "user", "content": content } }))
}
