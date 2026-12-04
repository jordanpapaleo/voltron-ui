use std::path::Path;

use tauri_plugin_voltron_chat::agents_config::{build_plugin, scan, Source};

fn write(root: &Path, rel: &str, text: &str) {
    let p = root.join(rel);
    std::fs::create_dir_all(p.parent().unwrap()).unwrap();
    std::fs::write(p, text).unwrap();
}

/// ~/.agents with two skills, two agents and a command; ~/.claude links one
/// skill, one agent and the whole commands folder (like link.sh does).
fn homes() -> (tempfile::TempDir, std::path::PathBuf, std::path::PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    let agents = dir.path().join(".agents");
    let claude = dir.path().join(".claude");
    write(
        &agents,
        "skills/linked-skill/SKILL.md",
        "---\nname: linked-skill\n---\n",
    );
    write(
        &agents,
        "skills/new-skill/SKILL.md",
        "---\nname: new-skill\n---\n",
    );
    write(&agents, "skills/not-a-skill/notes.md", "no SKILL.md here");
    write(&agents, "skills/README.md", "readme");
    write(&agents, "agents/linked-agent.md", "agent");
    write(&agents, "agents/new-agent.md", "agent");
    write(&agents, "agents/README.md", "readme");
    write(&agents, "commands/code-review.md", "cmd");
    write(&agents, "AGENTS.md", "# Global rules");
    std::fs::create_dir_all(claude.join("skills")).unwrap();
    std::fs::create_dir_all(claude.join("agents")).unwrap();
    std::os::unix::fs::symlink(
        agents.join("skills/linked-skill"),
        claude.join("skills/linked-skill"),
    )
    .unwrap();
    std::os::unix::fs::symlink(
        agents.join("agents/linked-agent.md"),
        claude.join("agents/linked-agent.md"),
    )
    .unwrap();
    std::os::unix::fs::symlink(agents.join("commands"), claude.join("commands")).unwrap();
    (dir, agents, claude)
}

fn names(items: &[tauri_plugin_voltron_chat::agents_config::Item], source: Source) -> Vec<String> {
    items
        .iter()
        .filter(|i| i.source == source)
        .map(|i| i.name.clone())
        .collect()
}

#[test]
fn scan_classifies_what_claude_already_loads_and_what_forge_must_add() {
    let (_d, agents, claude) = homes();
    let cfg = scan(&agents, &claude);
    assert!(cfg.exists);
    assert_eq!(names(&cfg.skills, Source::ClaudeLink), vec!["linked-skill"]);
    assert_eq!(names(&cfg.skills, Source::Forge), vec!["new-skill"]);
    assert_eq!(names(&cfg.agents, Source::ClaudeLink), vec!["linked-agent"]);
    assert_eq!(names(&cfg.agents, Source::Forge), vec!["new-agent"]);
    assert_eq!(
        names(&cfg.commands, Source::ClaudeLink),
        vec!["code-review"]
    );
    assert!(cfg.commands.iter().all(|c| c.source == Source::ClaudeLink));
}

#[test]
fn readme_files_and_folders_without_skill_md_are_ignored() {
    let (_d, agents, claude) = homes();
    let cfg = scan(&agents, &claude);
    let all: Vec<&str> = cfg
        .skills
        .iter()
        .chain(&cfg.agents)
        .chain(&cfg.commands)
        .map(|i| i.name.as_str())
        .collect();
    assert!(
        !all.contains(&"README") && !all.contains(&"not-a-skill"),
        "{all:?}"
    );
}

#[test]
fn agents_md_import_is_detected() {
    let (_d, agents, claude) = homes();
    assert!(!scan(&agents, &claude).agents_md.unwrap().imported);
    write(
        &claude,
        "CLAUDE.md",
        &format!("@{}\n", agents.join("AGENTS.md").display()),
    );
    assert!(scan(&agents, &claude).agents_md.unwrap().imported);
}

#[test]
fn missing_agents_folder_is_fine() {
    let dir = tempfile::tempdir().unwrap();
    let cfg = scan(&dir.path().join("nope"), &dir.path().join(".claude"));
    assert!(!cfg.exists);
    assert!(cfg.skills.is_empty() && cfg.agents_md.is_none());
}

#[test]
fn plugin_holds_only_what_forge_adds_with_dirs_linked_and_files_copied() {
    let (d, agents, claude) = homes();
    let out = d.path().join("app/agents-plugin");
    let plugin = build_plugin(&scan(&agents, &claude), &out)
        .unwrap()
        .expect("a plugin");
    assert_eq!(plugin, out);
    let manifest = std::fs::read_to_string(out.join(".claude-plugin/plugin.json")).unwrap();
    assert!(manifest.contains("\"name\":\"agents\""), "{manifest}");
    let skill = out.join("skills/new-skill");
    assert!(skill.symlink_metadata().unwrap().file_type().is_symlink());
    assert!(skill.join("SKILL.md").exists());
    assert!(!out.join("skills/linked-skill").exists());
    let agent = out.join("agents/new-agent.md");
    assert!(
        !agent.symlink_metadata().unwrap().file_type().is_symlink(),
        "files must be copies"
    );
    assert!(!out.join("agents/linked-agent.md").exists());
    assert!(!out.join("commands").join("code-review.md").exists());
}

#[test]
fn rebuilding_removes_items_that_are_now_linked() {
    let (d, agents, claude) = homes();
    let out = d.path().join("app/agents-plugin");
    build_plugin(&scan(&agents, &claude), &out).unwrap();
    std::os::unix::fs::symlink(
        agents.join("skills/new-skill"),
        claude.join("skills/new-skill"),
    )
    .unwrap();
    build_plugin(&scan(&agents, &claude), &out).unwrap();
    assert!(!out.join("skills/new-skill").exists());
}

#[test]
fn no_plugin_when_everything_is_already_loaded() {
    let dir = tempfile::tempdir().unwrap();
    let agents = dir.path().join(".agents");
    let claude = dir.path().join(".claude");
    write(&agents, "skills/s/SKILL.md", "x");
    std::fs::create_dir_all(claude.join("skills")).unwrap();
    std::os::unix::fs::symlink(agents.join("skills/s"), claude.join("skills/s")).unwrap();
    let out = dir.path().join("app/agents-plugin");
    assert_eq!(build_plugin(&scan(&agents, &claude), &out).unwrap(), None);
}
