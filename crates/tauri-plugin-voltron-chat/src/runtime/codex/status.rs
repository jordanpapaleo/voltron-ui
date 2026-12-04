//! Is the Codex CLI installed and signed in, and which OpenAI models does the
//! account have? Shown in Settings › Models and the composer's model picker.
//! Asks a short-lived `codex app-server`; never reads Codex's auth files.

use std::io::{BufRead, BufReader, Write};
use std::os::unix::process::CommandExt;
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::{json, Value};

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeModel {
    pub id: String,
    pub label: String,
    pub is_default: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CodexStatus {
    pub installed: bool,
    pub version: Option<String>,
    pub signed_in: bool,
    /// ChatGPT plan ("plus", "pro", …) or "API key". Never the email.
    pub plan: Option<String>,
    pub models: Vec<RuntimeModel>,
}

const TIMEOUT: Duration = Duration::from_secs(10);
const LOGIN_TIMEOUT: Duration = Duration::from_secs(600);

fn command(bin: &Path, envs: &[(String, String)]) -> Command {
    let mut cmd = Command::new(bin);
    cmd.envs(envs.iter().map(|(k, v)| (k.as_str(), v.as_str())))
        .process_group(0);
    cmd
}

fn kill_group(pid: u32) {
    let _ = Command::new("/bin/kill")
        .args(["-KILL", &format!("-{pid}")])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
}

/// `codex` on the login PATH.
pub fn check(path_env: &str) -> CodexStatus {
    match voltron_env::which("codex", path_env) {
        Some(bin) => check_with(&bin, &[("PATH".into(), path_env.into())], TIMEOUT),
        None => CodexStatus::default(),
    }
}

pub fn check_with(bin: &Path, envs: &[(String, String)], timeout: Duration) -> CodexStatus {
    let mut status = CodexStatus {
        installed: true,
        ..Default::default()
    };
    let Ok(mut child) = command(bin, envs)
        .arg("app-server")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
    else {
        return status;
    };
    let pid = child.id();
    let (tx, rx) = mpsc::channel::<Value>();
    if let Some(stdout) = child.stdout.take() {
        std::thread::spawn(move || {
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                if let Ok(v) = serde_json::from_str::<Value>(&line) {
                    if tx.send(v).is_err() {
                        return;
                    }
                }
            }
        });
    }
    let deadline = Instant::now() + timeout;
    let mut stdin = child.stdin.take();
    if let Some(init) = ask_once(
        &mut stdin,
        &rx,
        deadline,
        1,
        "initialize",
        json!({ "clientInfo": { "name": "forge", "version": env!("CARGO_PKG_VERSION") } }),
    ) {
        status.version = init["userAgent"]
            .as_str()
            .and_then(|ua| ua.split_whitespace().next())
            .and_then(|first| first.split('/').nth(1))
            .map(String::from);
        if let Some(s) = stdin.as_mut() {
            let _ = writeln!(
                s,
                "{}",
                json!({ "jsonrpc": "2.0", "method": "initialized" })
            );
        }
        if let Some(acct) = ask_once(
            &mut stdin,
            &rx,
            deadline,
            2,
            "account/read",
            json!({ "refreshToken": false }),
        ) {
            let a = &acct["account"];
            status.signed_in = a.is_object();
            status.plan = match a["type"].as_str() {
                Some("chatgpt") => a["planType"].as_str().map(String::from),
                Some("apiKey") => Some("API key".into()),
                Some(other) => Some(other.into()),
                None => None,
            };
        }
        if status.signed_in {
            if let Some(list) = ask_once(&mut stdin, &rx, deadline, 3, "model/list", json!({})) {
                status.models = list["data"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter(|m| !m["hidden"].as_bool().unwrap_or(false))
                    .filter_map(|m| {
                        Some(RuntimeModel {
                            id: m["id"].as_str()?.to_string(),
                            label: m["displayName"].as_str().or(m["id"].as_str())?.to_string(),
                            is_default: m["isDefault"].as_bool().unwrap_or(false),
                        })
                    })
                    .collect();
            }
        }
    }
    drop(stdin);
    kill_group(pid);
    let _ = child.kill();
    let _ = child.wait();
    status
}

/// Sends one request and waits (until `deadline`) for its result.
fn ask_once(
    stdin: &mut Option<std::process::ChildStdin>,
    rx: &mpsc::Receiver<Value>,
    deadline: Instant,
    id: u64,
    method: &str,
    params: Value,
) -> Option<Value> {
    let line = json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params });
    writeln!(stdin.as_mut()?, "{line}").ok()?;
    loop {
        let left = deadline.checked_duration_since(Instant::now())?;
        let v = rx.recv_timeout(left).ok()?;
        if v["id"] == id && v.get("method").is_none() {
            return v.get("result").cloned();
        }
    }
}

/// A running `codex login`: it opens the browser and waits for the callback.
/// Forge keeps it so it can be cancelled (and ended when Forge quits), and
/// shows its URL in case the browser didn't open.
pub struct Login {
    child: Mutex<Child>,
    pid: u32,
    url: Arc<Mutex<Option<String>>>,
    cancelled: AtomicBool,
}

impl Login {
    pub fn start(bin: &Path, envs: &[(String, String)]) -> Result<Arc<Login>, String> {
        let mut child = command(bin, envs)
            .arg("login")
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("Couldn't start codex login: {e}"))?;
        let url = Arc::new(Mutex::new(None));
        let readers: Vec<Box<dyn std::io::Read + Send>> = [
            child
                .stdout
                .take()
                .map(|o| Box::new(o) as Box<dyn std::io::Read + Send>),
            child
                .stderr
                .take()
                .map(|e| Box::new(e) as Box<dyn std::io::Read + Send>),
        ]
        .into_iter()
        .flatten()
        .collect();
        for r in readers {
            let url = url.clone();
            std::thread::spawn(move || {
                for line in BufReader::new(r).lines().map_while(Result::ok) {
                    if let Some(found) = line.split_whitespace().find(|w| w.starts_with("https://"))
                    {
                        url.lock().unwrap().get_or_insert_with(|| found.to_string());
                    }
                }
            });
        }
        Ok(Arc::new(Login {
            pid: child.id(),
            child: Mutex::new(child),
            url,
            cancelled: AtomicBool::new(false),
        }))
    }

    /// The sign-in page, once Codex has printed it.
    pub fn url(&self) -> Option<String> {
        self.url.lock().unwrap().clone()
    }

    /// Waits for the sign-in to finish (or be cancelled, or time out).
    pub fn wait(&self, timeout: Duration) -> Result<(), String> {
        let deadline = Instant::now() + timeout;
        loop {
            let done = self.child.lock().unwrap().try_wait();
            if let Ok(Some(status)) = done {
                return if self.cancelled.load(Ordering::SeqCst) {
                    Err("Sign-in cancelled.".into())
                } else if status.success() {
                    Ok(())
                } else {
                    Err("Sign-in didn't finish. Try again.".into())
                };
            }
            if Instant::now() >= deadline {
                self.cancel();
                return Err("Sign-in timed out. Try again.".into());
            }
            std::thread::sleep(Duration::from_millis(100));
        }
    }

    /// Ends the login process (and its local callback server).
    pub fn cancel(&self) {
        self.cancelled.store(true, Ordering::SeqCst);
        kill_group(self.pid);
        let _ = self.child.lock().unwrap().kill();
    }
}

/// Starts `codex login` from the login PATH.
pub fn start_login(path_env: &str) -> Result<Arc<Login>, String> {
    let bin = crate::runtime::codex::launch::preflight(path_env)?;
    Login::start(&bin, &[("PATH".into(), path_env.into())])
}

pub const LOGIN_WAIT: Duration = LOGIN_TIMEOUT;

pub fn sign_in_with(
    bin: &Path,
    envs: &[(String, String)],
    timeout: Duration,
) -> Result<(), String> {
    Login::start(bin, envs)?.wait(timeout)
}
