//! Is Claude Code installed and signed in? Shown in Settings › Models.

use std::process::Command;
use std::time::Duration;

use serde::Serialize;

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClaudeStatus {
    pub installed: bool,
    pub path: Option<String>,
    pub version: Option<String>,
    pub logged_in: bool,
    /// e.g. "claude.ai" (subscription) or "apiKey".
    pub auth_method: Option<String>,
    pub email: Option<String>,
    pub plan: Option<String>,
    pub login_expires_at: Option<String>,
}

/// Reads `claude auth status` JSON into the status fields.
pub fn parse_auth(json: &str, status: &mut ClaudeStatus) {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(json) else {
        return;
    };
    let text = |k: &str| v[k].as_str().filter(|s| !s.is_empty()).map(str::to_string);
    status.logged_in = v["loggedIn"].as_bool().unwrap_or(false);
    status.auth_method = text("authMethod");
    status.email = text("email");
    status.plan = text("planTier").or_else(|| text("subscriptionType"));
    status.login_expires_at = text("loginExpiresAt");
}

/// Runs `claude --version` and `claude auth status` (each capped at 10 s).
pub fn check(path_env: &str) -> ClaudeStatus {
    let mut status = ClaudeStatus::default();
    let Some(bin) = voltron_env::which("claude", path_env) else {
        return status;
    };
    status.installed = true;
    status.path = Some(bin.display().to_string());
    let run = |args: &[&str]| {
        voltron_env::output_with_timeout(
            Command::new(&bin).args(args).env("PATH", path_env),
            Duration::from_secs(10),
        )
    };
    status.version =
        run(&["--version"]).and_then(|v| v.split_whitespace().next().map(str::to_string));
    if let Some(json) = run(&["auth", "status"]) {
        parse_auth(&json, &mut status);
    }
    status
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;
    use std::path::Path;

    fn fake_claude(dir: &Path, auth_json: &str) {
        let script = format!(
            "#!/bin/sh\nif [ \"$1\" = \"--version\" ]; then echo '2.1.328 (Claude Code)'; exit 0; fi\n\
             if [ \"$1\" = \"auth\" ]; then cat <<'JSON'\n{auth_json}\nJSON\nexit 0; fi\nexit 1\n"
        );
        let bin = dir.join("claude");
        std::fs::write(&bin, script).unwrap();
        std::fs::set_permissions(&bin, std::fs::Permissions::from_mode(0o755)).unwrap();
    }

    #[test]
    fn parses_a_subscription_login() {
        let mut s = ClaudeStatus::default();
        parse_auth(
            r#"{"loggedIn":true,"authMethod":"claude.ai","email":"a@b.co","subscriptionType":"pro","planTier":"pro","loginExpiresAt":"2026-12-11T19:10:43.874Z"}"#,
            &mut s,
        );
        assert!(s.logged_in);
        assert_eq!(s.auth_method.as_deref(), Some("claude.ai"));
        assert_eq!(s.email.as_deref(), Some("a@b.co"));
        assert_eq!(s.plan.as_deref(), Some("pro"));
        assert_eq!(
            s.login_expires_at.as_deref(),
            Some("2026-12-11T19:10:43.874Z")
        );
    }

    #[test]
    fn garbage_auth_output_means_not_signed_in() {
        let mut s = ClaudeStatus::default();
        parse_auth("not json", &mut s);
        assert!(!s.logged_in);
    }

    #[test]
    fn not_installed_when_missing_from_path() {
        let s = check("");
        assert!(!s.installed && !s.logged_in);
    }

    #[test]
    fn signed_in_install_reports_version_and_login() {
        let dir = tempfile::tempdir().unwrap();
        fake_claude(
            dir.path(),
            r#"{"loggedIn":true,"authMethod":"claude.ai","planTier":"max"}"#,
        );
        let s = check(&format!("{}:/usr/bin:/bin", dir.path().display()));
        assert!(s.installed && s.logged_in);
        assert_eq!(s.version.as_deref(), Some("2.1.328"));
        assert_eq!(s.plan.as_deref(), Some("max"));
        assert!(s.path.unwrap().ends_with("/claude"));
    }

    #[test]
    fn installed_but_signed_out() {
        let dir = tempfile::tempdir().unwrap();
        fake_claude(dir.path(), r#"{"loggedIn":false}"#);
        let s = check(&format!("{}:/usr/bin:/bin", dir.path().display()));
        assert!(s.installed && !s.logged_in);
    }
}
