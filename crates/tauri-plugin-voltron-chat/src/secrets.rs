//! Where connection keys live: the macOS Keychain or the Linux Secret Service
//! in the app, memory in tests.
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

/// What a save says on Linux when no Secret Service answers (none running,
/// or locked). Keys are never kept in memory instead.
pub const NO_KEYRING: &str = "No system keyring is available. Connection keys are kept in a \
     Secret Service such as GNOME Keyring or KWallet: start and unlock one, then try again.";

/// The user-facing message for a keyring failure while trying to `action`.
/// `linux`: a store that can't be reached means no Secret Service.
fn keyring_error(action: &str, e: &keyring::Error, linux: bool) -> String {
    let unreachable = matches!(
        e,
        keyring::Error::PlatformFailure(_) | keyring::Error::NoStorageAccess(_)
    );
    if linux && unreachable {
        format!("{NO_KEYRING} ({e})")
    } else {
        let store = if linux {
            "the system keyring"
        } else {
            "the Keychain"
        };
        format!("Couldn't {action} in {store}: {e}")
    }
}

const LINUX: bool = cfg!(target_os = "linux");

/// The login Keychain on macOS, the Secret Service on Linux, through the
/// `keyring` crate.
pub struct KeychainSecrets;

impl KeychainSecrets {
    fn entry(id: &str) -> Result<keyring::Entry, String> {
        keyring::Entry::new(KEYCHAIN_SERVICE, id)
            .map_err(|e| keyring_error("open the key store", &e, LINUX))
    }
}

impl Secrets for KeychainSecrets {
    fn get(&self, id: &str) -> Option<String> {
        Self::entry(id).ok()?.get_password().ok()
    }
    fn set(&self, id: &str, secret: &str) -> Result<(), String> {
        Self::entry(id)?
            .set_password(secret)
            .map_err(|e| keyring_error("save the key", &e, LINUX))
    }
    fn delete(&self, id: &str) -> Result<(), String> {
        match Self::entry(id)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(keyring_error("remove the key", &e, LINUX)),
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_platform_key_store_is_not_the_in_memory_mock() {
        // keyring falls back to its mock (keys gone on quit) when a platform
        // store isn't compiled in; real stores keep keys until deleted.
        let builder = keyring::default::default_credential_builder();
        assert!(matches!(
            builder.persistence(),
            keyring::credential::CredentialPersistence::UntilDelete
        ));
    }

    fn unreachable() -> keyring::Error {
        keyring::Error::PlatformFailure("org.freedesktop.DBus.Error.ServiceUnknown".into())
    }

    #[test]
    fn a_missing_secret_service_on_linux_says_so() {
        let m = keyring_error("save the key", &unreachable(), true);
        assert!(m.starts_with(NO_KEYRING), "{m}");
        assert!(m.contains("ServiceUnknown"), "{m}");
        let locked = keyring::Error::NoStorageAccess("locked".into());
        assert!(keyring_error("save the key", &locked, true).starts_with(NO_KEYRING));
    }

    #[test]
    fn other_keyring_errors_name_the_action() {
        let m = keyring_error("save the key", &unreachable(), false);
        assert!(
            m.starts_with("Couldn't save the key in the Keychain:"),
            "{m}"
        );
        let bad = keyring::Error::Invalid("user".into(), "empty".into());
        let m = keyring_error("save the key", &bad, true);
        assert!(
            m.starts_with("Couldn't save the key in the system keyring:"),
            "{m}"
        );
    }

    #[cfg(target_os = "linux")]
    #[test]
    #[ignore = "needs a Secret Service"]
    fn key_saved_by_one_entry_is_read_by_a_new_entry() {
        let id = format!("voltron-chat-test-{}", ulid::Ulid::new());
        KeychainSecrets.set(&id, "s3cret").unwrap();
        assert_eq!(KeychainSecrets.get(&id).as_deref(), Some("s3cret"));
        KeychainSecrets.delete(&id).unwrap();
        assert_eq!(KeychainSecrets.get(&id), None);
    }
}
