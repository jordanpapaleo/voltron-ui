//! Ported from Forge's PTY tests (forge_core), with Forge's workspace
//! generalized to an app-chosen scope and no session kinds.
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use tauri_plugin_voltron_terminal::pty::{OpenSpec, PtyManager, TermSink};

#[derive(Default)]
struct Collect {
    out: Mutex<String>,
    /// Each output event's byte offset and length.
    chunks: Mutex<Vec<(u64, usize)>>,
    exits: Mutex<Vec<(String, Option<i32>)>>,
}

impl TermSink for Collect {
    fn output(&self, _id: &str, data: &str, start: u64) {
        self.out.lock().unwrap().push_str(data);
        self.chunks.lock().unwrap().push((start, data.len()));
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
    let buf = pty.buffer(&s.id).unwrap().data;
    assert!(buf.len() <= 1024 * 1024, "{}", buf.len());
    assert!(buf.len() > 900_000, "{}", buf.len());
    assert!(buf.ends_with("END"));
}

#[test]
fn buffer_end_and_event_offsets_are_contiguous() {
    let dir = tempfile::tempdir().unwrap();
    let sink = Arc::new(Collect::default());
    let pty = PtyManager::new(sink.clone());
    let s = pty
        .open(spec(
            dir.path(),
            Some("head -c 1500000 /dev/zero | tr '\\0' 'é'; printf END"),
        ))
        .unwrap();
    wait("exit", || !sink.exits.lock().unwrap().is_empty());
    let chunks = sink.chunks.lock().unwrap().clone();
    assert!(chunks.len() > 1);
    let mut at = 0u64;
    for (start, len) in &chunks {
        assert_eq!(*start, at, "events must be contiguous");
        at += *len as u64;
    }
    let snap = pty.buffer(&s.id).unwrap();
    assert_eq!(snap.end, at, "the snapshot ends where the events end");
    let out = sink.out.lock().unwrap();
    assert!(
        out.ends_with(&snap.data),
        "the snapshot is the output's tail"
    );
    assert_eq!(out.len() as u64, snap.end);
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

#[test]
fn close_all_kills_children() {
    // CONF-1: quitting ends every terminal and what it started, in any scope.
    let dir = tempfile::tempdir().unwrap();
    let pty = PtyManager::new(Arc::new(Collect::default()));
    // Nothing is left running even if an assertion fails first.
    struct Cleanup<'a>(&'a PtyManager, std::path::PathBuf);
    impl Drop for Cleanup<'_> {
        fn drop(&mut self) {
            self.0.close_all();
            if let Ok(pid) = std::fs::read_to_string(&self.1) {
                let _ = std::process::Command::new("kill")
                    .args(["-KILL", pid.trim()])
                    .status();
            }
        }
    }
    let bg_file = dir.path().join("bg.pid");
    let _cleanup = Cleanup(&pty, bg_file.clone());
    let a = pty.open(spec(dir.path(), Some("sleep 300"))).unwrap();
    let script = format!("sleep 300 & echo $! > {}; wait", bg_file.display());
    let b = pty
        .open(OpenSpec {
            scope: "s2".into(),
            ..spec(dir.path(), Some(&script))
        })
        .unwrap();
    wait("background child", || {
        !std::fs::read_to_string(&bg_file)
            .unwrap_or_default()
            .trim()
            .is_empty()
    });
    let bg: u32 = std::fs::read_to_string(&bg_file)
        .unwrap()
        .trim()
        .parse()
        .unwrap();
    let pids = [a.pid.expect("pid"), b.pid.expect("pid"), bg];
    assert!(pids.iter().all(|p| alive(*p)));
    pty.close_all();
    let deadline = Instant::now() + Duration::from_secs(2);
    while pids.iter().any(|p| alive(*p)) {
        assert!(Instant::now() < deadline, "survived close_all: {pids:?}");
        std::thread::sleep(Duration::from_millis(20));
    }
    assert!(pty.list("s1").is_empty() && pty.list("s2").is_empty());
}

#[test]
fn a_command_runs_in_an_interactive_login_shell() {
    // Interactive, so ~/.zshrc loads (nvm, aliases): a command finds what the
    // user's own terminal finds. The fake shell prints the flags it got.
    use std::os::unix::fs::PermissionsExt;
    let dir = tempfile::tempdir().unwrap();
    let shell = dir.path().join("fake-shell");
    std::fs::write(&shell, "#!/bin/sh\necho \"ARGS:$*\"\n").unwrap();
    std::fs::set_permissions(&shell, std::fs::Permissions::from_mode(0o755)).unwrap();
    let sink = Arc::new(Collect::default());
    let pty = PtyManager::new(sink.clone());
    let mut s = spec(dir.path(), Some("yarn dev"));
    s.shell = Some(shell.display().to_string());
    pty.open(s).unwrap();
    wait("exit", || !sink.exits.lock().unwrap().is_empty());
    assert!(
        sink.out.lock().unwrap().contains("ARGS:-ilc yarn dev"),
        "{}",
        sink.out.lock().unwrap()
    );
}

#[test]
fn sessions_dont_inherit_the_apps_npm_settings() {
    // An app started by `npm start` carries npm_config_prefix, which stops
    // nvm from loading the user's Node in the session's ~/.zshrc.
    std::env::set_var("npm_config_prefix", "/somewhere");
    std::env::set_var("npm_lifecycle_event", "start");
    let dir = tempfile::tempdir().unwrap();
    let sink = Arc::new(Collect::default());
    let pty = PtyManager::new(sink.clone());
    pty.open(spec(
        dir.path(),
        Some("echo \"P=[$npm_config_prefix] L=[$npm_lifecycle_event]\""),
    ))
    .unwrap();
    wait("exit", || !sink.exits.lock().unwrap().is_empty());
    assert!(
        sink.out.lock().unwrap().contains("P=[] L=[]"),
        "{}",
        sink.out.lock().unwrap()
    );
}
