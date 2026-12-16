//! Owns one long-lived agent process per active chat: `claude` (Claude Code)
//! or `codex app-server` (OpenAI models), chosen by the chat's runtime.
//!
//! Sending records the user's message, then writes the runtime's message
//! lines to the chat's process (spawning it, or resuming its saved session,
//! when needed). A reader thread feeds stdout to the runtime's `AgentDriver`,
//! stores the resulting `ChatEvent`s, hands them to the `Sink` (the app emits
//! them to the window), and writes the driver's replies back. Each message is
//! one turn; a message sent while a turn runs is steered into it when the
//! agent takes it mid-turn (`MessageSteered`), else queued for its own turn. Processes outlive chat switches;
//! idle ones are reaped and resumed on the next message.
//!
//! What each launch gets (folders, standing instructions, tool servers,
//! environment) comes from the app's `ChatHooks`, plus the chat's own added
//! folders. Changing a chat's folders (or allowing an access request) closes
//! an idle process so the next message launches with them; a running turn
//! keeps its process, and the change applies on the next launch.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{mpsc, Arc, Mutex, Weak};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::access::{self, Listener, Waiting};
use crate::connections::{self, ApiStyle};
use crate::events::{Attachment, ChatEvent};
use crate::hooks::{ChatContext, ChatHooks};
use crate::runtime::claude::driver::ClaudeDriver;
use crate::runtime::claude::launch::{self, AgentMode, LaunchSpec, SessionMode};
use crate::runtime::codex::driver::{thread_failure, CodexDriver, ThreadFailure};
use crate::runtime::AgentDriver;
use crate::secrets::{MemorySecrets, Secrets};
use crate::store::{Chat, ChatStatus, ChatStore, StoredEvent};
use voltron_env::signal_group;

pub use crate::access::{AccessReply, AccessRequest};

const STDERR_TAIL: usize = 2000;
/// How long a closing process gets after stdin closes, then after SIGTERM.
const EXIT_GRACE: Duration = Duration::from_millis(1500);
const TERM_GRACE: Duration = Duration::from_millis(500);
/// The title the UI gives new chats; the first message replaces it.
pub const NEW_CHAT_TITLE: &str = "New chat";
/// What Claude Code prints when `--resume` names a session it no longer has.
const CLAUDE_SESSION_MISSING: &str = "No conversation found";
/// Shown when the chat's saved session is gone (the session is cleared).
pub const SESSION_GONE: &str =
    "This chat's earlier session couldn't be found, so your next message starts a new session.";
pub const FOLDER_MISSING: &str = "That folder doesn't exist";
/// Leads the live-only error shown when the chat store couldn't save events
/// (the store's error follows).
pub const HISTORY_NOT_SAVED: &str = "Couldn't save chat history";
/// Why a waiting access request was denied without the user.
const ACCESS_TURN_ENDED: &str = "The turn ended before the user answered.";
const ACCESS_STOPPED: &str = "The user stopped the turn before answering.";
const ACCESS_AGENT_ENDED: &str = "The agent stopped before the user answered.";

/// Where stored and streaming events go (the app emits them to the window).
pub trait Sink: Send + Sync {
    fn event(&self, chat_id: &str, event: &StoredEvent);
    fn chat(&self, chat: &Chat);
    /// An agent asks for a folder; the user answers with `respond_access`.
    fn access(&self, chat_id: &str, request: &AccessRequest);
    /// An access request was answered: by the user, or denied because its
    /// turn or process ended (or the chat was deleted). Its card goes away.
    fn access_resolved(&self, chat_id: &str, request_id: &str);
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SendOptions {
    pub model: Option<String>,
    pub mode: AgentMode,
    /// The model connection to run on (`connections::Connection` id); `None`
    /// is the agent's own login.
    #[serde(default)]
    pub connection: Option<String>,
}

struct Proc {
    child: Mutex<Child>,
    stdin: Mutex<Option<ChildStdin>>,
    driver: Mutex<Box<dyn AgentDriver>>,
    /// "Claude Code" or "Codex", for messages.
    label: &'static str,
    /// Turns sent but not yet finished (a queued follow-up counts too).
    pending: AtomicUsize,
    /// Set when the app ends the process on purpose (quit, idle reap, respawn).
    closed: AtomicBool,
    /// The chat's folders changed while a turn ran (or the process can't go
    /// on): launch afresh next time.
    stale: AtomicBool,
    /// Set once the reader has handled the last of stdout.
    reader_done: AtomicBool,
    /// Set once the process's exit has been handled (reader or watcher).
    ended: AtomicBool,
    /// Set when the process ended with no turn waiting: a later send must
    /// fail instead of waiting on it.
    abandoned: AtomicBool,
    /// Set when the process ended because its saved session is gone (the
    /// chat's session has been cleared).
    session_missing: AtomicBool,
    /// Held while a turn is counted and the chat's status changes with it, so
    /// "count + Running" and "finish + Idle" never interleave.
    turns: Mutex<()>,
    last_activity: Mutex<Instant>,
    opts: SendOptions,
    pid: u32,
}

impl Proc {
    fn busy(&self) -> bool {
        self.pending.load(Ordering::SeqCst) > 0
    }

    /// One turn finished. Returns the turns still outstanding.
    fn finish_turn(&self) -> usize {
        let prev = self
            .pending
            .fetch_update(Ordering::SeqCst, Ordering::SeqCst, |n| {
                Some(n.saturating_sub(1))
            })
            .unwrap_or(0);
        prev.saturating_sub(1)
    }

    fn write_line(&self, value: &Value) -> std::io::Result<()> {
        let mut guard = self.stdin.lock().unwrap_or_else(|e| e.into_inner());
        let stdin = guard
            .as_mut()
            .ok_or_else(|| std::io::Error::other("stdin closed"))?;
        writeln!(stdin, "{value}")?;
        stdin.flush()
    }

    fn exited_within(&self, grace: Duration) -> bool {
        let deadline = Instant::now() + grace;
        loop {
            let done = self
                .child
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .try_wait()
                .map(|s| s.is_some())
                .unwrap_or(true);
            if done {
                return true;
            }
            if Instant::now() >= deadline {
                return false;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    /// Ends the process and everything it started (it runs in its own
    /// process group): close stdin and let Claude Code exit, then SIGTERM the
    /// group, then SIGKILL it.
    fn close(&self) {
        self.closed.store(true, Ordering::SeqCst);
        self.stdin.lock().unwrap_or_else(|e| e.into_inner()).take();
        let exited = self.exited_within(EXIT_GRACE);
        if !exited {
            signal_group(self.pid, "TERM");
            if !self.exited_within(TERM_GRACE) {
                signal_group(self.pid, "KILL");
            }
        }
        // Children (MCP servers, background jobs) may outlive a clean exit.
        signal_group(self.pid, "TERM");
        let mut child = self.child.lock().unwrap_or_else(|e| e.into_inner());
        let _ = child.kill();
        let _ = child.wait();
    }
}

struct Inner {
    store: Arc<ChatStore>,
    sink: Arc<dyn Sink>,
    hooks: Arc<dyn ChatHooks>,
    claude_path: Option<PathBuf>,
    codex_path: Option<PathBuf>,
    path_env: Option<String>,
    env: Vec<(String, String)>,
    idle_timeout: Duration,
    procs: Mutex<HashMap<String, Arc<Proc>>>,
    /// (~/.agents, ~/.claude, plugin output folder) when the app loads ~/.agents.
    agents_config: Option<(PathBuf, PathBuf, PathBuf)>,
    /// Connection keys (the Keychain in the app).
    secrets: Arc<dyn Secrets>,
    /// (the app's executable, leading args) for the access tool server
    /// (`mcp.rs`); `None` offers no access tool.
    mcp_command: Option<(PathBuf, Vec<String>)>,
    /// The socket the access tool server asks on, started on first use.
    listener: Mutex<Option<Listener>>,
    /// Access requests waiting for the user, by request id.
    waiting: Mutex<HashMap<String, Waiting>>,
    /// Chats whose last attempt to save an event failed (their "couldn't
    /// save chat history" notice is out).
    unsaved: Mutex<std::collections::HashSet<String>>,
}

impl Drop for Inner {
    fn drop(&mut self) {
        if let Some(l) = self.listener.get_mut().ok().and_then(Option::take) {
            l.stop();
        }
    }
}

pub struct Supervisor {
    inner: Arc<Inner>,
}

impl Supervisor {
    pub fn new(
        store: Arc<ChatStore>,
        sink: Arc<dyn Sink>,
        hooks: Arc<dyn ChatHooks>,
    ) -> Supervisor {
        Supervisor {
            inner: Arc::new(Inner {
                store,
                sink,
                hooks,
                claude_path: None,
                codex_path: None,
                path_env: None,
                env: Vec::new(),
                idle_timeout: Duration::from_secs(600),
                procs: Mutex::new(HashMap::new()),
                agents_config: None,
                secrets: Arc::new(MemorySecrets::default()),
                mcp_command: None,
                listener: Mutex::new(None),
                waiting: Mutex::new(HashMap::new()),
                unsaved: Mutex::new(std::collections::HashSet::new()),
            }),
        }
    }

    fn inner_mut(&mut self) -> &mut Inner {
        Arc::get_mut(&mut self.inner).expect("configure the supervisor before use")
    }

    /// The user's ~/.agents config as chats load it (empty when the app
    /// doesn't load ~/.agents).
    pub fn agents_config(&self) -> crate::agents_config::AgentsConfig {
        match &self.inner.agents_config {
            Some((agents_root, claude_root, _)) => {
                crate::agents_config::scan(agents_root, claude_root)
            }
            None => crate::agents_config::AgentsConfig::default(),
        }
    }

    /// Use a specific `codex` binary (tests use a fake).
    pub fn with_codex_path(mut self, path: PathBuf) -> Self {
        self.inner_mut().codex_path = Some(path);
        self
    }

    /// Use a specific `claude` binary (tests use a fake).
    pub fn with_claude_path(mut self, path: PathBuf) -> Self {
        self.inner_mut().claude_path = Some(path);
        self
    }

    /// Use this PATH instead of the login shell's (tests).
    pub fn with_path_env(mut self, path: String) -> Self {
        self.inner_mut().path_env = Some(path);
        self
    }

    pub fn with_env(mut self, vars: Vec<(String, String)>) -> Self {
        self.inner_mut().env = vars;
        self
    }

    /// Load the user's ~/.agents config into every chat (see `agents_config`).
    pub fn with_agents_config(
        mut self,
        agents_root: PathBuf,
        claude_root: PathBuf,
        plugin_out: PathBuf,
    ) -> Self {
        self.inner_mut().agents_config = Some((agents_root, claude_root, plugin_out));
        self
    }

    /// The app's built-in connections (from its hooks).
    pub fn builtin_connections(&self) -> Vec<connections::Connection> {
        self.inner.hooks.builtin_connections()
    }

    /// Where connection keys come from (the Keychain in the app).
    pub fn with_secrets(mut self, secrets: Arc<dyn Secrets>) -> Self {
        self.inner_mut().secrets = secrets;
        self
    }

    /// Offer every chat the `request_folder_access` tool, served by
    /// `exe <args> --voltron-chat-mcp` (the app's own executable, whose `main`
    /// calls `mcp::maybe_run()`).
    pub fn with_mcp_command(mut self, exe: PathBuf, args: Vec<String>) -> Self {
        self.inner_mut().mcp_command = Some((exe, args));
        self
    }

    pub fn with_idle_timeout(mut self, timeout: Duration) -> Self {
        self.inner_mut().idle_timeout = timeout;
        self
    }

    /// Sends a user message. The message is recorded first, so it is never
    /// lost; anything that stops it reaching the agent is shown inline.
    pub fn send(
        &self,
        chat_id: &str,
        text: &str,
        attachments: Vec<Attachment>,
        opts: SendOptions,
    ) -> Result<(), String> {
        let inner = &self.inner;
        inner.title_new_chat(chat_id, text);
        let user = |queued: bool| ChatEvent::UserMessage {
            text: text.to_string(),
            queued,
            attachments: attachments.clone(),
        };
        let proc = match self.process_for(chat_id, &opts) {
            Ok(p) => {
                // Reopening the chat offers the same model again.
                let _ = inner.store.set_choice(
                    chat_id,
                    opts.model.as_deref(),
                    opts.connection.as_deref(),
                );
                p
            }
            Err(message) => {
                // The message is still recorded, so it is never lost.
                inner.record(chat_id, vec![user(false)]);
                inner.fail_turn(chat_id, message);
                return Ok(());
            }
        };
        // Count the turn before the driver sees the message (a runtime can
        // start, and even finish, a queued turn from the reader thread), and
        // set Running in the same step as counting.
        {
            let _turns = proc.turns.lock().unwrap_or_else(|e| e.into_inner());
            if proc.abandoned.load(Ordering::SeqCst) {
                drop(_turns);
                inner.record(chat_id, vec![user(false)]);
                let message = if proc.session_missing.load(Ordering::SeqCst) {
                    SESSION_GONE.to_string()
                } else {
                    format!("{} stopped before it could start.", proc.label)
                };
                inner.fail_turn(chat_id, message);
                return Ok(());
            }
            let queued = proc.pending.fetch_add(1, Ordering::SeqCst) > 0;
            inner.record(chat_id, vec![user(queued)]);
            if !queued {
                inner.set_status(chat_id, ChatStatus::Running);
            }
        }
        *proc.last_activity.lock().unwrap() = Instant::now();
        let lines = proc.driver.lock().unwrap().user_message(text, &attachments);
        let lines = match lines {
            Ok(l) => l,
            Err(message) => {
                {
                    let _turns = proc.turns.lock().unwrap_or_else(|e| e.into_inner());
                    proc.finish_turn();
                }
                inner.fail_turn(chat_id, message);
                return Ok(());
            }
        };
        for line in &lines {
            if let Err(e) = proc.write_line(line) {
                // The process has ended: its exit handler fails the turn
                // (counted above) with the real reason.
                if proc.exited_within(TERM_GRACE) {
                    break;
                }
                proc.pending.store(0, Ordering::SeqCst);
                inner.fail_turn(chat_id, format!("Couldn't reach {}: {e}", proc.label));
                break;
            }
        }
        Ok(())
    }

    /// Sends `text` into the chat's running turn (the agent takes it mid-turn
    /// or right after) on the same process and model. With no process, it is
    /// an ordinary message on the chat's last model and connection.
    pub fn steer(&self, chat_id: &str, text: &str) -> Result<(), String> {
        let live = self.inner.procs.lock().unwrap().get(chat_id).cloned();
        let opts = match live {
            Some(p) if !p.closed.load(Ordering::SeqCst) => p.opts.clone(),
            _ => {
                let chat = self
                    .inner
                    .store
                    .get_chat(chat_id)
                    .map_err(|e| e.to_string())?;
                SendOptions {
                    model: chat.model,
                    connection: chat.connection,
                    ..SendOptions::default()
                }
            }
        };
        self.send(chat_id, text, Vec::new(), opts)
    }

    /// Interrupts the chat's running turn (the process stays up).
    pub fn stop(&self, chat_id: &str) -> Result<(), String> {
        let proc = self.inner.procs.lock().unwrap().get(chat_id).cloned();
        let Some(proc) = proc else { return Ok(()) };
        if !proc.busy() {
            return Ok(());
        }
        // A tool call waiting for the user would hold the turn open.
        self.inner
            .answer_waiting(|w| w.chat_id == chat_id, ACCESS_STOPPED);
        let fed = proc.driver.lock().unwrap().interrupt();
        // Messages still waiting to start end right away.
        if !fed.events.is_empty() {
            self.inner.handle(chat_id, &proc, fed.events);
        }
        for line in &fed.replies {
            proc.write_line(line).map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    /// Ends a chat's process (the chat or its app grouping is being deleted).
    pub fn close_chat(&self, chat_id: &str) {
        let proc = self.inner.procs.lock().unwrap().remove(chat_id);
        if let Some(p) = proc {
            self.inner.end(chat_id, &p);
        }
    }

    /// Ends a chat's process only if no turn is running, so the next message
    /// respawns it with the chat's current folders. Returns whether it was
    /// closed (or there was none).
    pub fn close_if_idle(&self, chat_id: &str) -> bool {
        let proc = {
            let mut procs = self.inner.procs.lock().unwrap();
            match procs.get(chat_id) {
                Some(p) if p.busy() => return false,
                Some(_) => procs.remove(chat_id),
                None => None,
            }
        };
        if let Some(p) = proc {
            self.inner.end(chat_id, &p);
        }
        true
    }

    /// Ends every chat process with no turn running, so each chat's next
    /// message starts fresh (e.g. to pick up new skills). Returns how many.
    pub fn close_idle_chats(&self) -> usize {
        let ids: Vec<String> = self.inner.procs.lock().unwrap().keys().cloned().collect();
        ids.iter().filter(|id| self.close_if_idle(id)).count()
    }

    /// The chat's launch changed (folders, the app's context): close an idle
    /// process now; a running one is replaced on the next message after its
    /// turn.
    pub fn refresh(&self, chat_id: &str) {
        if !self.close_if_idle(chat_id) {
            if let Some(p) = self.inner.procs.lock().unwrap().get(chat_id) {
                p.stale.store(true, Ordering::SeqCst);
            }
        }
    }

    /// Sets the chat's primary folder and added folders, and relaunches with
    /// them (see `refresh`). Returns the updated chat (also sent to the sink).
    pub fn set_folders(
        &self,
        chat_id: &str,
        primary: Option<&Path>,
        folders: &[PathBuf],
    ) -> Result<Chat, String> {
        let store = &self.inner.store;
        store
            .set_folders(chat_id, primary, folders)
            .map_err(|e| e.to_string())?;
        self.refresh(chat_id);
        let chat = store.get_chat(chat_id).map_err(|e| e.to_string())?;
        self.inner.sink.chat(&chat);
        Ok(chat)
    }

    /// Deletes a chat: ends its process, answers its waiting access requests,
    /// removes it with its events, then tells the app's hooks.
    pub fn delete_chat(&self, chat_id: &str) -> Result<(), String> {
        let chat = self
            .inner
            .store
            .get_chat(chat_id)
            .map_err(|e| e.to_string())?;
        self.inner
            .answer_waiting(|w| w.chat_id == chat_id, "The chat was deleted.");
        self.close_chat(chat_id);
        self.inner
            .store
            .delete_chat(chat_id)
            .map_err(|e| e.to_string())?;
        self.inner.hooks.chat_deleted(&chat);
        Ok(())
    }

    /// Ends every chat process (app exit), in parallel. A turn that was
    /// running ends as stopped, so no chat is left looking busy; waiting
    /// access requests are answered "denied".
    pub fn shutdown_all(&self) {
        let procs: Vec<_> = self.inner.procs.lock().unwrap().drain().collect();
        let handles: Vec<_> = procs
            .into_iter()
            .map(|(id, p)| {
                // Whether a turn is still open is decided after closing: an
                // agent may end its turn as its stdin closes. Wait (briefly)
                // for the reader to handle the last output first.
                let h = std::thread::spawn(move || {
                    p.close();
                    let deadline = Instant::now() + TERM_GRACE;
                    while !p.reader_done.load(Ordering::SeqCst) && Instant::now() < deadline {
                        std::thread::sleep(Duration::from_millis(10));
                    }
                    // Every turn still outstanding: the running one and
                    // follow-ups queued behind it (steered ones are counted
                    // off already).
                    p.pending.load(Ordering::SeqCst)
                });
                (id, h)
            })
            .collect();
        for (id, h) in handles {
            let outstanding = h.join().unwrap_or(0);
            if outstanding > 0 {
                self.inner
                    .record(&id, (0..outstanding).map(|_| stopped_turn()).collect());
                self.inner.set_status(&id, ChatStatus::Idle);
            }
        }
        self.inner.answer_waiting(|_| true, "The app closed.");
        if let Some(l) = self.inner.listener.lock().unwrap().take() {
            l.stop();
        }
    }

    /// Ends processes with no turn outstanding that have been idle longer
    /// than the timeout.
    pub fn reap_idle(&self) {
        let timeout = self.inner.idle_timeout;
        let idle: Vec<_> = {
            let mut procs = self.inner.procs.lock().unwrap();
            let ids: Vec<String> = procs
                .iter()
                .filter(|(_, p)| !p.busy() && p.last_activity.lock().unwrap().elapsed() >= timeout)
                .map(|(id, _)| id.clone())
                .collect();
            ids.into_iter()
                .filter_map(|id| procs.remove(&id).map(|p| (id, p)))
                .collect()
        };
        for (id, p) in idle {
            self.inner.end(&id, &p);
        }
    }

    /// Reaps idle processes every 30 s until the supervisor is dropped.
    pub fn spawn_reaper(&self) {
        let weak: Weak<Inner> = Arc::downgrade(&self.inner);
        std::thread::spawn(move || loop {
            std::thread::sleep(Duration::from_secs(30));
            let Some(inner) = weak.upgrade() else { return };
            Supervisor { inner }.reap_idle();
        });
    }

    pub fn child_pids(&self) -> Vec<u32> {
        self.inner
            .procs
            .lock()
            .unwrap()
            .values()
            .map(|p| p.pid)
            .collect()
    }

    // ---- Access requests ----

    /// The socket the access tool server asks on (started on first use).
    pub fn access_socket(&self) -> Result<PathBuf, String> {
        let mut listener = self.inner.listener.lock().unwrap();
        if let Some(l) = listener.as_ref() {
            return Ok(l.path.clone());
        }
        let weak = Arc::downgrade(&self.inner);
        let l = Listener::start(move |ask| match weak.upgrade() {
            Some(inner) => {
                Supervisor { inner }.request_access(&ask.chat_id, &ask.path, &ask.reason)
            }
            None => AccessReply::no("The app closed."),
        })
        .map_err(|e| format!("Couldn't open the access socket: {e}"))?;
        let path = l.path.clone();
        *listener = Some(l);
        Ok(path)
    }

    /// An agent asks for `path`. Answered at once when the chat already has
    /// it (or the request can't be shown); otherwise the sink shows a card
    /// and this blocks until `respond_access` (or shutdown) answers.
    pub fn request_access(&self, chat_id: &str, path: &str, reason: &str) -> AccessReply {
        let inner = &self.inner;
        // The card shows, and Allow grants, the real folder: a symlink can't
        // dress up a larger folder as a harmless-looking one.
        let access::Resolved {
            requested,
            canonical: path,
        } = match access::resolve(path) {
            Ok(r) => r,
            Err(e) => return AccessReply::no(e),
        };
        let Ok(chat) = inner.store.get_chat(chat_id) else {
            return AccessReply::no("This chat no longer exists.");
        };
        if let Ok(ctx) = inner.hooks.context(&chat) {
            let ctx = inner.merged(ctx, &chat);
            let mut have = vec![ctx.primary];
            have.extend(ctx.folders);
            if access::within(&path, &have) {
                return AccessReply {
                    allowed: true,
                    message: format!("{} is already available in this chat.", path.display()),
                };
            }
        }
        let request = AccessRequest {
            id: ulid::Ulid::new().to_string(),
            exists: path.is_dir(),
            requested,
            changed_from: None,
            path,
            reason: reason.trim().to_string(),
        };
        let (tx, rx) = mpsc::channel();
        inner.post_request(Waiting {
            chat_id: chat_id.to_string(),
            request,
            reply: tx,
        });
        rx.recv()
            .unwrap_or_else(|_| AccessReply::no("The app closed before the user answered."))
    }

    /// The user's answer to an access request. Allowing adds the folder to
    /// the chat (and relaunches an idle process with it); a folder that
    /// doesn't exist can't be allowed, and the request stays open. Allowing
    /// checks the folder again: when the name now leads somewhere else (a
    /// symlink changed), nothing is granted and the card is replaced by one
    /// for the new target.
    pub fn respond_access(
        &self,
        chat_id: &str,
        request_id: &str,
        allow: bool,
    ) -> Result<(), String> {
        let inner = &self.inner;
        let w = {
            let mut waiting = inner.waiting.lock().unwrap();
            match waiting.get(request_id) {
                Some(w) if w.chat_id == chat_id => {}
                _ => return Err("That access request is no longer open.".into()),
            }
            if allow && !waiting[request_id].request.path.is_dir() {
                return Err(FOLDER_MISSING.into());
            }
            // Taken out now: allowing can close the chat's idle process,
            // which denies whatever is still waiting.
            waiting.remove(request_id).expect("checked above")
        };
        let path = w.request.path.clone();
        if allow {
            let now = access::locate(&w.request.requested).canonical;
            if now != path {
                let message = format!(
                    "{} changed since it was asked for: it now leads to {}. Nothing was \
                     granted; check the new request.",
                    w.request.requested.display(),
                    now.display()
                );
                inner.sink.access_resolved(&w.chat_id, request_id);
                inner.post_request(Waiting {
                    request: AccessRequest {
                        id: ulid::Ulid::new().to_string(),
                        exists: now.is_dir(),
                        path: now,
                        changed_from: Some(path),
                        ..w.request
                    },
                    ..w
                });
                return Err(message);
            }
        }
        let reply = if allow {
            let added = inner
                .store
                .get_chat(chat_id)
                .map_err(|e| e.to_string())
                .and_then(|chat| {
                    let mut folders = chat.folders.clone();
                    if !folders.contains(&path) {
                        folders.push(path.clone());
                    }
                    self.set_folders(chat_id, chat.primary_folder.as_deref(), &folders)
                });
            if let Err(e) = added {
                // Still open: the user can try again or deny it.
                inner
                    .waiting
                    .lock()
                    .unwrap()
                    .insert(request_id.to_string(), w);
                return Err(e);
            }
            AccessReply {
                allowed: true,
                message: format!(
                    "The user allowed access to {}. It is added to this chat and becomes \
                     available from the user's next message: finish this turn and say so.",
                    path.display()
                ),
            }
        } else {
            AccessReply::no(format!("The user denied access to {}.", path.display()))
        };
        let _ = w.reply.send(reply);
        inner.sink.access_resolved(&w.chat_id, request_id);
        Ok(())
    }

    /// The chat's access requests still waiting for the user (e.g. to show
    /// their cards again after a reload).
    pub fn pending_access(&self, chat_id: &str) -> Vec<AccessRequest> {
        let mut out: Vec<AccessRequest> = self
            .inner
            .waiting
            .lock()
            .unwrap()
            .values()
            .filter(|w| w.chat_id == chat_id)
            .map(|w| w.request.clone())
            .collect();
        out.sort_by(|a, b| a.id.cmp(&b.id));
        out
    }

    /// The chat's live process, respawned when missing, when its model/mode
    /// changed between turns, or when its folders changed during a turn.
    /// Errors are user-facing explanations.
    fn process_for(&self, chat_id: &str, opts: &SendOptions) -> Result<Arc<Proc>, String> {
        let inner = &self.inner;
        let existing = inner.procs.lock().unwrap().get(chat_id).cloned();
        if let Some(p) = existing {
            let alive = !p.closed.load(Ordering::SeqCst);
            let current = p.opts == *opts && !p.stale.load(Ordering::SeqCst);
            if alive && (p.busy() || current) {
                return Ok(p);
            }
            inner.procs.lock().unwrap().remove(chat_id);
            inner.end(chat_id, &p);
        }
        let chat = inner.store.get_chat(chat_id).map_err(|e| e.to_string())?;
        let ctx = inner.hooks.context(&chat)?;
        let ctx = inner.merged(ctx, &chat);
        let primary = ctx.primary.clone();
        if !primary.is_dir() {
            return Err(format!(
                "Folder missing: {}. Move it back or choose another folder.",
                primary.display()
            ));
        }
        let path_env = inner
            .path_env
            .clone()
            .unwrap_or_else(voltron_env::login_path);
        // Tool servers as (name, command, args, env): the app's, then the
        // access tool.
        let mut servers: Vec<Server> = ctx
            .mcp_servers
            .iter()
            .filter_map(|(name, argv, env)| {
                let (command, args) = argv.split_first()?;
                Some((name.clone(), command.clone(), args.to_vec(), env.clone()))
            })
            .collect();
        if let Some((exe, args)) = &inner.mcp_command {
            if let Ok(socket) = self.access_socket() {
                let mut args = args.clone();
                if !args.iter().any(|a| a == crate::mcp::ARG) {
                    args.push(crate::mcp::ARG.to_string());
                }
                servers.push((
                    crate::mcp::SERVER_NAME.to_string(),
                    exe.display().to_string(),
                    args,
                    vec![
                        (
                            crate::mcp::ENV_SOCKET.to_string(),
                            socket.display().to_string(),
                        ),
                        (crate::mcp::ENV_CHAT.to_string(), chat.id.clone()),
                    ],
                ));
            }
        }
        // Every chat's standing instructions beyond AGENTS.md.
        let standing =
            (!ctx.standing_instructions.is_empty()).then(|| ctx.standing_instructions.join("\n\n"));
        // The app's default model is resolved by the UI into `opts`.
        let model = opts.model.clone();
        let connection = match &opts.connection {
            None => None,
            Some(id) => {
                let builtins = inner.hooks.builtin_connections();
                let c = connections::resolve(&*inner.store, &builtins, id)
                    .ok_or("That connection was removed. Pick another model.")?;
                match (c.style, chat.runtime == "codex") {
                    (ApiStyle::Anthropic, true) => {
                        return Err(format!(
                            "{} uses the Anthropic API, so it runs in Claude chats.",
                            c.name
                        ))
                    }
                    (ApiStyle::Openai, false) => {
                        return Err(format!(
                            "{} uses the OpenAI API, so it runs in OpenAI chats.",
                            c.name
                        ))
                    }
                    _ => {}
                }
                let key = inner.secrets.get(&c.id);
                if c.sign_in != connections::SignIn::None && key.is_none() {
                    return Err(format!(
                        "{} needs its API key. Add it in Settings › Models.",
                        c.name
                    ));
                }
                Some((c, key))
            }
        };
        let (mut command, driver, label): (Command, Box<dyn AgentDriver>, &'static str) =
            if chat.runtime == "codex" {
                let codex = match &inner.codex_path {
                    Some(p) => p.clone(),
                    None => crate::runtime::codex::launch::preflight(&path_env)?,
                };
                let mut cmd = Command::new(&codex);
                if let Some((c, _)) = &connection {
                    cmd.args(connections::codex_args(c, model.as_deref()));
                }
                for (name, command, args, env) in &servers {
                    let toml = |v: &str| serde_json::Value::from(v).to_string();
                    let args = args.iter().map(|a| toml(a)).collect::<Vec<_>>().join(", ");
                    let env = env
                        .iter()
                        .map(|(k, v)| format!("{k}={}", toml(v)))
                        .collect::<Vec<_>>()
                        .join(", ");
                    cmd.args([
                        "-c".to_string(),
                        format!("mcp_servers.{name}.command={}", toml(command)),
                        "-c".into(),
                        format!("mcp_servers.{name}.args=[{args}]"),
                        "-c".into(),
                        format!("mcp_servers.{name}.env={{{env}}}"),
                        // Codex runs with approvals "never": pre-approve the app's tools.
                        "-c".into(),
                        format!("mcp_servers.{name}.default_tools_approval_mode=\"approve\""),
                    ]);
                    // The access tool waits for the user, who may take a
                    // while; Codex's default (60 s) would time it out.
                    if name == crate::mcp::SERVER_NAME {
                        cmd.args([
                            "-c".to_string(),
                            format!(
                                "mcp_servers.{name}.tool_timeout_sec={}",
                                crate::mcp::TOOL_TIMEOUT_SECS
                            ),
                        ]);
                    }
                }
                cmd.arg("app-server");
                let folders: Vec<(PathBuf, bool)> = std::iter::once(&ctx.primary)
                    .chain(&ctx.folders)
                    .map(|p| (p.clone(), ctx.read_only.contains(p)))
                    .collect();
                let agents_md = inner
                    .agents_config
                    .as_ref()
                    .and_then(|(agents_root, _, _)| codex_agents_md(agents_root));
                let mut start = crate::runtime::codex::launch::codex_start(
                    &folders,
                    chat.runtime_session_id.clone(),
                    model.clone(),
                    opts.mode,
                    agents_md,
                );
                if let Some(text) = &standing {
                    start.developer_instructions =
                        Some(match start.developer_instructions.take() {
                            Some(d) => format!("{d}\n\n{text}"),
                            None => text.clone(),
                        });
                }
                (cmd, Box::new(CodexDriver::new(start)), "Codex")
            } else {
                let claude = match &inner.claude_path {
                    Some(p) => p.clone(),
                    None => launch::preflight(&path_env)?,
                };
                // The session id is saved only once Claude Code reports the
                // session (SessionStarted), so a failed start never leaves a
                // dead --resume.
                let session = match chat.runtime_session_id {
                    Some(id) => SessionMode::Resume(id),
                    None => SessionMode::New(uuid::Uuid::new_v4().to_string()),
                };
                let mut spec = LaunchSpec {
                    primary: primary.clone(),
                    extra_dirs: ctx.folders.clone(),
                    read_only: ctx.read_only.clone(),
                    session,
                    model: model.clone(),
                    mode: opts.mode,
                    plugin_dirs: Vec::new(),
                    system_prompt_file: None,
                    append_system_prompt: standing.clone(),
                    mcp_config: (!servers.is_empty()).then(|| {
                        let all: serde_json::Map<String, serde_json::Value> = servers
                        .iter()
                        .map(|(name, command, args, env)| {
                            let env: serde_json::Map<String, serde_json::Value> = env
                                .iter()
                                .map(|(k, v)| (k.clone(), serde_json::Value::from(v.clone())))
                                .collect();
                            (
                                name.clone(),
                                serde_json::json!({"command": command, "args": args, "env": env}),
                            )
                        })
                        .collect();
                        serde_json::json!({ "mcpServers": all }).to_string()
                    }),
                    allowed_tools: servers
                        .iter()
                        .map(|(name, ..)| format!("mcp__{name}"))
                        .collect(),
                };
                if let Some((agents_root, claude_root, out)) = &inner.agents_config {
                    // Rebuilt for every new process, so new skills are picked up.
                    let cfg = crate::agents_config::scan(agents_root, claude_root);
                    if let Ok(Some(dir)) = crate::agents_config::build_plugin(&cfg, out) {
                        spec.plugin_dirs.push(dir);
                    }
                    if let Some(md) = cfg.agents_md.filter(|m| !m.imported) {
                        spec.system_prompt_file = Some(md.path);
                    }
                }
                let mut cmd = Command::new(&claude);
                cmd.args(launch::claude_args(&spec));
                (cmd, Box::new(ClaudeDriver::new()), "Claude Code")
            };
        // A connection's variables go after the base and app env, so they win.
        let connection_env = match &connection {
            None => Vec::new(),
            Some((c, key)) if chat.runtime == "codex" => connections::codex_env(c, key.as_deref()),
            Some((c, key)) => connections::claude_env(c, key.as_deref(), model.as_deref()),
        };
        let mut child = command
            .current_dir(&primary)
            .env("PATH", &path_env)
            .envs(inner.env.iter().map(|(k, v)| (k.as_str(), v.as_str())))
            .envs(ctx.env.iter().map(|(k, v)| (k.as_str(), v.as_str())))
            .envs(connection_env.iter().map(|(k, v)| (k.as_str(), v.as_str())))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            // Its own process group, so quitting can end everything it started.
            .process_group(0)
            .spawn()
            .map_err(|e| format!("Couldn't start {label}: {e}"))?;
        let stdout = child.stdout.take().ok_or("no stdout")?;
        let stderr = child.stderr.take().ok_or("no stderr")?;
        let stdin = child.stdin.take();
        let proc = Arc::new(Proc {
            pid: child.id(),
            child: Mutex::new(child),
            stdin: Mutex::new(stdin),
            driver: Mutex::new(driver),
            label,
            pending: AtomicUsize::new(0),
            closed: AtomicBool::new(false),
            stale: AtomicBool::new(false),
            reader_done: AtomicBool::new(false),
            session_missing: AtomicBool::new(false),
            ended: AtomicBool::new(false),
            abandoned: AtomicBool::new(false),
            turns: Mutex::new(()),
            last_activity: Mutex::new(Instant::now()),
            opts: opts.clone(),
        });
        // Registered only once it accepted its startup lines; a process that
        // didn't is ended, never reused.
        let start = proc.driver.lock().unwrap().start();
        for line in &start {
            if let Err(e) = proc.write_line(line) {
                proc.close();
                return Err(format!("Couldn't reach {label}: {e}"));
            }
        }
        inner
            .procs
            .lock()
            .unwrap()
            .insert(chat_id.to_string(), proc.clone());

        // Stderr is read in chunks into a bounded buffer, so text written
        // before an exit is captured even if the pipe never reaches EOF.
        let stderr_tail = Arc::new(Mutex::new(Vec::<u8>::new()));
        {
            let buf = stderr_tail.clone();
            let mut stderr = stderr;
            std::thread::spawn(move || {
                let mut chunk = [0u8; 4096];
                while let Ok(n) = stderr.read(&mut chunk) {
                    if n == 0 {
                        break;
                    }
                    let mut b = buf.lock().unwrap();
                    b.extend_from_slice(&chunk[..n]);
                    let excess = b.len().saturating_sub(STDERR_TAIL);
                    b.drain(..excess);
                }
            });
        }
        {
            let inner = self.inner.clone();
            let proc = proc.clone();
            let chat_id = chat_id.to_string();
            let tail = stderr_tail.clone();
            std::thread::spawn(move || {
                inner.read_loop(&chat_id, &proc, stdout);
                proc.reader_done.store(true, Ordering::SeqCst);
                inner.on_exit(&chat_id, &proc, &tail);
            });
        }
        {
            // On macOS a process spawned at the same moment can inherit a
            // copy of our pipe, so EOF may never come. Watch for the exit
            // itself too, then let the reader drain what is buffered.
            let inner = self.inner.clone();
            let proc = proc.clone();
            let chat_id = chat_id.to_string();
            std::thread::spawn(move || loop {
                std::thread::sleep(Duration::from_millis(100));
                if proc.ended.load(Ordering::SeqCst) {
                    return;
                }
                let exited = proc
                    .child
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .try_wait()
                    .map(|s| s.is_some())
                    .unwrap_or(true);
                if exited {
                    std::thread::sleep(Duration::from_millis(300));
                    inner.on_exit(&chat_id, &proc, &stderr_tail);
                    return;
                }
            });
        }
        Ok(proc)
    }
}

impl Inner {
    fn read_loop(&self, chat_id: &str, proc: &Arc<Proc>, stdout: std::process::ChildStdout) {
        for line in BufReader::new(stdout).lines() {
            let Ok(line) = line else { break };
            if proc.ended.load(Ordering::SeqCst) {
                break;
            }
            let fed = proc.driver.lock().unwrap().feed(&line);
            if !fed.events.is_empty() {
                self.handle(chat_id, proc, fed.events);
            }
            for reply in &fed.replies {
                let _ = proc.write_line(reply);
            }
        }
    }

    /// The process ended (seen by the reader at EOF or by the exit watcher,
    /// whichever comes first; handled once). If a turn was outstanding and
    /// the app didn't end it on purpose, fail the turn with the exit reason.
    /// A saved session the runtime no longer has is cleared, so the next
    /// message starts a new one (the history stays).
    fn on_exit(&self, chat_id: &str, proc: &Arc<Proc>, stderr_tail: &Mutex<Vec<u8>>) {
        if proc.ended.swap(true, Ordering::SeqCst) {
            return;
        }
        // Poll (don't block holding the child lock) so `close()` can still
        // signal it.
        let mut status = None;
        let deadline = Instant::now() + EXIT_GRACE + TERM_GRACE + Duration::from_secs(1);
        while Instant::now() < deadline {
            let polled = proc
                .child
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .try_wait();
            match polled {
                Ok(Some(s)) => {
                    status = Some(s);
                    break;
                }
                Ok(None) => std::thread::sleep(Duration::from_millis(20)),
                Err(_) => break,
            }
        }
        {
            let mut procs = self.procs.lock().unwrap();
            if procs.get(chat_id).is_some_and(|p| Arc::ptr_eq(p, proc)) {
                procs.remove(chat_id);
            }
        }
        // An agent that died on its own may leave children behind (MCP
        // servers, a dev server); end its process group, as `close` does.
        if status.is_some() {
            signal_group(proc.pid, "TERM");
        }
        // Ended on its own (a crash): its tool calls can't be answered. (A
        // process the app closed had its requests answered then.)
        if !proc.closed.load(Ordering::SeqCst) {
            self.answer_waiting(|w| w.chat_id == chat_id, ACCESS_AGENT_ENDED);
        }
        let mut tail = String::new();
        if !proc.closed.load(Ordering::SeqCst) {
            // Let the stderr reader catch up with what was written before exit.
            std::thread::sleep(Duration::from_millis(150));
            tail = String::from_utf8_lossy(&stderr_tail.lock().unwrap())
                .trim()
                .to_string();
            if tail.contains(CLAUDE_SESSION_MISSING) {
                proc.session_missing.store(true, Ordering::SeqCst);
                let _ = self.store.set_session(chat_id, None);
            }
        }
        {
            // Decided under the turn lock, so a send either counted its turn
            // already (and is failed below) or sees `abandoned` and fails.
            let _turns = proc.turns.lock().unwrap_or_else(|e| e.into_inner());
            if proc.closed.load(Ordering::SeqCst) || !proc.busy() {
                proc.abandoned.store(true, Ordering::SeqCst);
                return;
            }
        }
        let code = status
            .and_then(|s| s.code())
            .map(|c| format!("code {c}"))
            .unwrap_or_else(|| "a signal".into());
        let reason = if proc.session_missing.load(Ordering::SeqCst) {
            SESSION_GONE.to_string()
        } else if tail.is_empty() {
            format!("{} exited with {code}.", proc.label)
        } else {
            format!("{} exited with {code}: {tail}", proc.label)
        };
        let mut events = proc.driver.lock().unwrap().finish_abnormally(&reason);
        // Every outstanding turn ends, queued follow-ups too (a driver
        // closes only the turns it knows about).
        let outstanding = proc.pending.load(Ordering::SeqCst);
        let closed = events
            .iter()
            .filter(|e| {
                matches!(
                    e,
                    ChatEvent::TurnFinished { .. } | ChatEvent::MessageSteered
                )
            })
            .count();
        events.extend((closed..outstanding).map(|_| empty_turn_end(false)));
        proc.pending.store(0, Ordering::SeqCst);
        self.handle(chat_id, proc, events);
        self.set_status(chat_id, ChatStatus::Error);
    }

    fn handle(&self, chat_id: &str, proc: &Proc, events: Vec<ChatEvent>) {
        let mut errored = false;
        let mut turns_done = 0;
        for e in &events {
            match e {
                ChatEvent::SessionStarted {
                    runtime_session_id, ..
                } if !runtime_session_id.is_empty() => {
                    let _ = self.store.set_session(chat_id, Some(runtime_session_id));
                }
                // Codex couldn't start or resume its thread: this process can't
                // go on, so the next send replaces it. Only a thread Codex
                // says is gone is forgotten; otherwise the next process
                // resumes the same conversation.
                ChatEvent::RuntimeError { message, .. } if thread_failure(message).is_some() => {
                    if thread_failure(message) == Some(ThreadFailure::Missing) {
                        let _ = self.store.set_session(chat_id, None);
                    }
                    proc.stale.store(true, Ordering::SeqCst);
                    errored = true;
                }
                ChatEvent::RuntimeError { .. } => errored = true,
                ChatEvent::TurnFinished { .. } => turns_done += 1,
                // A queued message joined the running turn: no turn of its own.
                ChatEvent::MessageSteered => turns_done += 1,
                _ => {}
            }
        }
        self.record(chat_id, events);
        if turns_done == 0 && !errored {
            return;
        }
        *proc.last_activity.lock().unwrap() = Instant::now();
        let _turns = proc.turns.lock().unwrap_or_else(|e| e.into_inner());
        let mut remaining = proc.pending.load(Ordering::SeqCst);
        for _ in 0..turns_done {
            remaining = proc.finish_turn();
        }
        if errored {
            self.set_status(chat_id, ChatStatus::Error);
        } else if remaining == 0 {
            self.set_status(chat_id, ChatStatus::Idle);
        }
        // A request can't outlive the turn whose tool call made it.
        if remaining == 0 {
            self.answer_waiting(|w| w.chat_id == chat_id, ACCESS_TURN_ENDED);
        }
    }

    /// The app ends a chat's process (close, reap, respawn): its waiting
    /// access requests are denied, since nothing will read the answer.
    fn end(&self, chat_id: &str, proc: &Proc) {
        proc.close();
        self.answer_waiting(|w| w.chat_id == chat_id, ACCESS_AGENT_ENDED);
    }

    /// The message couldn't reach the agent: show why, and end the turn.
    fn fail_turn(&self, chat_id: &str, message: String) {
        self.record(
            chat_id,
            vec![
                ChatEvent::RuntimeError {
                    message,
                    retryable: true,
                },
                empty_turn_end(false),
            ],
        );
        self.set_status(chat_id, ChatStatus::Error);
    }

    /// The app's context with the chat's own added folders (deduplicated,
    /// never the primary again).
    fn merged(&self, mut ctx: ChatContext, chat: &Chat) -> ChatContext {
        let mut folders: Vec<PathBuf> = Vec::new();
        for f in ctx.folders.iter().chain(&chat.folders) {
            if *f != ctx.primary && !folders.contains(f) {
                folders.push(f.clone());
            }
        }
        ctx.folders = folders;
        ctx
    }

    /// Holds a request for the user's answer and shows its card.
    fn post_request(&self, w: Waiting) {
        let (chat_id, request) = (w.chat_id.clone(), w.request.clone());
        self.waiting.lock().unwrap().insert(request.id.clone(), w);
        self.sink.access(&chat_id, &request);
    }

    /// Answers (and forgets) the waiting access requests `which` picks, as
    /// denied with `why`.
    fn answer_waiting(&self, which: impl Fn(&Waiting) -> bool, why: &str) {
        let answered: Vec<Waiting> = {
            let mut waiting = self.waiting.lock().unwrap();
            let ids: Vec<String> = waiting
                .iter()
                .filter(|(_, w)| which(w))
                .map(|(id, _)| id.clone())
                .collect();
            ids.iter().filter_map(|id| waiting.remove(id)).collect()
        };
        for w in answered {
            let _ = w.reply.send(AccessReply::no(format!(
                "{} Access to {} wasn't granted.",
                why,
                w.request.path.display()
            )));
            self.sink.access_resolved(&w.chat_id, &w.request.id);
        }
    }

    /// Stores non-delta events (in order) and passes every event to the sink.
    /// Deltas are delivered with seq 0: shown live, never stored. An event
    /// the store can't save is still shown live (seq 0, no durable seq) and
    /// the app's hooks hear the store error. A live-only notice that history
    /// isn't being saved goes out once per failure streak: again only after
    /// a save has succeeded. (The UI adds the notice beside a turn's own
    /// error rather than replacing it.)
    fn record(&self, chat_id: &str, events: Vec<ChatEvent>) {
        for event in events {
            let seq = if event.is_delta() {
                0
            } else {
                match self
                    .store
                    .append_events(chat_id, std::slice::from_ref(&event))
                {
                    Ok(seq) => {
                        self.unsaved.lock().unwrap().remove(chat_id);
                        seq
                    }
                    Err(e) => {
                        let first = self.unsaved.lock().unwrap().insert(chat_id.to_string());
                        if first {
                            let e = e.to_string();
                            self.hooks.history_not_saved(chat_id, &e);
                            let notice = StoredEvent {
                                seq: 0,
                                at: String::new(),
                                event: ChatEvent::RuntimeError {
                                    message: format!("{HISTORY_NOT_SAVED}: {e}"),
                                    retryable: false,
                                },
                            };
                            self.sink.event(chat_id, &notice);
                        }
                        0
                    }
                }
            };
            let stored = StoredEvent {
                seq,
                at: String::new(),
                event,
            };
            self.sink.event(chat_id, &stored);
        }
    }

    /// Names a chat after its first message (chats start as "New chat").
    fn title_new_chat(&self, chat_id: &str, text: &str) {
        let Ok(chat) = self.store.get_chat(chat_id) else {
            return;
        };
        if chat.title != NEW_CHAT_TITLE {
            return;
        }
        if let Some(title) = title_from(text) {
            let _ = self.store.rename_chat(chat_id, &title);
        }
    }

    fn set_status(&self, chat_id: &str, status: ChatStatus) {
        if self.store.set_status(chat_id, status).is_ok() {
            if let Ok(chat) = self.store.get_chat(chat_id) {
                self.sink.chat(&chat);
            }
        }
    }
}

/// A tool server to launch: (name, command, args, env).
type Server = (String, String, Vec<String>, Vec<(String, String)>);

/// A turn end with no usage (a failed or stopped turn).
fn empty_turn_end(stopped: bool) -> ChatEvent {
    ChatEvent::TurnFinished {
        input_tokens: 0,
        output_tokens: 0,
        context_window: 0,
        cost_usd: 0.0,
        stopped,
        request_input_tokens: 0,
        cache_read_tokens: 0,
        cache_write_tokens: 0,
    }
}

fn stopped_turn() -> ChatEvent {
    empty_turn_end(true)
}

/// ~/.agents/AGENTS.md for Codex, unless Codex already reads the same file
/// as its global ~/.codex/AGENTS.md.
fn codex_agents_md(agents_root: &std::path::Path) -> Option<String> {
    let md = agents_root.join("AGENTS.md");
    let text = std::fs::read_to_string(&md).ok()?;
    let codex_md = std::env::var_os("CODEX_HOME")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".codex")))
        .map(|d| d.join("AGENTS.md"));
    let same = codex_md
        .and_then(|c| c.canonicalize().ok())
        .is_some_and(|c| md.canonicalize().is_ok_and(|m| m == c));
    (!same).then_some(text)
}

/// A chat title from the first message: its first line, at most 60 chars.
/// `None` when the message has no text (an image only).
pub fn title_from(text: &str) -> Option<String> {
    let line = text.lines().map(str::trim).find(|l| !l.is_empty())?;
    if line.chars().count() <= 60 {
        return Some(line.to_string());
    }
    let cut: String = line.chars().take(59).collect();
    Some(format!("{}…", cut.trim_end()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn title_is_the_first_line() {
        assert_eq!(
            title_from("  Fix login\nmore").as_deref(),
            Some("Fix login")
        );
    }

    #[test]
    fn long_titles_are_cut_to_60_with_an_ellipsis() {
        let t = title_from(&"a".repeat(200)).unwrap();
        assert_eq!(t.chars().count(), 60);
        assert!(t.ends_with('…'));
    }

    #[test]
    fn blank_text_gives_no_title() {
        assert_eq!(title_from("   \n  "), None);
    }
}
