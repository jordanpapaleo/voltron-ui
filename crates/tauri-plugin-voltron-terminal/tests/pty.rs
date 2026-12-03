//! Ported from Forge's PTY tests (forge_core), with Forge's workspace
//! generalized to an app-chosen scope and no session kinds.
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use tauri_plugin_voltron_terminal::pty::{OpenSpec, PtyManager, TermSink};

#[derive(Default)]
struct Collect {
    out: Mutex<String>,
    exits: Mutex<Vec<(String, Option<i32>)>>,
}

impl TermSink for Collect {
    fn output(&self, _id: &str, data: &str) {
        self.out.lock().unwrap().push_str(data);
    }
    fn exit(&self, id: &str, code: Option<i32>) {
        self.exits.lock().unwrap().push((id.to_string(), code));
    }
}

fn wait(what: &str, f: impl Fn() -> bool) {
    let deadline = Instant::now() + Duration::from_secs(10);
    while !f() {
        assert!(Instant::now() < deadline, "timed out waiting for {what}");
        std::thread::sleep(Duration::from_millis(20));
    }
}

fn spec(dir: &std::path::Path, command: Option<&str>) -> OpenSpec {
    OpenSpec {
        scope: "s1".into(),
        cwd: dir.to_path_buf(),
        command: command.map(str::to_string),
        shell: Some("/bin/sh".into()),
        path_env: "/usr/bin:/bin".into(),
    }
}

fn alive(pid: u32) -> bool {
    std::process::Command::new("kill")
        .args(["-0", &pid.to_string()])
        .status()
        .unwrap()
        .success()
}

#[test]
fn echo_round_trip() {
    let dir = tempfile::tempdir().unwrap();
    let sink = Arc::new(Collect::default());
    let pty = PtyManager::new(sink.clone());
    let s = pty.open(spec(dir.path(), None)).unwrap();
    pty.write(&s.id, "echo voltron-$((40+2))\n").unwrap();
    wait("echo output", || {
        sink.out.lock().unwrap().contains("voltron-42")
    });
    pty.close_all();
}

#[test]
fn buffer_keeps_last_1mb() {
    let dir = tempfile::tempdir().unwrap();
    let sink = Arc::new(Collect::default());
    let pty = PtyManager::new(sink.clone());
    let s = pty
        .open(spec(
            dir.path(),
            Some("head -c 1500000 /dev/zero | tr '\\0' 'a'; printf END"),
        ))
        .unwrap();
    wait("exit", || !sink.exits.lock().unwrap().is_empty());
    let buf = pty.buffer(&s.id).unwrap();
    assert!(buf.len() <= 1024 * 1024, "{}", buf.len());
    assert!(buf.len() > 900_000, "{}", buf.len());
    assert!(buf.ends_with("END"));
}

#[test]
fn exit_reports_code_and_marks_the_session_stopped() {
    let dir = tempfile::tempdir().unwrap();
    let sink = Arc::new(Collect::default());
    let pty = PtyManager::new(sink.clone());
    let s = pty.open(spec(dir.path(), Some("exit 3"))).unwrap();
    wait("exit", || !sink.exits.lock().unwrap().is_empty());
    assert_eq!(sink.exits.lock().unwrap()[0], (s.id.clone(), Some(3)));
    assert!(!pty
        .list("s1")
        .into_iter()
        .any(|x| x.id == s.id && x.running));
}

#[test]
fn a_command_runs_in_cwd_and_titles_the_session() {
    let dir = tempfile::tempdir().unwrap();
    let sink = Arc::new(Collect::default());
    let pty = PtyManager::new(sink.clone());
    let s = pty.open(spec(dir.path(), Some("pwd"))).unwrap();
    assert_eq!(s.title, "pwd");
    assert_eq!(s.scope, "s1");
    wait("exit", || !sink.exits.lock().unwrap().is_empty());
    let real = dir.path().canonicalize().unwrap().display().to_string();
    assert!(sink.out.lock().unwrap().contains(&real));
}

#[test]
fn a_login_shell_is_titled_after_the_shell() {
    let dir = tempfile::tempdir().unwrap();
    let pty = PtyManager::new(Arc::new(Collect::default()));
    let s = pty.open(spec(dir.path(), None)).unwrap();
    assert_eq!(s.title, "sh");
    pty.close_all();
}

#[test]
fn resize_works_and_list_is_per_scope() {
    let dir = tempfile::tempdir().unwrap();
    let pty = PtyManager::new(Arc::new(Collect::default()));
    let s = pty.open(spec(dir.path(), None)).unwrap();
    pty.resize(&s.id, 120, 40).unwrap();
    assert_eq!(pty.list("s1").len(), 1);
    assert!(pty.list("s2").is_empty());
    pty.close_all();
}

#[test]
fn unknown_sessions_are_errors() {
    let pty = PtyManager::new(Arc::new(Collect::default()));
    assert!(pty.write("nope", "x").is_err());
    assert!(pty.buffer("nope").is_err());
    assert!(pty.close("nope").is_ok());
}

#[test]
fn close_ends_the_session_and_its_children() {
    let dir = tempfile::tempdir().unwrap();
    let pty = PtyManager::new(Arc::new(Collect::default()));
    let s = pty.open(spec(dir.path(), Some("sleep 300"))).unwrap();
    let pid = s.pid.expect("pid");
    pty.close(&s.id).unwrap();
    std::thread::sleep(Duration::from_millis(200));
    assert!(!alive(pid), "pid {pid} survived");
    assert!(pty.list("s1").is_empty());
}

#[test]
fn close_scope_ends_only_that_scopes_sessions() {
    let dir = tempfile::tempdir().unwrap();
    let pty = PtyManager::new(Arc::new(Collect::default()));
    let a = pty.open(spec(dir.path(), Some("sleep 300"))).unwrap();
    let mut other = spec(dir.path(), Some("sleep 300"));
    other.scope = "s2".into();
    let b = pty.open(other).unwrap();
    pty.close_scope("s1");
    assert!(pty.list("s1").is_empty());
    assert_eq!(pty.list("s2").len(), 1);
    std::thread::sleep(Duration::from_millis(200));
    assert!(!alive(a.pid.unwrap()));
    assert!(alive(b.pid.unwrap()));
    pty.close_all();
}
