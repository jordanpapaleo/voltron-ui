const COMMANDS: &[&str] = &["open", "write", "resize", "close", "list", "buffer"];

fn main() {
    tauri_plugin::Builder::new(COMMANDS).build();
}
