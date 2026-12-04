//! The command bodies. Each is a plain function over the supervisor, the
//! store or the secrets, so it runs without a window; the `#[tauri::command]`
//! wrappers in `lib.rs` only pull these out of Tauri's state.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::Serialize;
use serde_json::Value;

use crate::agents_config::AgentsConfig;
use crate::attachments;
use crate::connections::{
    self, Connection, ConnectionCheck, ConnectionDraft, ConnectionView, SignIn,
};
use crate::events::Attachment;
use crate::runtime::claude::status::{self as claude_status, ClaudeStatus};
use crate::runtime::codex::status::{self as codex_status, CodexStatus, Login};
use crate::secrets::Secrets;
use crate::store::{Chat, ChatStore, StoredEvent};
use crate::supervisor::{AccessRequest, SendOptions, Supervisor};

type CmdResult<T> = Result<T, String>;

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

// Chats

pub fn chat_create(
    store: &ChatStore,
    scope: &str,
    runtime: &str,
    primary: Option<PathBuf>,
    folders: Vec<PathBuf>,
) -> CmdResult<Chat> {
    store
        .create_chat(scope, runtime, primary.as_deref(), &folders)
        .map_err(err)
}

pub fn chat_list(store: &ChatStore, scope: &str) -> CmdResult<Vec<Chat>> {
    store.list_chats(scope).map_err(err)
}

pub fn chat_get(store: &ChatStore, id: &str) -> CmdResult<Chat> {
    store.get_chat(id).map_err(err)
}

pub fn chat_rename(store: &ChatStore, id: &str, title: &str) -> CmdResult<()> {
    store.rename_chat(id, title).map_err(err)
}

/// Ends the chat's process, removes it and tells the app's hook.
pub fn chat_delete(sup: &Supervisor, id: &str) -> CmdResult<()> {
    sup.delete_chat(id)
}

/// Sets which agent runs a chat (`claude-code` or `codex`), before its first
/// message.
pub fn chat_set_runtime(store: &ChatStore, id: &str, runtime: &str) -> CmdResult<Chat> {
    store.set_runtime(id, runtime).map_err(err)?;
    store.get_chat(id).map_err(err)
}

/// Replaces the chat's app-specific data (Forge: PR fields).
pub fn chat_set_extra(store: &ChatStore, id: &str, extra: &Value) -> CmdResult<Chat> {
    store.set_extra(id, extra).map_err(err)?;
    store.get_chat(id).map_err(err)
}

// Turns

pub fn chat_events(store: &ChatStore, id: &str, after: Option<u64>) -> CmdResult<Vec<StoredEvent>> {
    store.events_after(id, after.unwrap_or(0)).map_err(err)
}

pub fn chat_send(
    sup: &Supervisor,
    id: &str,
    text: &str,
    attachments: Vec<Attachment>,
    opts: SendOptions,
) -> CmdResult<()> {
    if attachments.len() > attachments::MAX_PER_MESSAGE {
        return Err(format!(
            "Attach at most {} images per message.",
            attachments::MAX_PER_MESSAGE
        ));
    }
    sup.send(id, text, attachments, opts)
}

pub fn chat_stop(sup: &Supervisor, id: &str) -> CmdResult<()> {
    sup.stop(id)
}

/// Adds a message to the turn in progress.
pub fn chat_steer(sup: &Supervisor, id: &str, text: &str) -> CmdResult<()> {
    sup.steer(id, text)
}

// Folders and access

pub fn chat_folders_set(
    sup: &Supervisor,
    id: &str,
    primary: Option<PathBuf>,
    folders: Vec<PathBuf>,
) -> CmdResult<Chat> {
    sup.set_folders(id, primary.as_deref(), &folders)
}

pub fn access_respond(sup: &Supervisor, id: &str, request: &str, allow: bool) -> CmdResult<()> {
    sup.respond_access(id, request, allow)
}

/// Requests still waiting for an answer (to restore their cards after a reload).
pub fn chat_pending_access(sup: &Supervisor, id: &str) -> Vec<AccessRequest> {
    sup.pending_access(id)
}

// Files

fn media_type_of(name: &str) -> Option<&'static str> {
    match name.rsplit_once('.')?.1.to_ascii_lowercase().as_str() {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "gif" => Some("image/gif"),
        "webp" => Some("image/webp"),
        _ => None,
    }
}

/// Saves a pasted or dropped image under `dir/<chat>/`. The type comes from
/// the file name's extension; without a chat id it goes in `dir/pasted/`.
pub fn attachment_save(
    dir: &Path,
    chat_id: Option<&str>,
    name: &str,
    bytes: &[u8],
) -> CmdResult<Attachment> {
    let media_type =
        media_type_of(name).ok_or_else(|| "Images must be PNG, JPEG, GIF or WebP.".to_string())?;
    attachments::save(dir, chat_id.unwrap_or("pasted"), media_type, bytes)
}

// Sign-in

#[derive(Debug, Clone, Serialize)]
pub struct AgentsStatus {
    pub claude: ClaudeStatus,
    pub codex: CodexStatus,
}

pub fn agents_status(path_env: &str) -> AgentsStatus {
    // Each check can take a few seconds; run them together.
    let path = path_env.to_string();
    let codex = std::thread::spawn(move || codex_status::check(&path));
    let claude = claude_status::check(path_env);
    AgentsStatus {
        claude,
        codex: codex.join().unwrap_or_default(),
    }
}

/// The user's ~/.agents commands, skills and agents (Forge's `/` menu
/// offers them before a session starts).
pub fn agents_config(sup: &Supervisor) -> AgentsConfig {
    sup.agents_config()
}

/// Ends idle chats so their next message reloads ~/.agents (busy chats pick
/// it up when they next start), then scans again.
pub fn agents_reload(sup: &Supervisor) -> AgentsConfig {
    sup.close_idle_chats();
    sup.agents_config()
}

/// The `codex login` in progress, if any.
#[derive(Default)]
pub struct CodexLogin(Mutex<Option<Arc<Login>>>);

impl CodexLogin {
    fn begin(&self, login: Arc<Login>) {
        if let Some(old) = self.0.lock().unwrap().replace(login) {
            old.cancel();
        }
    }

    fn end(&self, login: &Arc<Login>) {
        let mut current = self.0.lock().unwrap();
        if current.as_ref().is_some_and(|c| Arc::ptr_eq(c, login)) {
            current.take();
        }
    }

    /// Ends the sign-in in progress (also when the app quits).
    pub fn cancel(&self) {
        if let Some(login) = self.0.lock().unwrap().take() {
            login.cancel();
        }
    }
}

/// Starts a sign-in and waits for it (a second one cancels the first).
/// `Err` when it was cancelled, failed or timed out.
pub fn codex_login_start(
    logins: &CodexLogin,
    start: impl FnOnce() -> CmdResult<Arc<Login>>,
    wait: Duration,
) -> CmdResult<()> {
    let login = start()?;
    logins.begin(login.clone());
    let result = login.wait(wait);
    logins.end(&login);
    result
}

pub fn codex_login_cancel(logins: &CodexLogin) {
    logins.cancel();
}

/// The sign-in page of the sign-in in progress (in case the browser didn't open).
pub fn codex_login_url(logins: &CodexLogin) -> Option<String> {
    logins.0.lock().unwrap().as_ref().and_then(|l| l.url())
}

// Connections

/// The app's built-in connections, then the user's.
pub fn connections_list(
    store: &ChatStore,
    secrets: &dyn Secrets,
    builtins: &[Connection],
) -> Vec<ConnectionView> {
    connections::views(store, secrets, builtins)
}

/// Adds or replaces a connection; a non-empty `key` goes to the Keychain.
pub fn connection_save(
    store: &ChatStore,
    secrets: &dyn Secrets,
    builtins: &[Connection],
    connection: Connection,
    key: Option<String>,
) -> CmdResult<ConnectionView> {
    connections::ensure_not_builtin(builtins, &connection.id)?;
    let saved = connections::save(store, secrets, connection, key)?;
    let has_key = saved.sign_in != SignIn::None && secrets.get(&saved.id).is_some();
    Ok(ConnectionView {
        connection: saved,
        has_key,
        builtin: false,
    })
}

pub fn connection_delete(
    store: &ChatStore,
    secrets: &dyn Secrets,
    builtins: &[Connection],
    id: &str,
) -> CmdResult<()> {
    connections::ensure_not_builtin(builtins, id)?;
    connections::delete(store, secrets, id)
}

/// Lists an endpoint's models. A typed key is used as is; without one, the
/// saved key of `draft.id` while the address stays on its host. Never errors:
/// a failure is `reachable: false`.
pub fn connection_test(
    store: &ChatStore,
    secrets: &dyn Secrets,
    draft: &ConnectionDraft,
    path_env: &str,
) -> ConnectionCheck {
    let key = connections::key_for_test(store, secrets, draft);
    connections::check(draft, key.as_deref(), path_env)
}
