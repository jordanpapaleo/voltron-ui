//! Agent runtimes. Each turns its native output into `ChatEvent`s.

use crate::events::{Attachment, ChatEvent};
use serde_json::Value;

pub mod claude;
pub mod codex;

/// What one line of runtime output produced: events to record, and lines to
/// write back to the runtime (replies to its requests, queued turns).
#[derive(Debug, Default)]
pub struct Fed {
    pub events: Vec<ChatEvent>,
    pub replies: Vec<Value>,
}

/// The protocol side of a runtime: what to write, and how to read what it
/// writes. The supervisor owns the process; the driver owns the conversation.
pub trait AgentDriver: Send {
    /// Lines to write as soon as the process starts (handshake).
    fn start(&mut self) -> Vec<Value>;
    /// Lines for a user message; empty when it has to wait (queued).
    fn user_message(
        &mut self,
        text: &str,
        attachments: &[Attachment],
    ) -> Result<Vec<Value>, String>;
    /// Stops the running turn: lines to write, plus events for turns that
    /// end right away (messages still waiting to start are cancelled).
    fn interrupt(&mut self) -> Fed;
    /// One line of output → events to record and lines to write back.
    fn feed(&mut self, line: &str) -> Fed;
    /// The process ended mid-turn: fail running steps and end the turn.
    fn finish_abnormally(&mut self, reason: &str) -> Vec<ChatEvent>;
}
