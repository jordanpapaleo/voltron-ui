//! Voltron UI's shared terminal as a Tauri plugin. Every app registers it
//! (`.plugin(tauri_plugin_voltron_terminal::init())`) and grants
//! `voltron-terminal:default`; the front end uses
//! `@jordanpapaleo/voltron-ui/terminal/tauri`.

pub mod pty;

use std::path::PathBuf;
use std::sync::Arc;

use pty::{OpenSpec, PtyManager, SessionInfo, Snapshot, TermSink};
use serde::Serialize;
use tauri::plugin::{Builder, TauriPlugin};
use tauri::{AppHandle, Emitter, Manager, RunEvent, Runtime, State};

/// The app's terminal sessions. Managed state, so an app's own Rust code can
/// open sessions (e.g. a command) alongside the UI's.
pub struct Terminals(pub PtyManager);

pub const OUTPUT_EVENT: &str = "voltron-terminal://output";
pub const EXIT_EVENT: &str = "voltron-terminal://exit";

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Output<'a> {
    id: &'a str,
    data: &'a str,
    /// Byte offset of `data` in the session's output (see `pty::Snapshot`).
    start: u64,
}

#[derive(Clone, Serialize)]
struct Exit<'a> {
    id: &'a str,
    code: Option<i32>,
}

struct Sink<R: Runtime>(AppHandle<R>);

impl<R: Runtime> TermSink for Sink<R> {
    fn output(&self, id: &str, data: &str, start: u64) {
        let _ = self.0.emit(OUTPUT_EVENT, Output { id, data, start });
    }
    fn exit(&self, id: &str, code: Option<i32>) {
        let _ = self.0.emit(EXIT_EVENT, Exit { id, code });
    }
}

fn home() -> PathBuf {
    std::env::var("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from("/"))
}

#[tauri::command(async)]
fn open(
    state: State<'_, Terminals>,
    scope: String,
    cwd: Option<String>,
    command: Option<String>,
) -> Result<SessionInfo, String> {
    state.0.open(OpenSpec {
        scope,
        cwd: cwd.map(PathBuf::from).unwrap_or_else(home),
        command: command.filter(|c| !c.trim().is_empty()),
        shell: None,
        path_env: voltron_env::login_path(),
    })
}

#[tauri::command(async)]
fn write(state: State<'_, Terminals>, id: String, data: String) -> Result<(), String> {
    state.0.write(&id, &data)
}

#[tauri::command(async)]
fn resize(state: State<'_, Terminals>, id: String, cols: u16, rows: u16) -> Result<(), String> {
    state.0.resize(&id, cols, rows)
}

#[tauri::command(async)]
fn close(state: State<'_, Terminals>, id: String) -> Result<(), String> {
    state.0.close(&id)
}

#[tauri::command(async)]
fn list(state: State<'_, Terminals>, scope: String) -> Vec<SessionInfo> {
    state.0.list(&scope)
}

#[tauri::command(async)]
fn buffer(state: State<'_, Terminals>, id: String) -> Result<Snapshot, String> {
    state.0.buffer(&id)
}

/// The plugin: registers `Terminals` and the six commands; ends every
/// session when the app exits.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("voltron-terminal")
        .invoke_handler(tauri::generate_handler![
            open, write, resize, close, list, buffer
        ])
        .setup(|app, _api| {
            app.manage(Terminals(PtyManager::new(Arc::new(Sink(app.clone())))));
            Ok(())
        })
        .on_event(|app, event| {
            if let RunEvent::Exit = event {
                if let Some(terminals) = app.try_state::<Terminals>() {
                    terminals.0.close_all();
                }
            }
        })
        .build()
}
