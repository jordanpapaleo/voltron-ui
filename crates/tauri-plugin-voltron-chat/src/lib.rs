//! Voltron chat: agent runtimes, the event model, storage, and the supervisor
//! that runs each chat's agent with the app's hooks.

pub mod access;
pub mod agents_config;
pub mod attachments;
pub mod connections;
pub mod events;
pub mod handlers;
pub mod hooks;
pub mod mcp;
pub mod runtime;
pub mod secrets;
pub mod settings;
pub mod store;
pub mod supervisor;

use std::path::{Path, PathBuf};
use std::sync::Arc;

use handlers::CodexLogin;
use hooks::{ChatHooks, DefaultHooks};
use serde::Serialize;
use store::{Chat, ChatStore, StoredEvent};
use supervisor::{AccessRequest, SendOptions, Sink, Supervisor};
use tauri::plugin::{Builder, TauriPlugin};
use tauri::{AppHandle, Emitter, Manager, RunEvent, Runtime, State};

/// Every command. The list lives in `commands.in`, which `build.rs` also
/// reads (so the generated permissions match); `tests/plugin.rs` checks that
/// `generate_handler!` and the `#[tauri::command]` functions match it.
pub const COMMANDS: &[&str] = include!("commands.in");

pub const EVENT: &str = "voltron-chat://event";
pub const UPDATED: &str = "voltron-chat://updated";
pub const ACCESS: &str = "voltron-chat://access";
/// An access request was answered (by the user, or denied because its turn
/// or process ended): the UI drops its card.
pub const ACCESS_RESOLVED: &str = "voltron-chat://access-resolved";

/// The app's chats, as managed state: an app's own Rust code can use the
/// supervisor and store alongside the UI's commands.
pub struct Chats(pub Arc<Supervisor>, pub Arc<ChatStore>);

/// The rest of the plugin's state.
pub struct Support {
    pub secrets: Arc<dyn secrets::Secrets>,
    pub attachments_dir: PathBuf,
    pub codex_login: CodexLogin,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct EventPayload<'a> {
    chat_id: &'a str,
    event: &'a StoredEvent,
}

#[derive(Clone, Serialize)]
struct UpdatedPayload<'a> {
    chat: &'a Chat,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct AccessPayload<'a> {
    chat_id: &'a str,
    request: &'a AccessRequest,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct AccessResolvedPayload<'a> {
    chat_id: &'a str,
    request_id: &'a str,
}

/// Emits supervisor output to every window.
pub struct TauriSink<R: Runtime>(pub AppHandle<R>);

impl<R: Runtime> Sink for TauriSink<R> {
    fn event(&self, chat_id: &str, event: &StoredEvent) {
        let _ = self.0.emit(EVENT, EventPayload { chat_id, event });
    }
    fn chat(&self, chat: &Chat) {
        let _ = self.0.emit(UPDATED, UpdatedPayload { chat });
    }
    fn access(&self, chat_id: &str, request: &AccessRequest) {
        let _ = self.0.emit(ACCESS, AccessPayload { chat_id, request });
    }
    fn access_resolved(&self, chat_id: &str, request_id: &str) {
        let _ = self.0.emit(
            ACCESS_RESOLVED,
            AccessResolvedPayload {
                chat_id,
                request_id,
            },
        );
    }
}

/// Opens `chats.sqlite` in `data_dir`, ends turns left open by a quit or
/// crash, pins older added folders to their real folders (once), and builds the supervisor (the user's `~/.agents` config, Keychain
/// keys, the idle reaper, and, with `mcp_exe`, the folder-access tool).
pub fn open_state(
    data_dir: &Path,
    home: &Path,
    sink: Arc<dyn Sink>,
    hooks: Arc<dyn ChatHooks>,
    mcp_exe: Option<PathBuf>,
) -> Result<(Chats, Support), String> {
    let store =
        Arc::new(ChatStore::open(&data_dir.join("chats.sqlite")).map_err(|e| e.to_string())?);
    store.reset_running_chats().map_err(|e| e.to_string())?;
    store.pin_added_folders_once().map_err(|e| e.to_string())?;
    let secrets: Arc<dyn secrets::Secrets> = Arc::new(secrets::KeychainSecrets);
    let mut supervisor = Supervisor::new(store.clone(), sink, hooks)
        .with_secrets(secrets.clone())
        .with_agents_config(
            home.join(".agents"),
            home.join(".claude"),
            data_dir.join("agents-plugin"),
        );
    if let Some(exe) = mcp_exe {
        supervisor = supervisor.with_mcp_command(exe, vec![]);
    }
    supervisor.spawn_reaper();
    Ok((
        Chats(Arc::new(supervisor), store),
        Support {
            secrets,
            attachments_dir: data_dir.join("attachments"),
            codex_login: CodexLogin::default(),
        },
    ))
}

type CmdResult<T> = Result<T, String>;

#[tauri::command(async)]
fn chat_create(
    chats: State<'_, Chats>,
    scope: String,
    runtime: String,
    primary: Option<PathBuf>,
    folders: Option<Vec<PathBuf>>,
) -> CmdResult<Chat> {
    handlers::chat_create(
        &chats.1,
        &scope,
        &runtime,
        primary,
        folders.unwrap_or_default(),
    )
}

#[tauri::command(async)]
fn chat_list(chats: State<'_, Chats>, scope: String) -> CmdResult<Vec<Chat>> {
    handlers::chat_list(&chats.1, &scope)
}

#[tauri::command(async)]
fn chat_get(chats: State<'_, Chats>, id: String) -> CmdResult<Chat> {
    handlers::chat_get(&chats.1, &id)
}

#[tauri::command(async)]
fn chat_rename(chats: State<'_, Chats>, id: String, title: String) -> CmdResult<()> {
    handlers::chat_rename(&chats.1, &id, &title)
}

#[tauri::command(async)]
fn chat_delete(chats: State<'_, Chats>, id: String) -> CmdResult<()> {
    handlers::chat_delete(&chats.0, &id)
}

#[tauri::command(async)]
fn chat_events(
    chats: State<'_, Chats>,
    id: String,
    after: Option<u64>,
) -> CmdResult<Vec<StoredEvent>> {
    handlers::chat_events(&chats.1, &id, after)
}

#[tauri::command(async)]
fn chat_send(
    chats: State<'_, Chats>,
    id: String,
    text: String,
    attachments: Option<Vec<events::Attachment>>,
    opts: Option<SendOptions>,
) -> CmdResult<()> {
    handlers::chat_send(
        &chats.0,
        &id,
        &text,
        attachments.unwrap_or_default(),
        opts.unwrap_or_default(),
    )
}

#[tauri::command(async)]
fn chat_stop(chats: State<'_, Chats>, id: String) -> CmdResult<()> {
    handlers::chat_stop(&chats.0, &id)
}

#[tauri::command(async)]
fn chat_steer(chats: State<'_, Chats>, id: String, text: String) -> CmdResult<()> {
    handlers::chat_steer(&chats.0, &id, &text)
}

#[tauri::command(async)]
fn chat_set_runtime(chats: State<'_, Chats>, id: String, runtime: String) -> CmdResult<Chat> {
    handlers::chat_set_runtime(&chats.1, &id, &runtime)
}

#[tauri::command(async)]
fn chat_set_extra(
    chats: State<'_, Chats>,
    id: String,
    extra: serde_json::Value,
) -> CmdResult<Chat> {
    handlers::chat_set_extra(&chats.1, &id, &extra)
}

#[tauri::command(async)]
fn chat_folders_set(
    chats: State<'_, Chats>,
    id: String,
    primary: Option<PathBuf>,
    folders: Vec<PathBuf>,
) -> CmdResult<Chat> {
    handlers::chat_folders_set(&chats.0, &id, primary, folders)
}

#[tauri::command(async)]
fn chat_pending_access(chats: State<'_, Chats>, id: String) -> Vec<AccessRequest> {
    handlers::chat_pending_access(&chats.0, &id)
}

#[tauri::command(async)]
fn access_respond(
    chats: State<'_, Chats>,
    id: String,
    request: String,
    allow: bool,
) -> CmdResult<()> {
    handlers::access_respond(&chats.0, &id, &request, allow)
}

#[tauri::command(async)]
fn attachment_save(
    support: State<'_, Support>,
    name: String,
    bytes: Vec<u8>,
    chat_id: Option<String>,
) -> CmdResult<events::Attachment> {
    handlers::attachment_save(&support.attachments_dir, chat_id.as_deref(), &name, &bytes)
}

#[tauri::command(async)]
fn agents_status() -> handlers::AgentsStatus {
    handlers::agents_status(&voltron_env::login_path())
}

#[tauri::command(async)]
fn agents_config(chats: State<'_, Chats>) -> agents_config::AgentsConfig {
    handlers::agents_config(&chats.0)
}

#[tauri::command(async)]
fn agents_reload(chats: State<'_, Chats>) -> agents_config::AgentsConfig {
    handlers::agents_reload(&chats.0)
}

/// Signs in with ChatGPT (`codex login` opens the browser), then returns
/// Codex's status. Waits until the sign-in ends.
#[tauri::command(async)]
fn codex_login_start(
    support: State<'_, Support>,
) -> CmdResult<runtime::codex::status::CodexStatus> {
    use runtime::codex::status;
    let path = voltron_env::login_path();
    handlers::codex_login_start(
        &support.codex_login,
        || status::start_login(&path),
        status::LOGIN_WAIT,
    )?;
    Ok(status::check(&path))
}

#[tauri::command(async)]
fn codex_login_cancel(support: State<'_, Support>) {
    handlers::codex_login_cancel(&support.codex_login);
}

#[tauri::command(async)]
fn codex_login_url(support: State<'_, Support>) -> Option<String> {
    handlers::codex_login_url(&support.codex_login)
}

#[tauri::command(async)]
fn connections_list(
    chats: State<'_, Chats>,
    support: State<'_, Support>,
) -> Vec<connections::ConnectionView> {
    handlers::connections_list(&chats.1, &*support.secrets, &chats.0.builtin_connections())
}

#[tauri::command(async)]
fn connection_save(
    chats: State<'_, Chats>,
    support: State<'_, Support>,
    connection: connections::Connection,
    key: Option<String>,
) -> CmdResult<connections::ConnectionView> {
    handlers::connection_save(
        &chats.1,
        &*support.secrets,
        &chats.0.builtin_connections(),
        connection,
        key,
    )
}

#[tauri::command(async)]
fn connection_delete(
    chats: State<'_, Chats>,
    support: State<'_, Support>,
    id: String,
) -> CmdResult<()> {
    handlers::connection_delete(
        &chats.1,
        &*support.secrets,
        &chats.0.builtin_connections(),
        &id,
    )
}

#[tauri::command(async)]
fn connection_test(
    chats: State<'_, Chats>,
    support: State<'_, Support>,
    draft: connections::ConnectionDraft,
) -> connections::ConnectionCheck {
    handlers::connection_test(
        &chats.1,
        &*support.secrets,
        &draft,
        &voltron_env::login_path(),
    )
}

/// The plugin with no app hooks: each chat runs in its own folders.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    init_with(Arc::new(DefaultHooks))
}

/// The plugin with the app's hooks. It opens `chats.sqlite` in the app data
/// folder, manages [`Chats`] and [`Support`], and ends every agent when the
/// app exits. The app's `main` must start with
/// `if tauri_plugin_voltron_chat::mcp::maybe_run() { return; }`, so the
/// folder-access tool can run from the app's own executable.
pub fn init_with<R: Runtime>(hooks: Arc<dyn ChatHooks>) -> TauriPlugin<R> {
    Builder::new("voltron-chat")
        .invoke_handler(tauri::generate_handler![
            chat_create,
            chat_list,
            chat_get,
            chat_rename,
            chat_delete,
            chat_events,
            chat_send,
            chat_stop,
            chat_steer,
            chat_set_runtime,
            chat_set_extra,
            chat_folders_set,
            chat_pending_access,
            access_respond,
            attachment_save,
            agents_status,
            agents_config,
            agents_reload,
            codex_login_start,
            codex_login_cancel,
            codex_login_url,
            connections_list,
            connection_save,
            connection_delete,
            connection_test,
        ])
        .setup(move |app, _api| {
            let data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
            let home = app.path().home_dir().map_err(|e| e.to_string())?;
            // Resolve the login-shell PATH now, off the UI thread, so the
            // first message doesn't wait for it.
            std::thread::spawn(voltron_env::login_path);
            let (chats, support) = open_state(
                &data_dir,
                &home,
                Arc::new(TauriSink(app.clone())),
                hooks,
                std::env::current_exe().ok(),
            )?;
            app.manage(chats);
            app.manage(support);
            Ok(())
        })
        .on_event(|app, event| {
            if let RunEvent::Exit = event {
                if let Some(chats) = app.try_state::<Chats>() {
                    chats.0.shutdown_all();
                }
                if let Some(support) = app.try_state::<Support>() {
                    support.codex_login.cancel();
                }
            }
        })
        .build()
}
