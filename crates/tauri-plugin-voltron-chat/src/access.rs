//! Access requests: an agent asks (through the `request_folder_access` tool,
//! `mcp.rs`) for a folder outside its chat; the user allows or denies it.
//!
//! The tool server reaches the app over a local Unix socket, one JSON line
//! each way: `AccessAsk` in, `AccessReply` out once the user has answered.
//! The supervisor owns the socket (`Supervisor::access_socket`) and the
//! waiting requests; this module holds the types, path rules and listener.

use std::io::{BufRead, BufReader, Write};
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc};

use serde::{Deserialize, Serialize};

/// The card the UI shows: "Allow access to `<path>`?".
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccessRequest {
    pub id: String,
    /// The real folder that Allow grants: symlinks resolved (a file's folder
    /// when a file was named). What the card shows.
    pub path: PathBuf,
    /// The folder as the agent named it (before symlinks were resolved). The
    /// card mentions it when it differs from `path`.
    pub requested: PathBuf,
    /// Set on a card that replaces one whose folder changed before the user
    /// allowed it: the folder `requested` led to then.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub changed_from: Option<PathBuf>,
    pub reason: String,
    /// False when the folder doesn't exist: the UI disables Allow.
    pub exists: bool,
}

/// One question from the tool server to the app.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccessAsk {
    pub chat_id: String,
    pub path: String,
    pub reason: String,
}

/// The app's answer; `message` is what the agent reads.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccessReply {
    pub allowed: bool,
    pub message: String,
}

impl AccessReply {
    pub(crate) fn no(message: impl Into<String>) -> AccessReply {
        AccessReply {
            allowed: false,
            message: message.into(),
        }
    }
}

/// A request waiting for the user.
pub(crate) struct Waiting {
    pub chat_id: String,
    pub request: AccessRequest,
    pub reply: mpsc::Sender<AccessReply>,
}

/// A folder an agent asked for: as it named it, and the real folder.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Resolved {
    /// `~` expanded, `.`/`..` resolved, a file named by its folder.
    pub requested: PathBuf,
    /// `requested` with symlinks resolved, when it exists (else the same).
    /// The folder shown and granted.
    pub canonical: PathBuf,
}

/// The folder an agent asked for: `~` expanded, `.`/`..` resolved, a file
/// named by its folder, and symlinks resolved. Relative paths are refused.
pub(crate) fn resolve(raw: &str) -> Result<Resolved, String> {
    let raw = raw.trim();
    let path = match raw.strip_prefix('~') {
        Some(rest) if rest.is_empty() || rest.starts_with('/') => {
            let home = std::env::var_os("HOME").ok_or("No home folder.")?;
            PathBuf::from(home).join(rest.trim_start_matches('/'))
        }
        _ => PathBuf::from(raw),
    };
    if !path.is_absolute() {
        return Err(format!(
            "Give the folder's full path (absolute, or starting with ~), not {raw:?}."
        ));
    }
    Ok(locate(&path))
}

/// `resolve` for an absolute path (also used to check the folder again when
/// the user allows it).
pub(crate) fn locate(path: &Path) -> Resolved {
    let path = clean(path);
    let requested = if path.is_file() {
        path.parent().map(Path::to_path_buf).unwrap_or(path)
    } else {
        path
    };
    Resolved {
        canonical: requested
            .canonicalize()
            .unwrap_or_else(|_| requested.clone()),
        requested,
    }
}

/// Resolves `.` and `..` without touching the disk.
fn clean(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for c in path.components() {
        match c {
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            other => out.push(other),
        }
    }
    out
}

/// The real path when it exists (symlinks, /tmp → /private/tmp), else the
/// cleaned path.
fn real(path: &Path) -> PathBuf {
    path.canonicalize().unwrap_or_else(|_| clean(path))
}

/// Whether `path` is one of `folders` or inside one.
pub(crate) fn within(path: &Path, folders: &[PathBuf]) -> bool {
    let path = real(path);
    folders.iter().any(|f| path.starts_with(real(f)))
}

/// The socket the tool servers ask on. Each connection is served on its own
/// thread by `handler`, which may block until the user answers.
pub(crate) struct Listener {
    pub path: PathBuf,
    stop: Arc<AtomicBool>,
}

impl Listener {
    pub fn start(
        handler: impl Fn(AccessAsk) -> AccessReply + Send + Sync + 'static,
    ) -> std::io::Result<Listener> {
        // Short: socket paths are limited to ~100 bytes.
        let path = std::env::temp_dir().join(format!(
            "vc-{}-{}.sock",
            std::process::id(),
            &ulid::Ulid::new().to_string()[16..]
        ));
        let listener = UnixListener::bind(&path)?;
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600));
        }
        let stop = Arc::new(AtomicBool::new(false));
        let handler = Arc::new(handler);
        {
            let stop = stop.clone();
            std::thread::spawn(move || {
                for conn in listener.incoming() {
                    if stop.load(Ordering::SeqCst) {
                        return;
                    }
                    let Ok(conn) = conn else { continue };
                    let handler = handler.clone();
                    std::thread::spawn(move || serve_one(conn, &*handler));
                }
            });
        }
        Ok(Listener { path, stop })
    }

    /// Stops accepting and removes the socket file.
    pub fn stop(&self) {
        if self.stop.swap(true, Ordering::SeqCst) {
            return;
        }
        // Wake the accept loop so its thread ends.
        let _ = UnixStream::connect(&self.path);
        let _ = std::fs::remove_file(&self.path);
    }
}

impl Drop for Listener {
    fn drop(&mut self) {
        self.stop();
    }
}

fn serve_one(conn: UnixStream, handler: &dyn Fn(AccessAsk) -> AccessReply) {
    let Ok(mut writer) = conn.try_clone() else {
        return;
    };
    let mut line = String::new();
    if BufReader::new(conn).read_line(&mut line).is_err() || line.trim().is_empty() {
        return;
    }
    let reply = match serde_json::from_str::<AccessAsk>(&line) {
        Ok(ask) => handler(ask),
        Err(e) => AccessReply::no(format!("Bad request: {e}")),
    };
    if let Ok(text) = serde_json::to_string(&reply) {
        let _ = writeln!(writer, "{text}").and_then(|_| writer.flush());
    }
}
