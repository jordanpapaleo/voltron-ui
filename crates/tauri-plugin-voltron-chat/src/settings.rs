//! Key/value settings the chat library reads and writes. The plugin backs this
//! with the `settings` table; tests use an in-memory map.

pub trait SettingsStore {
    fn get(&self, key: &str) -> Option<String>;
    fn set(&self, key: &str, value: &str) -> Result<(), String>;
}
