use rusqlite::OptionalExtension;

use super::{ChatStore, Result};
use crate::settings::SettingsStore;

impl ChatStore {
    pub fn get_setting(&self, key: &str) -> Result<Option<String>> {
        Ok(self
            .conn()
            .query_row("SELECT value FROM settings WHERE key = ?1", [key], |r| {
                r.get(0)
            })
            .optional()?)
    }

    pub fn set_setting(&self, key: &str, value: &str) -> Result<()> {
        self.conn().execute(
            "INSERT INTO settings(key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            [key, value],
        )?;
        Ok(())
    }
}

impl SettingsStore for ChatStore {
    fn get(&self, key: &str) -> Option<String> {
        self.get_setting(key).ok().flatten()
    }

    fn set(&self, key: &str, value: &str) -> std::result::Result<(), String> {
        self.set_setting(key, value).map_err(|e| e.to_string())
    }
}
