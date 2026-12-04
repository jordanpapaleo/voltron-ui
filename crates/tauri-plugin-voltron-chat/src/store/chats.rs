use std::path::{Path, PathBuf};

use rusqlite::{params, Row};
use serde::{Deserialize, Serialize};

use super::{found, new_id, now, ChatStore, Result, StoreError};

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ChatStatus {
    Idle,
    Running,
    NeedsInput,
    Error,
}

impl ChatStatus {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            ChatStatus::Idle => "idle",
            ChatStatus::Running => "running",
            ChatStatus::NeedsInput => "needsInput",
            ChatStatus::Error => "error",
        }
    }

    pub(crate) fn parse(s: &str) -> ChatStatus {
        match s {
            "running" => ChatStatus::Running,
            "needsInput" => ChatStatus::NeedsInput,
            "error" => ChatStatus::Error,
            _ => ChatStatus::Idle,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Chat {
    pub id: String,
    /// Which app-owned grouping the chat belongs to (Forge: a workspace id).
    pub scope: String,
    pub title: String,
    pub runtime: String,
    pub runtime_session_id: Option<String>,
    pub model: Option<String>,
    /// The model connection the chat last ran on; `None` = the agent's own login.
    pub connection: Option<String>,
    pub status: ChatStatus,
    pub primary_folder: Option<PathBuf>,
    pub folders: Vec<PathBuf>,
    pub updated_at: String,
    /// App-specific data (Forge: `prNumber`, `prUrl`, `prState`).
    pub extra: serde_json::Value,
}

/// Chat runtimes: Claude Code, or Codex (OpenAI models).
pub const RUNTIMES: [&str; 2] = ["claude-code", "codex"];

const COLUMNS: &str = "id, scope, title, runtime, runtime_session_id, model, connection, status, primary_folder, folders, extra, updated_at";

fn row_to_chat(r: &Row<'_>) -> rusqlite::Result<Chat> {
    let status: String = r.get(7)?;
    let primary: Option<String> = r.get(8)?;
    let folders: String = r.get(9)?;
    let extra: String = r.get(10)?;
    Ok(Chat {
        id: r.get(0)?,
        scope: r.get(1)?,
        title: r.get(2)?,
        runtime: r.get(3)?,
        runtime_session_id: r.get(4)?,
        model: r.get(5)?,
        connection: r.get(6)?,
        status: ChatStatus::parse(&status),
        primary_folder: primary.map(PathBuf::from),
        folders: serde_json::from_str(&folders).unwrap_or_default(),
        updated_at: r.get(11)?,
        extra: serde_json::from_str(&extra).unwrap_or_else(|_| serde_json::json!({})),
    })
}

fn folders_json(folders: &[PathBuf]) -> Result<String> {
    serde_json::to_string(folders).map_err(|e| StoreError::Invalid(e.to_string()))
}

fn path_text(p: Option<&Path>) -> Option<String> {
    p.map(|p| p.to_string_lossy().into_owned())
}

impl ChatStore {
    pub fn create_chat(
        &self,
        scope: &str,
        runtime: &str,
        primary: Option<&Path>,
        folders: &[PathBuf],
    ) -> Result<Chat> {
        check_runtime(runtime)?;
        let id = new_id();
        let at = now();
        self.conn().execute(
            "INSERT INTO chats(id, scope, title, runtime, primary_folder, folders, created_at, updated_at)
             VALUES (?1, ?2, 'New chat', ?3, ?4, ?5, ?6, ?6)",
            params![id, scope, runtime, path_text(primary), folders_json(folders)?, at],
        )?;
        self.get_chat(&id)
    }

    pub fn get_chat(&self, id: &str) -> Result<Chat> {
        self.conn()
            .query_row(
                &format!("SELECT {COLUMNS} FROM chats WHERE id = ?1"),
                [id],
                row_to_chat,
            )
            .map_err(|e| match e {
                rusqlite::Error::QueryReturnedNoRows => StoreError::NotFound(format!("chat {id}")),
                e => e.into(),
            })
    }

    /// Chats in a scope, most recently updated first.
    pub fn list_chats(&self, scope: &str) -> Result<Vec<Chat>> {
        let conn = self.conn();
        let mut stmt = conn.prepare(&format!(
            "SELECT {COLUMNS} FROM chats WHERE scope = ?1 ORDER BY updated_at DESC, id DESC"
        ))?;
        let chats = stmt
            .query_map([scope], row_to_chat)?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(chats)
    }

    pub fn delete_chat(&self, id: &str) -> Result<()> {
        let n = self
            .conn()
            .execute("DELETE FROM chats WHERE id = ?1", [id])?;
        found(n, "chat", id)
    }

    pub fn rename_chat(&self, id: &str, title: &str) -> Result<()> {
        self.update(id, "title", &title)
    }

    /// Sets (or, with `None`, clears) the runtime's session id. Clearing is how
    /// the supervisor recovers when the runtime no longer has the session: the
    /// next send then starts a fresh one while the history stays.
    pub fn set_session(&self, id: &str, runtime_session_id: Option<&str>) -> Result<()> {
        self.update(id, "runtime_session_id", &runtime_session_id)
    }

    /// Which agent runs the chat. Fixed once the chat has a session: the two
    /// can't continue each other's conversation.
    pub fn set_runtime(&self, id: &str, runtime: &str) -> Result<()> {
        check_runtime(runtime)?;
        if self.get_chat(id)?.runtime_session_id.is_some() {
            return Err(StoreError::Invalid(
                "This chat already started with another model family. Start a new chat to switch."
                    .into(),
            ));
        }
        self.update(id, "runtime", &runtime)
    }

    pub fn set_status(&self, id: &str, status: ChatStatus) -> Result<()> {
        self.update(id, "status", &status.as_str())
    }

    /// The model and connection the chat last ran on (kept for reopening it).
    pub fn set_choice(
        &self,
        id: &str,
        model: Option<&str>,
        connection: Option<&str>,
    ) -> Result<()> {
        let n = self.conn().execute(
            "UPDATE chats SET model = ?2, connection = ?3 WHERE id = ?1",
            params![id, model, connection],
        )?;
        found(n, "chat", id)
    }

    pub fn set_folders(&self, id: &str, primary: Option<&Path>, folders: &[PathBuf]) -> Result<()> {
        let n = self.conn().execute(
            "UPDATE chats SET primary_folder = ?2, folders = ?3 WHERE id = ?1",
            params![id, path_text(primary), folders_json(folders)?],
        )?;
        found(n, "chat", id)
    }

    pub fn set_extra(&self, id: &str, extra: &serde_json::Value) -> Result<()> {
        let n = self.conn().execute(
            "UPDATE chats SET extra = ?2 WHERE id = ?1",
            params![id, extra.to_string()],
        )?;
        found(n, "chat", id)
    }

    /// Chats left "running" by a quit or crash: end their open turn as
    /// stopped and mark them idle. Returns how many were reset.
    pub fn reset_running_chats(&self) -> Result<usize> {
        let ids: Vec<String> = {
            let conn = self.conn();
            let mut stmt = conn.prepare("SELECT id FROM chats WHERE status = 'running'")?;
            let rows = stmt
                .query_map([], |r| r.get(0))?
                .collect::<rusqlite::Result<Vec<String>>>()?;
            rows
        };
        for id in &ids {
            self.append_event(
                id,
                &crate::events::ChatEvent::TurnFinished {
                    input_tokens: 0,
                    output_tokens: 0,
                    context_window: 0,
                    cost_usd: 0.0,
                    stopped: true,
                    request_input_tokens: 0,
                    cache_read_tokens: 0,
                    cache_write_tokens: 0,
                },
            )?;
            self.set_status(id, ChatStatus::Idle)?;
        }
        Ok(ids.len())
    }

    fn update(&self, id: &str, column: &'static str, value: &dyn rusqlite::ToSql) -> Result<()> {
        let n = self.conn().execute(
            &format!("UPDATE chats SET {column} = ?2, updated_at = ?3 WHERE id = ?1"),
            params![id, value, now()],
        )?;
        found(n, "chat", id)
    }
}

fn check_runtime(runtime: &str) -> Result<()> {
    if RUNTIMES.contains(&runtime) {
        Ok(())
    } else {
        Err(StoreError::Invalid(format!("Unknown runtime: {runtime}")))
    }
}
