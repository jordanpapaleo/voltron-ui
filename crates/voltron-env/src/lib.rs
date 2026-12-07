//! The environment spawned tools run in. A Finder-launched app has a minimal
//! PATH, so ask the user's login shell for theirs once.

use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::OnceLock;
use std::time::{Duration, Instant};

const FALLBACK: &str = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin";

/// The user's login-shell PATH (cached), with the system dirs guaranteed.
pub fn login_path() -> String {
    static PATH: OnceLock<String> = OnceLock::new();
    PATH.get_or_init(|| {
        // Capped, so a login profile that waits for input can't hang the app.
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
                signal_group(pgid, "KILL");
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
}

/// Sends `signal` ("TERM", "KILL", …) to every process in group `pgid` (a
/// child spawned with `process_group(0)` leads the group named by its pid).
/// Best effort: a group that is already gone is not an error.
pub fn signal_group(pgid: u32, signal: &str) {
    let _ = Command::new("/bin/kill")
        .args([format!("-{signal}"), format!("-{pgid}")])
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status();
}

/// Runs a command and returns its stdout, or `None` if it fails or takes
/// longer than `timeout` (the process is killed).
pub fn output_with_timeout(cmd: &mut Command, timeout: Duration) -> Option<String> {
    let (ok, out, _) = run_with_timeout(cmd, timeout)?;
    ok.then(|| String::from_utf8_lossy(&out).into_owned())
}

/// The first executable named `bin` on `path`.
pub fn which(bin: &str, path: &str) -> Option<PathBuf> {
    path.split(':')
        .filter(|d| !d.is_empty())
        .map(|d| Path::new(d).join(bin))
        .find(|p| {
            p.metadata()
                .map(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
                .unwrap_or(false)
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn which_finds_an_executable_on_the_path() {
        let dir = tempfile::tempdir().unwrap();
        let bin = dir.path().join("claude");
        std::fs::write(&bin, "#!/bin/sh\n").unwrap();
        std::fs::set_permissions(&bin, std::fs::Permissions::from_mode(0o755)).unwrap();
        let path = format!("/nonexistent:{}", dir.path().display());
        assert_eq!(which("claude", &path), Some(bin));
    }

    #[test]
    fn which_skips_non_executables_and_missing() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("claude"), "not exec").unwrap();
        assert_eq!(which("claude", &dir.path().display().to_string()), None);
        assert_eq!(which("claude", ""), None);
    }

    #[test]
    fn output_with_timeout_returns_stdout() {
        let out = output_with_timeout(
            Command::new("/bin/sh").args(["-c", "printf hello"]),
            Duration::from_secs(5),
        );
        assert_eq!(out.as_deref(), Some("hello"));
    }

    #[test]
    fn output_with_timeout_gives_up_on_a_hang() {
        let start = Instant::now();
        let out = output_with_timeout(
            Command::new("/bin/sh").args(["-c", "sleep 10; printf late"]),
            Duration::from_millis(200),
        );
        assert_eq!(out, None);
        assert!(start.elapsed() < Duration::from_secs(3));
    }

    #[test]
    fn a_timed_out_command_takes_its_children_with_it() {
        let dir = tempfile::tempdir().unwrap();
        let pidfile = dir.path().join("bg.pid");
        let script = format!("sleep 30 & echo $! > {}; sleep 30", pidfile.display());
        let out = run_with_timeout(
            Command::new("/bin/sh").args(["-c", &script]),
            Duration::from_millis(300),
        );
        assert!(out.is_none());
        std::thread::sleep(Duration::from_millis(200));
        let pid = std::fs::read_to_string(&pidfile)
            .unwrap()
            .trim()
            .to_string();
        let alive = Command::new("kill")
            .args(["-0", &pid])
            .status()
            .unwrap()
            .success();
        assert!(!alive, "background child {pid} survived the timeout");
    }

    #[test]
    fn signal_group_kills_a_process_group() {
        use std::os::unix::process::CommandExt;
        let dir = tempfile::tempdir().unwrap();
        let pidfile = dir.path().join("bg.pid");
        let script = format!("sleep 30 & echo $! > {}; sleep 30", pidfile.display());
        let mut child = Command::new("/bin/sh")
            .args(["-c", &script])
            .process_group(0)
            .spawn()
            .unwrap();
        let deadline = Instant::now() + Duration::from_secs(5);
        let bg = loop {
            let pid = std::fs::read_to_string(&pidfile).unwrap_or_default();
            if !pid.trim().is_empty() {
                break pid.trim().to_string();
            }
            assert!(Instant::now() < deadline, "no background child");
            std::thread::sleep(Duration::from_millis(20));
        };
        signal_group(child.id(), "KILL");
        let status = child.wait().unwrap();
        assert!(!status.success(), "the leader wasn't signalled");
        let deadline = Instant::now() + Duration::from_secs(5);
        while Command::new("kill")
            .args(["-0", &bg])
            .stderr(std::process::Stdio::null())
            .status()
            .unwrap()
            .success()
        {
            assert!(Instant::now() < deadline, "group member {bg} survived");
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    #[test]
    fn login_path_includes_system_dirs() {
        let p = login_path();
        assert!(p.split(':').any(|d| d == "/usr/bin"), "{p}");
    }
}
