//! Where connection keys live: the macOS Keychain in the app, memory in tests.
//! Keys never go to settings, the UI, logs or a command line.

use std::collections::HashMap;
use std::sync::Mutex;

/// The Keychain service Forge files connection keys under; the account is the
/// connection id.
pub const KEYCHAIN_SERVICE: &str = "com.jordanpapaleo.forge.provider";

pub trait Secrets: Send + Sync {
    fn get(&self, id: &str) -> Option<String>;
    fn set(&self, id: &str, secret: &str) -> Result<(), String>;
    fn delete(&self, id: &str) -> Result<(), String>;
}

/// The login Keychain, through the `keyring` crate.
pub struct KeychainSecrets;

impl KeychainSecrets {
    fn entry(id: &str) -> Result<keyring::Entry, String> {
        keyring::Entry::new(KEYCHAIN_SERVICE, id)
            .map_err(|e| format!("Couldn't open the Keychain: {e}"))
    }
}

impl Secrets for KeychainSecrets {
    fn get(&self, id: &str) -> Option<String> {
        Self::entry(id).ok()?.get_password().ok()
    }
    fn set(&self, id: &str, secret: &str) -> Result<(), String> {
        Self::entry(id)?
            .set_password(secret)
            .map_err(|e| format!("Couldn't save the key in the Keychain: {e}"))
    }
    fn delete(&self, id: &str) -> Result<(), String> {
        match Self::entry(id)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(format!("Couldn't remove the key from the Keychain: {e}")),
        }
    }
}

/// For tests.
#[derive(Default)]
pub struct MemorySecrets(Mutex<HashMap<String, String>>);

impl Secrets for MemorySecrets {
    fn get(&self, id: &str) -> Option<String> {
        self.0.lock().unwrap().get(id).cloned()
    }
    fn set(&self, id: &str, secret: &str) -> Result<(), String> {
        self.0.lock().unwrap().insert(id.into(), secret.into());
        Ok(())
    }
    fn delete(&self, id: &str) -> Result<(), String> {
        self.0.lock().unwrap().remove(id);
        Ok(())
    }
}
