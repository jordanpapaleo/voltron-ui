//! What an app adds to its chats. The plugin runs every chat the same way;
//! an app's `ChatHooks` supplies the folders, standing instructions, tool
//! servers and environment for each launch (Forge: its workspace folders,
//! project notes and To do server), and hears when a chat is deleted.

use std::path::PathBuf;

use crate::connections::Connection;
use crate::store::Chat;

/// A tool server (MCP over stdio): `(name, argv, env)`, `argv[0]` the command.
pub type McpServerSpec = (String, Vec<String>, Vec<(String, String)>);

/// Everything one launch of a chat's agent gets from the app.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct ChatContext {
    /// The working folder (cwd). Must exist.
    pub primary: PathBuf,
    /// Every other folder the agent may use. The chat's own added folders
    /// (`Chat::folders`) are always added to these by the supervisor.
    pub folders: Vec<PathBuf>,
    /// Which of `primary` and `folders` the agent must not change (Forge's
    /// read-only workspace folders).
    pub read_only: Vec<PathBuf>,
    /// Instructions for every turn beyond AGENTS.md, in order.
    pub standing_instructions: Vec<String>,
    /// Tool servers (MCP over stdio) as `(name, argv, env)`: `argv[0]` is the
    /// command. Each is pre-approved; its tools are `mcp__<name>__<tool>`.
    pub mcp_servers: Vec<McpServerSpec>,
    /// Variables for the agent's process (a connection's still win).
    pub env: Vec<(String, String)>,
}

impl ChatContext {
    /// A chat's own folders: its primary folder and the folders added to it.
    pub fn of_chat(chat: &Chat) -> Result<ChatContext, String> {
        let primary = chat
            .primary_folder
            .clone()
            .ok_or("This chat has no folder. Choose one for it.")?;
        Ok(ChatContext {
            primary,
            folders: chat.folders.clone(),
            ..ChatContext::default()
        })
    }
}

/// An app's hooks, registered once with the plugin.
pub trait ChatHooks: Send + Sync {
    /// What the chat's next launch gets. `Err` is shown in the chat.
    fn context(&self, chat: &Chat) -> Result<ChatContext, String> {
        ChatContext::of_chat(chat)
    }

    /// The chat was deleted (its process is already closed).
    fn chat_deleted(&self, _chat: &Chat) {}

    /// Connections the app itself provides (Compass: its local gateway).
    /// They are listed before the user's in Settings › Models and the model
    /// pickers, can't be edited or removed, and exist only in this app.
    /// Asked for on every list and launch, so keep it cheap.
    fn builtin_connections(&self) -> Vec<Connection> {
        Vec::new()
    }

    /// The chat store couldn't save one of the chat's events (the disk is
    /// full, the database is locked): it was shown live but won't be in the
    /// chat's history. Logs to stderr unless the app reports it its own way.
    fn history_not_saved(&self, chat_id: &str, error: &str) {
        eprintln!("voltron-chat: couldn't save an event of chat {chat_id}: {error}");
    }
}

/// No extras: each chat runs in its own folders.
pub struct DefaultHooks;

impl ChatHooks for DefaultHooks {}
