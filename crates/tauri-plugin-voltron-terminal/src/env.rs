//! The PATH a terminal gets. A Finder-launched app has a minimal PATH, so ask
//! the user's login shell once (capped, so a profile waiting for input can't
//! hang the app). Ported from Forge's `forge_core::env`.

use std::process::Command;
use std::sync::OnceLock;
use std::time::{Duration, Instant};

const FALLBACK: &str = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin";

/// The user's login-shell PATH (cached), with the system dirs guaranteed.
pub fn login_path() -> String {
    static PATH: OnceLock<String> = OnceLock::new();
    PATH.get_or_init(|| {
        // Capped, so a login profile that waits for input can't hang Forge.
        let from_shell = output_with_timeout(
            Command::new("/bin/zsh").args(["-lc", "printf %s \"$PATH\""]),
            Duration::from_secs(5),
        )
        .map(|o| o.trim().to_string())
        .filter(|p| !p.is_empty())
        .or_else(|| std::env::var("PATH").ok())
        .unwrap_or_default();
        let mut dirs: Vec<&str> = from_shell.split(':').filter(|d| !d.is_empty()).collect();
        for d in FALLBACK.split(':') {
            if !dirs.contains(&d) {
                dirs.push(d);
            }
        }
        dirs.join(":")
    })
    .clone()
}

/// Runs a command with a time limit. Returns `(succeeded, stdout, stderr)`,
/// or `None` if it couldn't start or took longer than `timeout` (killed).
pub fn run_with_timeout(cmd: &mut Command, timeout: Duration) -> Option<(bool, Vec<u8>, String)> {
    use std::io::Read;
    use std::os::unix::process::CommandExt;
    use std::process::Stdio;
    let mut child = cmd
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        // Own process group, so a timeout also ends hooks and helpers it started.
        .process_group(0)
        .spawn()
        .ok()?;
    let pgid = child.id();
    let mut stdout = child.stdout.take()?;
    let mut stderr = child.stderr.take()?;
    let out_reader = std::thread::spawn(move || {
        let mut b = Vec::new();
        let _ = stdout.read_to_end(&mut b);
        b
    });
    let err_reader = std::thread::spawn(move || {
        let mut s = String::new();
        let _ = stderr.read_to_string(&mut s);
        s
    });
    let deadline = Instant::now() + timeout;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                let out = out_reader.join().ok()?;
                let err = err_reader.join().unwrap_or_default();
                return Some((status.success(), out, err));
            }
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(10)),
            _ => {
                let _ = Command::new("/bin/kill")
                    .args(["-KILL".to_string(), format!("-{pgid}")])
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .status();
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
}

/// Runs a command and returns its stdout, or `None` if it fails or takes
/// longer than `timeout` (the process is killed).
pub fn output_with_timeout(cmd: &mut Command, timeout: Duration) -> Option<String> {
    let (ok, out, _) = run_with_timeout(cmd, timeout)?;
    ok.then(|| String::from_utf8_lossy(&out).into_owned())
}
