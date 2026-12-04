/// The plugin's commands (shared with `lib.rs`).
const COMMANDS: &[&str] = include!("src/commands.in");

fn main() {
    println!("cargo:rerun-if-changed=src/commands.in");
    tauri_plugin::Builder::new(COMMANDS).build();
}
