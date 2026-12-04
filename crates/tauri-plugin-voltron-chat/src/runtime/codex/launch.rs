//! Finding `codex`, and how a chat's folders and mode become Codex's
//! sandbox and instructions.

use std::path::PathBuf;

use serde_json::{json, Value};

use crate::runtime::claude::launch::AgentMode;
use crate::runtime::codex::driver::CodexStart;

pub const NOT_INSTALLED: &str = "OpenAI models need the Codex CLI. Install it with `brew install codex`, then sign in from Settings › Models.";
const PLAN_INSTRUCTION: &str = "Plan only: investigate and propose a plan; don't change files.";

pub fn preflight(path_env: &str) -> Result<PathBuf, String> {
    voltron_env::which("codex", path_env).ok_or_else(|| NOT_INSTALLED.to_string())
}

/// How a chat starts Codex. `folders` is the workspace's folders in order
/// (primary first) with their read-only flag.
///
/// Codex's working folder is always writable in workspace-write mode, so a
/// read-only primary can't be the working folder: Codex then works from the
/// first writable folder, or, with none, runs read-only.
pub fn codex_start(
    folders: &[(PathBuf, bool)],
    resume: Option<String>,
    model: Option<String>,
    mode: AgentMode,
    agents_md: Option<String>,
) -> CodexStart {
    let writable: Vec<PathBuf> = folders
        .iter()
        .filter(|(_, ro)| !ro)
        .map(|(p, _)| p.clone())
        .collect();
    let primary = folders.first().map(|(p, _)| p.clone()).unwrap_or_default();
    let primary_read_only = folders.first().is_some_and(|(_, ro)| *ro);
    // Only a writing (Agent) chat must avoid a read-only primary: Ask and Plan
    // are read-only anyway and keep the primary as their working folder.
    let moves = primary_read_only && mode == AgentMode::Agent;
    let cwd = if moves {
        writable.first().cloned().unwrap_or_else(|| primary.clone())
    } else {
        primary.clone()
    };
    let mut parts: Vec<String> = agents_md
        .into_iter()
        .filter(|t| !t.trim().is_empty())
        .collect();
    if folders.len() > 1 || primary_read_only {
        let mut list = String::from("Workspace folders:");
        for (path, ro) in folders {
            list.push_str(&format!("\n- {}", path.display()));
            if *ro {
                list.push_str(" (read-only: don't change files here)");
            }
        }
        if primary_read_only && cwd != primary {
            list.push_str(&format!(
                "\nThe main folder {} is read-only, so you are working from {}.",
                primary.display(),
                cwd.display()
            ));
        }
        parts.push(list);
    }
    CodexStart {
        cwd,
        resume,
        model,
        mode,
        writable_roots: writable,
        developer_instructions: (!parts.is_empty()).then(|| parts.join("\n\n")),
    }
}

fn writes(s: &CodexStart) -> bool {
    s.mode == AgentMode::Agent && !s.writable_roots.is_empty()
}

/// `thread/start` / `thread/resume` parameters.
pub fn thread_params(s: &CodexStart) -> Value {
    let mut p = json!({
        "cwd": s.cwd,
        "approvalPolicy": "never",
        "sandbox": if writes(s) { "workspace-write" } else { "read-only" },
    });
    if let Some(m) = &s.model {
        p["model"] = json!(m);
    }
    let mut instructions: Vec<&str> = Vec::new();
    if s.mode == AgentMode::Plan {
        instructions.push(PLAN_INSTRUCTION);
    }
    instructions.extend(s.developer_instructions.as_deref());
    if !instructions.is_empty() {
        p["developerInstructions"] = json!(instructions.join("\n\n"));
    }
    p
}

/// `turn/start` parameters (without thread id and input).
pub fn turn_params(s: &CodexStart) -> Value {
    let sandbox = if writes(s) {
        json!({ "type": "workspaceWrite", "writableRoots": s.writable_roots, "networkAccess": true })
    } else {
        json!({ "type": "readOnly", "networkAccess": true })
    };
    let mut p = json!({ "approvalPolicy": "never", "sandboxPolicy": sandbox });
    if let Some(m) = &s.model {
        p["model"] = json!(m);
    }
    p
}
