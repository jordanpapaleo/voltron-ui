//! The user's `~/.agents` config (skills, sub-agents, commands, AGENTS.md),
//! loaded into every chat without `link.sh`.
//!
//! Claude Code already loads whatever is linked into `~/.claude`. Forge adds
//! the rest through a generated plugin passed with `--plugin-dir`: skill
//! folders are symlinked (Claude Code follows symlinked folders) and agent /
//! command files are copied (it ignores symlinked files). Forge never writes
//! to `~/.agents` or `~/.claude`.

use std::path::{Path, PathBuf};

use serde::Serialize;

pub const PLUGIN_NAME: &str = "agents";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub enum Source {
    /// Already linked into ~/.claude (e.g. by link.sh).
    ClaudeLink,
    /// Not linked; Forge loads it through its plugin.
    Forge,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    pub name: String,
    pub path: PathBuf,
    pub source: Source,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentsMd {
    pub path: PathBuf,
    /// `~/.claude/CLAUDE.md` already imports it.
    pub imported: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentsConfig {
    pub root: PathBuf,
    pub exists: bool,
    pub skills: Vec<Item>,
    pub agents: Vec<Item>,
    pub commands: Vec<Item>,
    pub agents_md: Option<AgentsMd>,
}

/// Something with this name already in a ~/.claude folder (file or link).
fn in_claude(claude_dir: &Path, file_name: &str) -> bool {
    claude_dir.join(file_name).symlink_metadata().is_ok()
}

fn sorted_entries(dir: &Path) -> Vec<PathBuf> {
    let mut paths: Vec<PathBuf> = std::fs::read_dir(dir)
        .map(|rd| rd.filter_map(Result::ok).map(|e| e.path()).collect())
        .unwrap_or_default();
    paths.sort();
    paths
}

fn markdown_items(dir: &Path, claude_dir: &Path) -> Vec<Item> {
    sorted_entries(dir)
        .into_iter()
        .filter(|p| p.is_file() && p.extension().is_some_and(|e| e == "md"))
        .filter(|p| p.file_name().is_some_and(|n| n != "README.md"))
        .map(|p| {
            let file = p.file_name().unwrap().to_string_lossy().into_owned();
            Item {
                name: file.trim_end_matches(".md").to_string(),
                source: if in_claude(claude_dir, &file) {
                    Source::ClaudeLink
                } else {
                    Source::Forge
                },
                path: p,
            }
        })
        .collect()
}

pub fn scan(agents_root: &Path, claude_root: &Path) -> AgentsConfig {
    let mut cfg = AgentsConfig {
        root: agents_root.to_path_buf(),
        exists: agents_root.is_dir(),
        ..Default::default()
    };
    if !cfg.exists {
        return cfg;
    }
    cfg.skills = sorted_entries(&agents_root.join("skills"))
        .into_iter()
        .filter(|p| p.join("SKILL.md").is_file())
        .map(|p| {
            let name = p.file_name().unwrap().to_string_lossy().into_owned();
            Item {
                source: if in_claude(&claude_root.join("skills"), &name) {
                    Source::ClaudeLink
                } else {
                    Source::Forge
                },
                name,
                path: p,
            }
        })
        .collect();
    cfg.agents = markdown_items(&agents_root.join("agents"), &claude_root.join("agents"));
    cfg.commands = markdown_items(&agents_root.join("commands"), &claude_root.join("commands"));
    let agents_md = agents_root.join("AGENTS.md");
    if agents_md.is_file() {
        let claude_md = std::fs::read_to_string(claude_root.join("CLAUDE.md")).unwrap_or_default();
        let imported = claude_md
            .lines()
            .any(|l| l.trim() == format!("@{}", agents_md.display()));
        cfg.agents_md = Some(AgentsMd {
            path: agents_md,
            imported,
        });
    }
    cfg
}

/// Rebuilds the plugin folder with only what Claude Code doesn't already
/// load. Returns its path, or `None` when there is nothing to add.
pub fn build_plugin(cfg: &AgentsConfig, out: &Path) -> std::io::Result<Option<PathBuf>> {
    if out.exists() {
        std::fs::remove_dir_all(out)?;
    }
    let forge = |items: &[Item]| -> Vec<Item> {
        items
            .iter()
            .filter(|i| i.source == Source::Forge)
            .cloned()
            .collect()
    };
    let (skills, agents, commands) = (forge(&cfg.skills), forge(&cfg.agents), forge(&cfg.commands));
    if skills.is_empty() && agents.is_empty() && commands.is_empty() {
        return Ok(None);
    }
    std::fs::create_dir_all(out.join(".claude-plugin"))?;
    std::fs::write(
        out.join(".claude-plugin/plugin.json"),
        format!(
            r#"{{"name":"{PLUGIN_NAME}","description":"Your ~/.agents config, loaded by Forge"}}"#
        ),
    )?;
    if !skills.is_empty() {
        std::fs::create_dir_all(out.join("skills"))?;
        for s in &skills {
            std::os::unix::fs::symlink(&s.path, out.join("skills").join(&s.name))?;
        }
    }
    for (folder, items) in [("agents", &agents), ("commands", &commands)] {
        if items.is_empty() {
            continue;
        }
        std::fs::create_dir_all(out.join(folder))?;
        for i in items {
            std::fs::copy(&i.path, out.join(folder).join(format!("{}.md", i.name)))?;
        }
    }
    Ok(Some(out.to_path_buf()))
}
