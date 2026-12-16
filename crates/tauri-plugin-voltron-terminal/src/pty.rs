//! Terminal sessions: real PTYs owned by Rust, so they keep running while the
//! UI moves, hides or remounts their view. Each session keeps the last 1 MB of
//! output so a reattached terminal can replay it. Sessions belong to a scope
//! the app chooses (Forge: a workspace; others: the app).
//! Ported from Forge's `forge_core::pty`.

use std::collections::{HashMap, VecDeque};
use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;

const BUFFER_BYTES: usize = 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionInfo {
    pub id: String,
    pub scope: String,
    pub title: String,
    pub cwd: String,
    pub running: bool,
    pub pid: Option<u32>,
}

pub struct OpenSpec {
    pub scope: String,
    pub cwd: PathBuf,
    /// A command to run through the login shell; without one, an interactive login shell.
    pub command: Option<String>,
    /// Override the shell (tests); default `$SHELL` or `/bin/zsh`.
    pub shell: Option<String>,
    pub path_env: String,
}

/// A session's recent output and where it ends in the session's output
/// stream (UTF-8 bytes emitted so far). A reattaching view writes the
/// snapshot, then only live output from `end` on.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub data: String,
    pub end: u64,
}

/// Where terminal output and exits go (the app emits them to the window).
pub trait TermSink: Send + Sync {
    /// `start` is the byte offset of `data` in the session's output stream;
    /// consecutive events are contiguous.
    fn output(&self, id: &str, data: &str, start: u64);
    fn exit(&self, id: &str, code: Option<i32>);
}

struct Session {
    info: Mutex<SessionInfo>,
    writer: Mutex<Box<dyn Write + Send>>,
    master: Mutex<Box<dyn MasterPty + Send>>,
    child: Mutex<Box<dyn Child + Send + Sync>>,
    buffer: Mutex<Tail>,
}

/// The last `BUFFER_BYTES` of emitted output, and the stream offset it ends at.
#[derive(Default)]
struct Tail {
    bytes: VecDeque<u8>,
    end: u64,
}

pub struct PtyManager {
    sink: Arc<dyn TermSink>,
    sessions: Arc<Mutex<HashMap<String, Arc<Session>>>>,
}

impl PtyManager {
    pub fn new(sink: Arc<dyn TermSink>) -> PtyManager {
        PtyManager {
            sink,
            sessions: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub fn open(&self, spec: OpenSpec) -> Result<SessionInfo, String> {
        let pair = native_pty_system()
            .openpty(PtySize {
                rows: 24,
                cols: 80,
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| e.to_string())?;
        let shell = spec
            .shell
            .clone()
            .or_else(|| std::env::var("SHELL").ok())
            .unwrap_or_else(|| "/bin/zsh".into());
        let mut cmd = CommandBuilder::new(&shell);
        // Any session can run a command (dev server, gh sign-in); without
        // one it's an interactive login shell. A command runs in one too, so
        // ~/.zshrc loads (nvm, aliases) and it finds what the user's own
        // terminal finds.
        let title = match &spec.command {
            Some(command) => {
                cmd.args(["-ilc", command]);
                command.clone()
            }
            None => {
                cmd.arg("-l");
                std::path::Path::new(&shell)
                    .file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .unwrap_or_else(|| "shell".into())
            }
        };
        cmd.cwd(&spec.cwd);
        cmd.env("PATH", &spec.path_env);
        // npm's settings from an app started by `npm start` would stop nvm
        // from loading the user's Node in ~/.zshrc.
        for k in voltron_env::npm_vars() {
            cmd.env_remove(k);
        }
        cmd.env("TERM", "xterm-256color");
        let child = pair
            .slave
            .spawn_command(cmd)
            .map_err(|e| format!("Couldn't start {shell}: {e}"))?;
        drop(pair.slave);
        let reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
        let writer = pair.master.take_writer().map_err(|e| e.to_string())?;
        let info = SessionInfo {
            id: ulid::Ulid::new().to_string(),
            scope: spec.scope,
            title,
            cwd: spec.cwd.display().to_string(),
            running: true,
            pid: child.process_id(),
        };
        let session = Arc::new(Session {
            info: Mutex::new(info.clone()),
            writer: Mutex::new(writer),
            master: Mutex::new(pair.master),
            child: Mutex::new(child),
            buffer: Mutex::new(Tail::default()),
        });
        self.sessions
            .lock()
            .unwrap()
            .insert(info.id.clone(), session.clone());
        let sink = self.sink.clone();
        let id = info.id.clone();
        std::thread::spawn(move || read_loop(&id, &session, reader, sink.as_ref()));
        Ok(info)
    }

    fn get(&self, id: &str) -> Result<Arc<Session>, String> {
        self.sessions
            .lock()
            .unwrap()
            .get(id)
            .cloned()
            .ok_or_else(|| format!("No terminal {id}"))
    }

    pub fn write(&self, id: &str, data: &str) -> Result<(), String> {
        let s = self.get(id)?;
        let mut w = s.writer.lock().unwrap();
        w.write_all(data.as_bytes()).map_err(|e| e.to_string())?;
        w.flush().map_err(|e| e.to_string())
    }

    pub fn resize(&self, id: &str, cols: u16, rows: u16) -> Result<(), String> {
        self.get(id)?
            .master
            .lock()
            .unwrap()
            .resize(PtySize {
                rows,
                cols,
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| e.to_string())
    }

    /// The session's recent output (up to 1 MB) and its end offset, for
    /// replay on reattach.
    pub fn buffer(&self, id: &str) -> Result<Snapshot, String> {
        let s = self.get(id)?;
        let tail = s.buffer.lock().unwrap();
        let bytes: Vec<u8> = tail.bytes.iter().copied().collect();
        Ok(Snapshot {
            data: String::from_utf8_lossy(&bytes).into_owned(),
            end: tail.end,
        })
    }

    /// The scope's sessions, oldest first.
    pub fn list(&self, scope: &str) -> Vec<SessionInfo> {
        let mut list: Vec<SessionInfo> = self
            .sessions
            .lock()
            .unwrap()
            .values()
            .map(|s| s.info.lock().unwrap().clone())
            .filter(|i| i.scope == scope)
            .collect();
        list.sort_by(|a, b| a.id.cmp(&b.id));
        list
    }

    /// Ends a session and everything it started, then forgets it.
    pub fn close(&self, id: &str) -> Result<(), String> {
        let s = self.sessions.lock().unwrap().remove(id);
        if let Some(s) = s {
            end(&s);
        }
        Ok(())
    }

    /// Ends every session of a scope (e.g. a workspace being deleted).
    pub fn close_scope(&self, scope: &str) {
        let gone: Vec<Arc<Session>> = {
            let mut sessions = self.sessions.lock().unwrap();
            let ids: Vec<String> = sessions
                .iter()
                .filter(|(_, s)| s.info.lock().unwrap().scope == scope)
                .map(|(id, _)| id.clone())
                .collect();
            ids.iter().filter_map(|id| sessions.remove(id)).collect()
        };
        for s in gone {
            end(&s);
        }
    }

    pub fn close_all(&self) {
        let all: Vec<_> = self.sessions.lock().unwrap().drain().collect();
        for (_, s) in all {
            end(&s);
        }
    }
}

fn end(s: &Session) {
    let pid = s.info.lock().unwrap().pid;
    if let Some(pid) = pid {
        // The shell leads its own session; signal the whole group.
        voltron_env::signal_group(pid, "TERM");
    }
    let mut child = s.child.lock().unwrap();
    let _ = child.kill();
    let _ = child.wait();
}

fn read_loop(id: &str, s: &Session, mut reader: Box<dyn Read + Send>, sink: &dyn TermSink) {
    let mut chunk = [0u8; 8192];
    // Bytes of a UTF-8 character split across reads.
    let mut pending: Vec<u8> = Vec::new();
    loop {
        let n = match reader.read(&mut chunk) {
            Ok(0) | Err(_) => break,
            Ok(n) => n,
        };
        pending.extend_from_slice(&chunk[..n]);
        let valid = match std::str::from_utf8(&pending) {
            Ok(_) => pending.len(),
            Err(e) if e.error_len().is_none() => e.valid_up_to(),
            Err(_) => pending.len(),
        };
        if valid > 0 {
            let text = String::from_utf8_lossy(&pending[..valid]).into_owned();
            pending.drain(..valid);
            // The buffer holds exactly what was emitted, so its end and the
            // events' offsets count the same bytes.
            let start = {
                let mut tail = s.buffer.lock().unwrap();
                let start = tail.end;
                tail.bytes.extend(text.as_bytes());
                tail.end += text.len() as u64;
                let excess = tail.bytes.len().saturating_sub(BUFFER_BYTES);
                tail.bytes.drain(..excess);
                // Don't start the buffer in the middle of a UTF-8 character.
                while tail.bytes.front().is_some_and(|b| (b & 0xC0) == 0x80) {
                    tail.bytes.pop_front();
                }
                start
            };
            sink.output(id, &text, start);
        }
    }
    let code = s
        .child
        .lock()
        .unwrap()
        .wait()
        .ok()
        .map(|status| status.exit_code() as i32);
    s.info.lock().unwrap().running = false;
    sink.exit(id, code);
}
