//! Shared harness for the supervisor and access tests: a collecting sink, a
//! test hook that hands out a temporary folder, and a chat driven by the fake
//! `claude` / `codex` scripts.
#![allow(dead_code)]

use std::path::PathBuf;
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use tauri_plugin_voltron_chat::connections::Connection;
use tauri_plugin_voltron_chat::events::ChatEvent;
use tauri_plugin_voltron_chat::hooks::{ChatContext, ChatHooks};
use tauri_plugin_voltron_chat::secrets::MemorySecrets;
use tauri_plugin_voltron_chat::store::{Chat, ChatStatus, ChatStore, StoredEvent};
use tauri_plugin_voltron_chat::supervisor::{AccessRequest, SendOptions, Sink, Supervisor};

#[derive(Default)]
pub struct Collector {
    pub events: Mutex<Vec<(String, StoredEvent)>>,
    pub chats: Mutex<Vec<Chat>>,
    pub access: Mutex<Vec<(String, AccessRequest)>>,
    /// (chat id, request id) of each access request that was answered.
    pub resolved: Mutex<Vec<(String, String)>>,
    pub cv: Condvar,
    /// Delay recording user messages (widens send()'s race windows).
    pub slow_user_messages: std::sync::atomic::AtomicBool,
}

impl Sink for Collector {
    fn event(&self, chat_id: &str, event: &StoredEvent) {
        if matches!(event.event, ChatEvent::UserMessage { .. })
            && self
                .slow_user_messages
                .load(std::sync::atomic::Ordering::SeqCst)
        {
            std::thread::sleep(Duration::from_millis(150));
        }
        self.events
            .lock()
            .unwrap()
            .push((chat_id.into(), event.clone()));
        self.cv.notify_all();
    }
    fn chat(&self, chat: &Chat) {
        self.chats.lock().unwrap().push(chat.clone());
        self.cv.notify_all();
    }
    fn access(&self, chat_id: &str, request: &AccessRequest) {
        self.access
            .lock()
            .unwrap()
            .push((chat_id.into(), request.clone()));
        self.cv.notify_all();
    }
    fn access_resolved(&self, chat_id: &str, request_id: &str) {
        self.resolved
            .lock()
            .unwrap()
            .push((chat_id.into(), request_id.into()));
        self.cv.notify_all();
    }
}

impl Collector {
    pub fn wait_for(&self, what: &str, pred: impl Fn(&[(String, StoredEvent)]) -> bool) {
        let deadline = Instant::now() + Duration::from_secs(10);
        let mut events = self.events.lock().unwrap();
        while !pred(&events) {
            let left = deadline.saturating_duration_since(Instant::now());
            assert!(!left.is_zero(), "timed out waiting for {what}: {events:#?}");
            events = self.cv.wait_timeout(events, left).unwrap().0;
        }
    }

    pub fn kinds(&self) -> Vec<String> {
        self.events
            .lock()
            .unwrap()
            .iter()
            .map(|(_, e)| {
                serde_json::to_value(&e.event).unwrap()["type"]
                    .as_str()
                    .unwrap()
                    .to_string()
            })
            .collect()
    }

    /// Waits for the `n`th access card and returns it.
    pub fn wait_access(&self, n: usize) -> (String, AccessRequest) {
        let deadline = Instant::now() + Duration::from_secs(10);
        loop {
            if let Some(a) = self.access.lock().unwrap().get(n - 1) {
                return a.clone();
            }
            assert!(Instant::now() < deadline, "no access request {n}");
            std::thread::sleep(Duration::from_millis(10));
        }
    }
}

/// The app's hook in tests: a fixed context (the chat's temporary folder),
/// changeable per test, and a record of deleted chats.
#[derive(Default)]
pub struct TestHooks {
    pub ctx: Mutex<ChatContext>,
    /// When set, `context` fails with this message.
    pub fail: Mutex<Option<String>>,
    pub deleted: Mutex<Vec<String>>,
    /// The app's built-in connections.
    pub builtins: Mutex<Vec<Connection>>,
    /// `(chat id, error)` for each event the store couldn't save.
    pub unsaved: Mutex<Vec<(String, String)>>,
}

impl ChatHooks for TestHooks {
    fn context(&self, _chat: &Chat) -> Result<ChatContext, String> {
        if let Some(e) = self.fail.lock().unwrap().clone() {
            return Err(e);
        }
        Ok(self.ctx.lock().unwrap().clone())
    }
    fn chat_deleted(&self, chat: &Chat) {
        self.deleted.lock().unwrap().push(chat.id.clone());
    }
    fn builtin_connections(&self) -> Vec<Connection> {
        self.builtins.lock().unwrap().clone()
    }
    fn history_not_saved(&self, chat_id: &str, error: &str) {
        self.unsaved
            .lock()
            .unwrap()
            .push((chat_id.into(), error.into()));
    }
}

pub fn turns(events: &[(String, StoredEvent)]) -> usize {
    events
        .iter()
        .filter(|(_, e)| matches!(e.event, ChatEvent::TurnFinished { .. }))
        .count()
}

pub fn manifest() -> &'static str {
    env!("CARGO_MANIFEST_DIR")
}

pub struct Env {
    pub dir: tempfile::TempDir,
    pub ws: PathBuf,
    pub store: Arc<ChatStore>,
    pub sink: Arc<Collector>,
    pub hooks: Arc<TestHooks>,
    pub sup: Supervisor,
    pub chat: Chat,
    pub secrets: Arc<MemorySecrets>,
}

impl Drop for Env {
    /// No test leaves an agent (or anything it started) running.
    fn drop(&mut self) {
        self.sup.shutdown_all();
    }
}

impl Env {
    pub fn new(mode: &str, fixture: &str) -> Env {
        Self::with_idle(mode, fixture, Duration::from_secs(600))
    }

    pub fn with_idle(mode: &str, fixture: &str, idle: Duration) -> Env {
        let dir = tempfile::tempdir().unwrap();
        let ws = dir.path().join("ws");
        std::fs::create_dir_all(&ws).unwrap();
        let store = Arc::new(ChatStore::open(&dir.path().join("chats.sqlite")).unwrap());
        // The chat stores no folder: the hook supplies it.
        let chat = store
            .create_chat("scope-1", "claude-code", None, &[])
            .unwrap();
        let hooks = Arc::new(TestHooks::default());
        hooks.ctx.lock().unwrap().primary = ws.clone();
        let sink = Arc::new(Collector::default());
        let secrets = Arc::new(MemorySecrets::default());
        let sup = Supervisor::new(store.clone(), sink.clone(), hooks.clone())
            .with_claude_path(PathBuf::from(format!(
                "{}/tests/fake-claude.sh",
                manifest()
            )))
            .with_env(Self::claude_env(dir.path(), mode, fixture))
            .with_secrets(secrets.clone())
            .with_idle_timeout(idle);
        Env {
            dir,
            ws,
            store,
            sink,
            hooks,
            sup,
            chat,
            secrets,
        }
    }

    pub fn claude_env(d: &std::path::Path, mode: &str, fixture: &str) -> Vec<(String, String)> {
        vec![
            ("FAKE_MODE".to_string(), mode.to_string()),
            (
                "FAKE_FIXTURE".to_string(),
                format!("{}/tests/fixtures/claude/{fixture}", manifest()),
            ),
            (
                "FAKE_ARGS".to_string(),
                d.join("args.log").display().to_string(),
            ),
            (
                "FAKE_STDIN".to_string(),
                d.join("stdin.log").display().to_string(),
            ),
            (
                "FAKE_BGPID".to_string(),
                d.join("bg.pid").display().to_string(),
            ),
            (
                "FAKE_ENV".to_string(),
                d.join("env.log").display().to_string(),
            ),
        ]
    }

    pub fn codex_env(d: &std::path::Path, mode: &str) -> Vec<(String, String)> {
        vec![
            ("FAKE_MODE".into(), mode.into()),
            (
                "FAKE_CODEX_FIXTURE".into(),
                format!("{}/tests/fixtures/codex/edit-and-run.jsonl", manifest()),
            ),
            ("FAKE_ARGS".into(), d.join("args.log").display().to_string()),
            (
                "FAKE_STDIN".into(),
                d.join("stdin.log").display().to_string(),
            ),
            ("FAKE_BGPID".into(), d.join("bg.pid").display().to_string()),
            ("FAKE_ENV".into(), d.join("env.log").display().to_string()),
        ]
    }

    /// A new supervisor on this env's store, sink and hooks.
    pub fn supervisor(&self) -> Supervisor {
        Supervisor::new(self.store.clone(), self.sink.clone(), self.hooks.clone())
    }

    pub fn file(&self, name: &str) -> String {
        std::fs::read_to_string(self.dir.path().join(name)).unwrap_or_default()
    }

    /// A Codex chat driven by `fake-codex.py` replaying a Codex fixture.
    pub fn codex(mode: &str) -> Env {
        let mut env = Self::new(mode, "simple_read.jsonl");
        env.store.set_runtime(&env.chat.id, "codex").unwrap();
        let sup = env
            .supervisor()
            .with_codex_path(PathBuf::from(format!("{}/tests/fake-codex.py", manifest())))
            .with_env(Self::codex_env(env.dir.path(), mode))
            .with_secrets(env.secrets.clone());
        env.sup.shutdown_all();
        env.sup = sup;
        env
    }

    pub fn send(&self, text: &str) {
        self.sup
            .send(&self.chat.id, text, vec![], SendOptions::default())
            .unwrap();
    }

    pub fn events(&self) -> Vec<StoredEvent> {
        self.store.events_after(&self.chat.id, 0).unwrap()
    }

    pub fn status(&self) -> ChatStatus {
        self.store.get_chat(&self.chat.id).unwrap().status
    }

    pub fn wait_status(&self, status: ChatStatus) {
        let deadline = Instant::now() + Duration::from_secs(5);
        while self.status() != status {
            assert!(Instant::now() < deadline, "status never became {status:?}");
            std::thread::sleep(Duration::from_millis(10));
        }
    }

    /// Waits until the fake agent has been launched `n` times.
    pub fn wait_spawns(&self, n: usize) {
        let deadline = Instant::now() + Duration::from_secs(5);
        while self.file("args.log").lines().count() < n {
            assert!(
                Instant::now() < deadline,
                "only {} spawns",
                self.file("args.log").lines().count()
            );
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    pub fn wait_step(&self) {
        self.sink.wait_for("step start", |e| {
            e.iter()
                .any(|(_, x)| matches!(x.event, ChatEvent::StepStarted { .. }))
        });
    }
}

pub fn alive(pid: u32) -> bool {
    std::thread::sleep(Duration::from_millis(100));
    std::process::Command::new("kill")
        .args(["-0", &pid.to_string()])
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}
