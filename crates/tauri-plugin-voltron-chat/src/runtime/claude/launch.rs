//! Builds the `claude` command line for a chat. Pure, so it is fully testable.

use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

#[derive(Debug, Clone, PartialEq)]
pub enum SessionMode {
    /// A new chat: Forge chooses the session id up front.
    New(String),
    /// An existing chat: resume Claude Code's saved session.
    Resume(String),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum AgentMode {
    #[default]
    Agent,
    Plan,
    Ask,
}

#[derive(Debug, Clone)]
pub struct LaunchSpec {
    pub primary: PathBuf,
    /// Every other folder, writable or not; all are readable.
    pub extra_dirs: Vec<PathBuf>,
    pub read_only: Vec<PathBuf>,
    pub session: SessionMode,
    pub model: Option<String>,
    pub mode: AgentMode,
    /// Plugins to load (Forge's ~/.agents plugin).
    pub plugin_dirs: Vec<PathBuf>,
    /// Extra instructions (~/.agents/AGENTS.md when CLAUDE.md doesn't import it).
    pub system_prompt_file: Option<PathBuf>,
    /// Extra standing instructions (To do list, project notes).
    pub append_system_prompt: Option<String>,
    /// `--mcp-config` JSON (Forge's own tool server).
    pub mcp_config: Option<String>,
    /// Tools allowed without asking (`--allowedTools`).
    pub allowed_tools: Vec<String>,
}

pub const NOT_INSTALLED: &str =
    "Claude Code isn't installed. Install it, then run `claude` once in a terminal to sign in.";

/// Finds `claude` on the given PATH, or explains how to fix it.
pub fn preflight(path_env: &str) -> Result<PathBuf, String> {
    voltron_env::which("claude", path_env).ok_or_else(|| NOT_INSTALLED.to_string())
}

pub fn claude_args(spec: &LaunchSpec) -> Vec<String> {
    let mut args: Vec<String> = [
        "-p",
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--verbose",
        "--include-partial-messages",
        "--replay-user-messages",
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();
    match &spec.session {
        SessionMode::New(id) => args.extend(["--session-id".into(), id.clone()]),
        SessionMode::Resume(id) => args.extend(["--resume".into(), id.clone()]),
    }
    for dir in &spec.extra_dirs {
        args.extend(["--add-dir".into(), dir.to_string_lossy().into_owned()]);
    }
    match spec.mode {
        AgentMode::Agent => args.extend(["--permission-mode".into(), "auto".into()]),
        AgentMode::Plan => args.extend(["--permission-mode".into(), "plan".into()]),
        AgentMode::Ask => args.extend([
            "--permission-mode".into(),
            "default".into(),
            "--tools".into(),
            "Read,Grep,Glob".into(),
        ]),
    }
    if let Some(model) = &spec.model {
        args.extend(["--model".into(), model.clone()]);
    }
    for dir in &spec.plugin_dirs {
        args.extend(["--plugin-dir".into(), dir.to_string_lossy().into_owned()]);
    }
    if let Some(file) = &spec.system_prompt_file {
        args.extend([
            "--append-system-prompt-file".into(),
            file.to_string_lossy().into_owned(),
        ]);
    }
    if let Some(config) = &spec.mcp_config {
        args.extend(["--mcp-config".into(), config.clone()]);
    }
    if !spec.allowed_tools.is_empty() {
        args.push("--allowedTools".into());
        args.extend(spec.allowed_tools.iter().cloned());
    }
    if let Some(text) = &spec.append_system_prompt {
        args.extend(["--append-system-prompt".into(), text.clone()]);
    }
    if let Some(settings) = sandbox_settings(&spec.read_only) {
        args.extend(["--settings".into(), settings.to_string()]);
    }
    args
}

/// Settings that make folders read-only for both file tools and Bash.
/// Claude Code reads a single leading `/` in a rule as relative to the
/// settings file, so absolute paths need `//` (verified in the spike).
pub fn sandbox_settings(read_only: &[PathBuf]) -> Option<Value> {
    if read_only.is_empty() {
        return None;
    }
    // The sandbox matches real paths, so cover both the folder as picked and
    // its resolved path (symlinks, /tmp → /private/tmp).
    let mut paths: Vec<String> = Vec::new();
    for p in read_only {
        let picked = p.to_string_lossy().trim_end_matches('/').to_string();
        let real = p
            .canonicalize()
            .map(|r| r.to_string_lossy().trim_end_matches('/').to_string())
            .ok();
        for candidate in std::iter::once(picked).chain(real) {
            if !paths.contains(&candidate) {
                paths.push(candidate);
            }
        }
    }
    let deny: Vec<String> = paths
        .iter()
        .flat_map(|p| [format!("Edit(/{p}/**)"), format!("Write(/{p}/**)")])
        .collect();
    Some(json!({
        "permissions": { "deny": deny },
        "sandbox": {
            "enabled": true,
            "autoAllowBashIfSandboxed": true,
            "allowUnsandboxedCommands": false,
            "filesystem": { "denyWrite": paths },
        },
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn spec() -> LaunchSpec {
        LaunchSpec {
            primary: "/code/app".into(),
            extra_dirs: vec!["/code/infra".into(), "/code/docs".into()],
            read_only: vec![],
            session: SessionMode::New("11111111-2222-3333-4444-555555555555".into()),
            model: None,
            mode: AgentMode::Agent,
            plugin_dirs: vec![],
            system_prompt_file: None,
            append_system_prompt: None,
            mcp_config: None,
            allowed_tools: Vec::new(),
        }
    }

    #[test]
    fn plugin_dirs_and_system_prompt_file_are_passed() {
        let mut s = spec();
        assert!(!claude_args(&s).contains(&"--plugin-dir".to_string()));
        assert!(!claude_args(&s).contains(&"--append-system-prompt-file".to_string()));
        s.plugin_dirs = vec!["/app/agents-plugin".into()];
        s.system_prompt_file = Some("/home/.agents/AGENTS.md".into());
        let args = claude_args(&s);
        assert_eq!(after(&args, "--plugin-dir"), vec!["/app/agents-plugin"]);
        assert_eq!(
            after(&args, "--append-system-prompt-file"),
            vec!["/home/.agents/AGENTS.md"]
        );
    }

    fn after<'a>(args: &'a [String], flag: &str) -> Vec<&'a str> {
        args.iter()
            .enumerate()
            .filter(|(_, a)| *a == flag)
            .filter_map(|(i, _)| args.get(i + 1).map(String::as_str))
            .collect()
    }

    #[test]
    fn always_streams_json_both_ways_with_partials() {
        let args = claude_args(&spec());
        for f in ["-p", "--verbose", "--include-partial-messages"] {
            assert!(args.contains(&f.to_string()), "{f}");
        }
        assert_eq!(after(&args, "--input-format"), vec!["stream-json"]);
        // Each message is echoed when Claude Code takes it, so a mid-turn
        // message is seen as a steer.
        assert!(args.contains(&"--replay-user-messages".to_string()));
        assert_eq!(after(&args, "--output-format"), vec!["stream-json"]);
    }

    #[test]
    fn new_chat_uses_session_id_not_resume() {
        let args = claude_args(&spec());
        assert_eq!(
            after(&args, "--session-id"),
            vec!["11111111-2222-3333-4444-555555555555"]
        );
        assert!(!args.contains(&"--resume".to_string()));
    }

    #[test]
    fn existing_chat_resumes() {
        let mut s = spec();
        s.session = SessionMode::Resume("abc".into());
        let args = claude_args(&s);
        assert_eq!(after(&args, "--resume"), vec!["abc"]);
        assert!(!args.contains(&"--session-id".to_string()));
    }

    #[test]
    fn every_extra_dir_follows_add_dir() {
        let args = claude_args(&spec());
        assert_eq!(after(&args, "--add-dir"), vec!["/code/infra", "/code/docs"]);
    }

    #[test]
    fn modes_map_to_flags() {
        let mut s = spec();
        assert_eq!(after(&claude_args(&s), "--permission-mode"), vec!["auto"]);
        s.mode = AgentMode::Plan;
        assert_eq!(after(&claude_args(&s), "--permission-mode"), vec!["plan"]);
        s.mode = AgentMode::Ask;
        let ask = claude_args(&s);
        assert_eq!(after(&ask, "--tools"), vec!["Read,Grep,Glob"]);
        assert_eq!(after(&ask, "--permission-mode"), vec!["default"]);
    }

    #[test]
    fn model_is_passed_when_set() {
        let mut s = spec();
        assert!(!claude_args(&s).contains(&"--model".to_string()));
        s.model = Some("claude-opus-5-5".into());
        assert_eq!(after(&claude_args(&s), "--model"), vec!["claude-opus-5-5"]);
    }

    #[test]
    fn symlinked_read_only_folders_also_cover_the_real_path() {
        let dir = tempfile::tempdir().unwrap();
        let real = dir.path().join("real");
        std::fs::create_dir_all(&real).unwrap();
        let link = dir.path().join("link");
        std::os::unix::fs::symlink(&real, &link).unwrap();
        let v = sandbox_settings(std::slice::from_ref(&link)).unwrap();
        let deny_write: Vec<String> = v["sandbox"]["filesystem"]["denyWrite"]
            .as_array()
            .unwrap()
            .iter()
            .map(|x| x.as_str().unwrap().to_string())
            .collect();
        let canonical = real.canonicalize().unwrap().display().to_string();
        assert!(
            deny_write.contains(&link.display().to_string()),
            "{deny_write:?}"
        );
        assert!(deny_write.contains(&canonical), "{deny_write:?}");
        let deny = v["permissions"]["deny"].to_string();
        assert!(deny.contains(&format!("Edit(/{canonical}/**)")), "{deny}");
    }

    #[test]
    fn preflight_explains_a_missing_claude() {
        assert_eq!(preflight("").unwrap_err(), NOT_INSTALLED);
    }

    #[test]
    fn no_settings_without_read_only_folders() {
        assert!(sandbox_settings(&[]).is_none());
        assert!(!claude_args(&spec()).contains(&"--settings".to_string()));
    }

    #[test]
    fn read_only_folders_get_absolute_deny_rules_and_sandbox() {
        let v = sandbox_settings(&["/code/docs".into()]).unwrap();
        let deny: Vec<&str> = v["permissions"]["deny"]
            .as_array()
            .unwrap()
            .iter()
            .map(|x| x.as_str().unwrap())
            .collect();
        assert_eq!(deny, vec!["Edit(//code/docs/**)", "Write(//code/docs/**)"]);
        assert_eq!(v["sandbox"]["enabled"], true);
        // No escape hatch: blocked commands can't be retried unsandboxed.
        assert_eq!(v["sandbox"]["allowUnsandboxedCommands"], false);
        assert_eq!(v["sandbox"]["filesystem"]["denyWrite"][0], "/code/docs");
        let mut s = spec();
        s.read_only = vec!["/code/docs".into()];
        let args = claude_args(&s);
        let settings: Value = serde_json::from_str(after(&args, "--settings")[0]).unwrap();
        assert_eq!(settings, v);
    }
}
