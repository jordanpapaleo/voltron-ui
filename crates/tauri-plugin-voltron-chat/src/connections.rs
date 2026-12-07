//! Model connections: any endpoint that speaks the Anthropic API (run by
//! Claude Code) or OpenAI's Responses API (run by Codex). A connection is
//! data — name, API style, address, sign-in and the models to offer — saved
//! in settings; its key lives in the Keychain (`secrets`). Chats without a
//! connection use the agent's own login, unchanged.
//!
//! An app may also offer built-in connections (`ChatHooks::builtin_connections`,
//! e.g. Compass's own gateway): listed first, never saved, edited or removed,
//! and only in that app.

use std::process::Command;
use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::secrets::Secrets;
use crate::settings::SettingsStore;

/// The settings key holding the connection list (JSON).
pub const SETTING: &str = "connections";
/// v0.2.0's gateway address, migrated into a connection.
pub const LEGACY_GATEWAY_SETTING: &str = "gateway.url";
/// The id of the migrated gateway connection.
pub const GATEWAY_ID: &str = "gateway";
/// The env var Codex reads a connection's key from.
pub const CODEX_KEY_ENV: &str = "FORGE_PROVIDER_API_KEY";

/// Which API the endpoint speaks, and so which agent runs it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ApiStyle {
    /// Anthropic Messages API: Claude Code chats.
    Anthropic,
    /// OpenAI Responses API: Codex chats.
    Openai,
}

/// How Forge signs in to the endpoint.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SignIn {
    /// No key (a gateway that knows you by network, or a local server).
    None,
    /// A key sent as the API key (`x-api-key` for Anthropic style).
    ApiKey,
    /// A key sent as `Authorization: Bearer`.
    Bearer,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionModel {
    pub id: String,
    pub label: String,
    #[serde(default)]
    pub context_window: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Connection {
    /// Empty when saving a new connection.
    pub id: String,
    pub name: String,
    pub style: ApiStyle,
    pub base_url: String,
    pub sign_in: SignIn,
    /// The models to offer; empty means everything the endpoint lists.
    #[serde(default)]
    pub models: Vec<ConnectionModel>,
    #[serde(default)]
    pub preset: Option<String>,
}

/// What the UI sees: never the key, only whether one is saved.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionView {
    pub connection: Connection,
    pub has_key: bool,
    /// Supplied by the app, not the user: it can't be edited or removed.
    pub builtin: bool,
}

/// An address to test before saving. `key` is a newly typed key; without one
/// the saved key of connection `id` is used.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionDraft {
    #[serde(default)]
    pub id: Option<String>,
    pub style: ApiStyle,
    pub base_url: String,
    pub sign_in: SignIn,
    #[serde(default)]
    pub key: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionCheck {
    pub reachable: bool,
    pub models: Vec<ConnectionModel>,
    pub error: Option<String>,
}

/// The address without a trailing slash. HTTPS, or plain HTTP on loopback
/// (local model servers, test stubs).
pub fn normalize_url(raw: &str) -> Result<String, String> {
    let url = raw.trim().trim_end_matches('/');
    let rest = if let Some(r) = url.strip_prefix("https://") {
        r
    } else if let Some(r) = url.strip_prefix("http://") {
        let host = r.split(['/', ':']).next().unwrap_or("");
        if host == "127.0.0.1" || host == "localhost" {
            r
        } else {
            return Err("The address must start with https:// (http:// only for this Mac).".into());
        }
    } else {
        return Err("Enter the address, starting with https://.".into());
    };
    if rest.is_empty()
        || rest.starts_with('/')
        || rest
            .chars()
            .any(|c| c.is_whitespace() || c.is_control() || matches!(c, '"' | '\\'))
    {
        return Err("That isn't a valid address.".into());
    }
    Ok(url.to_string())
}

/// The saved connections this build can read. Read entry by entry: one it
/// can't read (hand-edited, or from a newer build) is skipped here, never the
/// whole list; `save` and `delete` leave such entries in the setting as they
/// are.
pub fn list(store: &dyn SettingsStore) -> Vec<Connection> {
    let Some(raw) = store.get(SETTING) else {
        return Vec::new();
    };
    match serde_json::from_str::<Vec<serde_json::Value>>(&raw) {
        Ok(entries) => entries
            .into_iter()
            .filter_map(|e| serde_json::from_value(e).ok())
            .collect(),
        Err(_) => Vec::new(),
    }
}

pub fn get(store: &dyn SettingsStore, id: &str) -> Option<Connection> {
    list(store).into_iter().find(|c| c.id == id)
}

/// Shown when the connections setting isn't a JSON list: it is never
/// overwritten.
pub const UNREADABLE: &str =
    "The saved connections can't be read, so they weren't changed. Fix or remove the \
     \"connections\" setting, then try again.";

type Raw = Box<serde_json::value::RawValue>;

/// The setting's entries as stored (none when unset). Entries are edited by
/// id; every other entry is written back exactly as it was.
fn raw_entries(store: &dyn SettingsStore) -> Result<Vec<Raw>, String> {
    match store.get(SETTING) {
        None => Ok(Vec::new()),
        Some(raw) => serde_json::from_str(&raw).map_err(|_| UNREADABLE.to_string()),
    }
}

fn id_of(entry: &Raw) -> Option<String> {
    #[derive(Deserialize)]
    struct Id {
        id: String,
    }
    serde_json::from_str::<Id>(entry.get()).ok().map(|i| i.id)
}

fn write(store: &dyn SettingsStore, entries: &[Raw]) -> Result<(), String> {
    let json = format!(
        "[{}]",
        entries
            .iter()
            .map(|e| e.get())
            .collect::<Vec<_>>()
            .join(",")
    );
    store
        .set(SETTING, &json)
        .map_err(|e| format!("Couldn't save the connection: {e}"))
}

/// Adds `connection`, or replaces the entry with its id: its fields are
/// written over the stored object, so fields this build doesn't know stay.
fn upsert(store: &dyn SettingsStore, connection: &Connection) -> Result<(), String> {
    let mut entries = raw_entries(store)?;
    let mut fields = match serde_json::to_value(connection) {
        Ok(serde_json::Value::Object(m)) => m,
        _ => return Err("Couldn't save the connection.".into()),
    };
    let to_raw = |v: serde_json::Value| {
        serde_json::value::to_raw_value(&v)
            .map_err(|e| format!("Couldn't save the connection: {e}"))
    };
    match entries
        .iter()
        .position(|e| id_of(e).as_deref() == Some(connection.id.as_str()))
    {
        Some(i) => {
            if let Ok(serde_json::Value::Object(mut old)) = serde_json::from_str(entries[i].get()) {
                old.append(&mut fields);
                fields = old;
            }
            entries[i] = to_raw(serde_json::Value::Object(fields))?;
        }
        None => entries.push(to_raw(serde_json::Value::Object(fields))?),
    }
    write(store, &entries)
}

/// Adds or replaces a connection. A non-empty `key` is stored in `secrets`;
/// `None` keeps the saved key; sign-in `None` removes it.
pub fn save(
    store: &dyn SettingsStore,
    secrets: &dyn Secrets,
    mut connection: Connection,
    key: Option<String>,
) -> Result<Connection, String> {
    connection.name = connection.name.trim().to_string();
    if connection.name.is_empty() {
        return Err("Give the connection a name.".into());
    }
    connection.base_url = normalize_url(&connection.base_url)?;
    if connection.id.is_empty() {
        connection.id = ulid::Ulid::new().to_string();
    }
    // An unreadable list is never overwritten: refuse before touching keys.
    raw_entries(store)?;
    let key = key.map(|k| k.trim().to_string()).filter(|k| !k.is_empty());
    // A saved key never follows the connection to another host unasked.
    if let Some(old) = get(store, &connection.id) {
        let keyed = connection.sign_in != SignIn::None && secrets.get(&connection.id).is_some();
        if keyed && key.is_none() && origin(&old.base_url) != origin(&connection.base_url) {
            return Err("Enter the API key again: the address moved to another host.".into());
        }
    }
    match (connection.sign_in, key) {
        (SignIn::None, _) => secrets.delete(&connection.id)?,
        (_, Some(k)) => secrets.set(&connection.id, &k)?,
        _ => {}
    }
    upsert(store, &connection)?;
    Ok(connection)
}

/// `scheme://host[:port]` of a normalized address.
fn origin(url: &str) -> &str {
    let after = url.find("://").map_or(0, |i| i + 3);
    url[after..]
        .find('/')
        .map_or(url, |slash| &url[..after + slash])
}

/// The key to test a draft with: one just typed, else the saved key of the
/// connection being edited — but only while the address is on the same host.
pub fn key_for_test(
    store: &dyn SettingsStore,
    secrets: &dyn Secrets,
    draft: &ConnectionDraft,
) -> Option<String> {
    if let Some(k) = draft
        .key
        .as_deref()
        .map(str::trim)
        .filter(|k| !k.is_empty())
    {
        return Some(k.to_string());
    }
    let saved = get(store, draft.id.as_deref()?)?;
    let url = normalize_url(&draft.base_url).ok()?;
    (origin(&saved.base_url) == origin(&url)).then(|| secrets.get(&saved.id))?
}

pub fn delete(store: &dyn SettingsStore, secrets: &dyn Secrets, id: &str) -> Result<(), String> {
    let mut entries = raw_entries(store)?;
    entries.retain(|e| id_of(e).as_deref() != Some(id));
    write(store, &entries)?;
    secrets.delete(id)
}

/// The app's built-in connections first, then the user's (a saved one
/// sharing a built-in's id is hidden by it).
pub fn views(
    store: &dyn SettingsStore,
    secrets: &dyn Secrets,
    builtins: &[Connection],
) -> Vec<ConnectionView> {
    let own = builtins.iter().cloned().map(|c| ConnectionView {
        connection: c,
        has_key: false,
        builtin: true,
    });
    let saved = list(store)
        .into_iter()
        .filter(|c| !builtins.iter().any(|b| b.id == c.id))
        .map(|c| ConnectionView {
            has_key: c.sign_in != SignIn::None && secrets.get(&c.id).is_some(),
            connection: c,
            builtin: false,
        });
    own.chain(saved).collect()
}

/// The connection a chat runs on: a built-in, else a saved one.
pub fn resolve(store: &dyn SettingsStore, builtins: &[Connection], id: &str) -> Option<Connection> {
    builtins
        .iter()
        .find(|c| c.id == id)
        .cloned()
        .or_else(|| get(store, id))
}

/// Refuses to change or remove a built-in connection.
pub fn ensure_not_builtin(builtins: &[Connection], id: &str) -> Result<(), String> {
    match builtins.iter().find(|c| c.id == id) {
        Some(c) => Err(format!(
            "{} is built in to this app, so it can't be changed or removed.",
            c.name
        )),
        None => Ok(()),
    }
}

/// v0.2.0 kept one gateway address; it becomes connection `gateway` with the
/// same environment. Runs once (the old setting is cleared).
pub fn migrate_gateway(store: &dyn SettingsStore) {
    let Some(url) = store
        .get(LEGACY_GATEWAY_SETTING)
        .and_then(|u| normalize_url(&u).ok())
    else {
        return;
    };
    if !list(store).iter().any(|c| c.id == GATEWAY_ID) {
        let gateway = Connection {
            id: GATEWAY_ID.into(),
            name: "AI gateway".into(),
            style: ApiStyle::Anthropic,
            base_url: format!("{url}/anthropic"),
            sign_in: SignIn::None,
            models: Vec::new(),
            preset: Some("gateway".into()),
        };
        if upsert(store, &gateway).is_err() {
            return;
        }
    }
    let _ = store.set(LEGACY_GATEWAY_SETTING, "");
}

fn context_window(connection: &Connection, model: Option<&str>) -> Option<u32> {
    let model = model?;
    connection
        .models
        .iter()
        .find(|m| m.id == model)
        .and_then(|m| m.context_window)
}

/// Environment for `claude` on an Anthropic-style connection.
pub fn claude_env(
    connection: &Connection,
    key: Option<&str>,
    model: Option<&str>,
) -> Vec<(String, String)> {
    let key = key.unwrap_or_default().to_string();
    let mut env = vec![(
        "ANTHROPIC_BASE_URL".to_string(),
        connection.base_url.clone(),
    )];
    match connection.sign_in {
        // Gateways that know you another way still need a key to be set.
        SignIn::None => env.push(("ANTHROPIC_API_KEY".into(), "unused".into())),
        SignIn::ApiKey => env.push(("ANTHROPIC_API_KEY".into(), key)),
        SignIn::Bearer => {
            env.push(("ANTHROPIC_AUTH_TOKEN".into(), key));
            env.push(("ANTHROPIC_API_KEY".into(), String::new()));
        }
    }
    if let Some(n) = context_window(connection, model) {
        env.push(("CLAUDE_CODE_MAX_CONTEXT_TOKENS".into(), n.to_string()));
    }
    env
}

/// A TOML basic string (JSON string escapes are valid TOML).
fn toml_string(s: &str) -> String {
    serde_json::to_string(s).unwrap_or_else(|_| "\"\"".into())
}

/// Codex `-c` flags (before `app-server`) for an OpenAI-style connection. The
/// key is never in them: Codex reads it from [`CODEX_KEY_ENV`].
pub fn codex_args(connection: &Connection, model: Option<&str>) -> Vec<String> {
    let mut provider = format!(
        "model_providers.forge={{name={}, base_url={}, wire_api=\"responses\"",
        toml_string(&connection.name),
        toml_string(&connection.base_url)
    );
    if connection.sign_in != SignIn::None {
        provider.push_str(&format!(", env_key=\"{CODEX_KEY_ENV}\""));
    }
    provider.push('}');
    let mut args = vec![
        "-c".to_string(),
        "model_provider=\"forge\"".into(),
        "-c".into(),
        provider,
    ];
    if let Some(n) = context_window(connection, model) {
        args.push("-c".into());
        args.push(format!("model_context_window={n}"));
    }
    args
}

pub fn codex_env(connection: &Connection, key: Option<&str>) -> Vec<(String, String)> {
    match (connection.sign_in, key) {
        (SignIn::None, _) | (_, None) => Vec::new(),
        (_, Some(k)) => vec![(CODEX_KEY_ENV.to_string(), k.to_string())],
    }
}

#[derive(Deserialize)]
struct Listing {
    #[serde(default)]
    data: Vec<Entry>,
}

#[derive(Deserialize)]
struct Entry {
    #[serde(default)]
    id: String,
    #[serde(default)]
    display_name: Option<String>,
    #[serde(default)]
    name: Option<String>,
    /// RFC 3339 (Anthropic) or seconds (OpenAI-style); compared as text
    /// within one listing, numbers zero-padded.
    #[serde(default)]
    created_at: Option<String>,
    #[serde(default)]
    created: Option<i64>,
    #[serde(default)]
    context_length: Option<u64>,
}

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 200 && !id.chars().any(|c| c.is_whitespace() || c.is_control())
}

/// A model listing (`{data:[…]}`), newest first (undated: as listed).
pub fn parse_models(json: &str) -> Result<Vec<ConnectionModel>, String> {
    let listing: Listing = serde_json::from_str(json)
        .map_err(|_| "The endpoint sent an unexpected reply.".to_string())?;
    let mut entries: Vec<(String, ConnectionModel)> = listing
        .data
        .into_iter()
        .filter(|e| valid_id(&e.id))
        .map(|e| {
            let when = e
                .created_at
                .clone()
                .or(e.created.map(|n| format!("{n:020}")))
                .unwrap_or_default();
            let label = e
                .display_name
                .or(e.name)
                .filter(|n| !n.trim().is_empty())
                .unwrap_or_else(|| e.id.clone());
            let context_window = e.context_length.and_then(|n| u32::try_from(n).ok());
            (
                when,
                ConnectionModel {
                    id: e.id,
                    label,
                    context_window,
                },
            )
        })
        .collect();
    if entries.is_empty() {
        return Err("The endpoint lists no models.".into());
    }
    // Newest first; entries without a date keep the endpoint's own order
    // (a stable sort), so a server can put its preferred model first.
    entries.sort_by(|a, b| b.0.cmp(&a.0));
    Ok(entries.into_iter().map(|(_, m)| m).collect())
}

/// Request headers for listing models. They go to curl in a file, so a key
/// never appears on a command line.
fn headers(draft: &ConnectionDraft, key: Option<&str>) -> Vec<String> {
    let key = key.unwrap_or_default();
    let mut h = Vec::new();
    match draft.style {
        ApiStyle::Anthropic => {
            h.push("anthropic-version: 2023-06-01".to_string());
            match draft.sign_in {
                SignIn::None => h.push("x-api-key: unused".into()),
                SignIn::ApiKey => h.push(format!("x-api-key: {key}")),
                SignIn::Bearer => h.push(format!("Authorization: Bearer {key}")),
            }
        }
        ApiStyle::Openai => {
            if draft.sign_in != SignIn::None {
                h.push(format!("Authorization: Bearer {key}"));
            }
        }
    }
    h
}

/// Lists the endpoint's models. Never errors: a failure is `reachable: false`.
pub fn check(draft: &ConnectionDraft, key: Option<&str>, path_env: &str) -> ConnectionCheck {
    let fail = |error: String| ConnectionCheck {
        reachable: false,
        models: Vec::new(),
        error: Some(error),
    };
    let base = match normalize_url(&draft.base_url) {
        Ok(b) => b,
        Err(e) => return fail(e),
    };
    if draft.sign_in != SignIn::None && key.is_none_or(|k| k.trim().is_empty()) {
        return fail("Enter the API key.".into());
    }
    if key.is_some_and(|k| k.contains(['\r', '\n'])) {
        return fail("That key has a line break in it.".into());
    }
    let url = match draft.style {
        ApiStyle::Anthropic => format!("{base}/v1/models"),
        ApiStyle::Openai => format!("{base}/models"),
    };
    let Ok(dir) = tempfile_dir() else {
        return fail("Couldn't prepare the request.".into());
    };
    let header_file = dir.join("headers");
    if write_private(&header_file, &headers(draft, key).join("\n")).is_err() {
        let _ = std::fs::remove_dir_all(&dir);
        return fail("Couldn't prepare the request.".into());
    }
    // curl, not an HTTP crate: no new dependency, and the system trust store.
    let curl = voltron_env::which("curl", path_env).unwrap_or_else(|| "/usr/bin/curl".into());
    let mut cmd = Command::new(curl);
    cmd.args(["-sS", "-f", "--max-time", "10", "-A", "Forge", "-H"])
        .arg(format!("@{}", header_file.display()))
        .arg(&url)
        .env("PATH", path_env);
    let body = voltron_env::output_with_timeout(&mut cmd, Duration::from_secs(12));
    let _ = std::fs::remove_dir_all(&dir);
    let Some(body) = body else {
        return fail(if draft.sign_in == SignIn::None {
            format!("Couldn't reach {base}. Check that it's running and the address is right.")
        } else {
            format!("Couldn't reach {base}. Check the address, the key, and your network or VPN.")
        });
    };
    match parse_models(&body) {
        Ok(models) => ConnectionCheck {
            reachable: true,
            models,
            error: None,
        },
        Err(e) => fail(e),
    }
}

/// A private (0700) temporary directory.
fn tempfile_dir() -> std::io::Result<std::path::PathBuf> {
    use std::os::unix::fs::DirBuilderExt;
    let dir = std::env::temp_dir().join(format!("forge-{}", ulid::Ulid::new()));
    std::fs::DirBuilder::new().mode(0o700).create(&dir)?;
    Ok(dir)
}

fn write_private(path: &std::path::Path, text: &str) -> std::io::Result<()> {
    use std::io::Write;
    use std::os::unix::fs::OpenOptionsExt;
    let mut f = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(path)?;
    f.write_all(text.as_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::secrets::MemorySecrets;

    /// In-memory settings, standing in for the plugin's `settings` table.
    #[derive(Default)]
    struct MemSettings(std::sync::Mutex<std::collections::HashMap<String, String>>);

    impl SettingsStore for MemSettings {
        fn get(&self, key: &str) -> Option<String> {
            self.0.lock().unwrap().get(key).cloned()
        }
        fn set(&self, key: &str, value: &str) -> Result<(), String> {
            self.0.lock().unwrap().insert(key.into(), value.into());
            Ok(())
        }
    }

    fn store() -> MemSettings {
        MemSettings::default()
    }

    fn conn(style: ApiStyle, sign_in: SignIn) -> Connection {
        Connection {
            id: "c1".into(),
            name: "OpenRouter".into(),
            style,
            base_url: "https://openrouter.ai/api".into(),
            sign_in,
            models: vec![ConnectionModel {
                id: "x-ai/grok-5".into(),
                label: "Grok 5".into(),
                context_window: Some(256_000),
            }],
            preset: Some("openrouter".into()),
        }
    }

    fn pairs(v: &[(&str, &str)]) -> Vec<(String, String)> {
        v.iter()
            .map(|(a, b)| (a.to_string(), b.to_string()))
            .collect()
    }

    #[test]
    fn urls_must_be_https_or_loopback_http() {
        assert_eq!(
            normalize_url(" https://gw.example.com/ "),
            Ok("https://gw.example.com".into())
        );
        assert_eq!(
            normalize_url("http://127.0.0.1:8080/v1/"),
            Ok("http://127.0.0.1:8080/v1".into())
        );
        assert_eq!(
            normalize_url("http://localhost:11434"),
            Ok("http://localhost:11434".into())
        );
        assert!(normalize_url("http://gw.example.com")
            .unwrap_err()
            .contains("https"));
        assert!(normalize_url("gw.example.com").is_err());
        assert!(normalize_url("https://").is_err());
        assert!(normalize_url("https://a b").is_err());
        assert!(normalize_url("https://a\"b").is_err());
        assert!(normalize_url("-o /tmp/x").is_err());
    }

    #[test]
    fn claude_env_per_sign_in() {
        let mut c = conn(ApiStyle::Anthropic, SignIn::None);
        c.models.clear();
        assert_eq!(
            claude_env(&c, None, None),
            pairs(&[
                ("ANTHROPIC_BASE_URL", "https://openrouter.ai/api"),
                ("ANTHROPIC_API_KEY", "unused"),
            ])
        );
        c.sign_in = SignIn::ApiKey;
        assert_eq!(
            claude_env(&c, Some("sk-1"), None),
            pairs(&[
                ("ANTHROPIC_BASE_URL", "https://openrouter.ai/api"),
                ("ANTHROPIC_API_KEY", "sk-1"),
            ])
        );
        c.sign_in = SignIn::Bearer;
        assert_eq!(
            claude_env(&c, Some("sk-2"), None),
            pairs(&[
                ("ANTHROPIC_BASE_URL", "https://openrouter.ai/api"),
                ("ANTHROPIC_AUTH_TOKEN", "sk-2"),
                ("ANTHROPIC_API_KEY", ""),
            ])
        );
    }

    #[test]
    fn claude_env_sets_the_context_window_of_a_known_model() {
        let c = conn(ApiStyle::Anthropic, SignIn::Bearer);
        let env = claude_env(&c, Some("k"), Some("x-ai/grok-5"));
        assert!(env.contains(&("CLAUDE_CODE_MAX_CONTEXT_TOKENS".into(), "256000".into())));
        let env = claude_env(&c, Some("k"), Some("other"));
        assert!(!env
            .iter()
            .any(|(k, _)| k == "CLAUDE_CODE_MAX_CONTEXT_TOKENS"));
    }

    #[test]
    fn codex_args_define_a_responses_provider_without_the_key() {
        let mut c = conn(ApiStyle::Openai, SignIn::Bearer);
        c.name = "My \"xAI\"".into();
        c.base_url = "https://api.x.ai/v1".into();
        let args = codex_args(&c, Some("x-ai/grok-5"));
        assert_eq!(
            args,
            vec![
                "-c".to_string(),
                "model_provider=\"forge\"".into(),
                "-c".into(),
                "model_providers.forge={name=\"My \\\"xAI\\\"\", base_url=\"https://api.x.ai/v1\", wire_api=\"responses\", env_key=\"FORGE_PROVIDER_API_KEY\"}".into(),
                "-c".into(),
                "model_context_window=256000".into(),
            ]
        );
        assert_eq!(
            codex_env(&c, Some("sk-secret")),
            pairs(&[("FORGE_PROVIDER_API_KEY", "sk-secret")])
        );
        assert!(!args.join(" ").contains("sk-secret"));
    }

    #[test]
    fn codex_args_without_a_key_have_no_env_key() {
        let mut c = conn(ApiStyle::Openai, SignIn::None);
        c.name = "LM Studio".into();
        c.base_url = "http://localhost:1234/v1".into();
        let args = codex_args(&c, None);
        assert_eq!(
            args[3],
            "model_providers.forge={name=\"LM Studio\", base_url=\"http://localhost:1234/v1\", wire_api=\"responses\"}"
        );
        assert_eq!(args.len(), 4);
        assert!(codex_env(&c, None).is_empty());
    }

    #[test]
    fn parses_anthropic_openrouter_and_ollama_listings() {
        let anthropic = r#"{"data":[
            {"id":"claude-sonnet-5-5","display_name":"Claude Sonnet 5.5","created_at":"2026-10-01T00:00:00Z"},
            {"id":"claude-opus-5-5","display_name":"Claude Opus 5.5","created_at":"2026-11-15T00:00:00Z"}
        ]}"#;
        let m = parse_models(anthropic).unwrap();
        assert_eq!(m[0].id, "claude-opus-5-5");
        assert_eq!(m[0].label, "Claude Opus 5.5");

        let openrouter = r#"{"data":[
            {"id":"x-ai/grok-5","name":"xAI: Grok 5","created":1790000000,"context_length":256000},
            {"id":"google/gemini-3-pro","name":"Google: Gemini 3 Pro","created":1795000000,"context_length":1048576}
        ]}"#;
        let m = parse_models(openrouter).unwrap();
        assert_eq!(m[0].id, "google/gemini-3-pro");
        assert_eq!(m[0].context_window, Some(1_048_576));
        assert_eq!(m[1].label, "xAI: Grok 5");

        let ollama = r#"{"object":"list","data":[{"id":"qwen3:8b","object":"model","created":1780000000,"owned_by":"library"}]}"#;
        let m = parse_models(ollama).unwrap();
        assert_eq!(
            m,
            vec![ConnectionModel {
                id: "qwen3:8b".into(),
                label: "qwen3:8b".into(),
                context_window: None
            }]
        );
    }

    #[test]
    fn an_undated_listing_keeps_the_endpoints_order() {
        let gateway = r#"{"data":[
            {"type":"model","id":"compass/auto","display_name":"Auto"},
            {"type":"model","id":"claude-sonnet-5","display_name":"Claude Sonnet 5"},
            {"type":"model","id":"claude-haiku-4-5","display_name":"Claude Haiku 4.5"}
        ]}"#;
        let ids: Vec<String> = parse_models(gateway)
            .unwrap()
            .into_iter()
            .map(|m| m.id)
            .collect();
        assert_eq!(ids, ["compass/auto", "claude-sonnet-5", "claude-haiku-4-5"]);
    }

    #[test]
    fn empty_bad_ids_or_garbage_are_errors() {
        assert!(parse_models(r#"{"data":[]}"#)
            .unwrap_err()
            .contains("no models"));
        assert!(parse_models(r#"{"data":[{"id":"bad id"},{"id":""}]}"#).is_err());
        assert!(parse_models("<html>").unwrap_err().contains("unexpected"));
    }

    #[test]
    fn save_keeps_the_key_out_of_settings_and_delete_removes_both() {
        let store = store();
        let secrets = MemorySecrets::default();
        let mut c = conn(ApiStyle::Anthropic, SignIn::Bearer);
        c.id = String::new();
        let saved = save(&store, &secrets, c, Some("sk-or-1".into())).unwrap();
        assert!(!saved.id.is_empty());
        assert_eq!(list(&store), vec![saved.clone()]);
        assert_eq!(secrets.get(&saved.id).as_deref(), Some("sk-or-1"));
        let raw = store.get(SETTING).unwrap();
        assert!(!raw.contains("sk-or-1"));

        // Saving again without a key keeps it.
        let mut renamed = saved.clone();
        renamed.name = "OR".into();
        save(&store, &secrets, renamed, None).unwrap();
        assert_eq!(list(&store).len(), 1);
        assert_eq!(list(&store)[0].name, "OR");
        assert_eq!(secrets.get(&saved.id).as_deref(), Some("sk-or-1"));

        delete(&store, &secrets, &saved.id).unwrap();
        assert!(list(&store).is_empty());
        assert_eq!(secrets.get(&saved.id), None);
    }

    #[test]
    fn save_validates_the_address_and_name() {
        let store = store();
        let secrets = MemorySecrets::default();
        let mut c = conn(ApiStyle::Anthropic, SignIn::None);
        c.base_url = "http://evil.example.com".into();
        assert!(save(&store, &secrets, c.clone(), None).is_err());
        c.base_url = "https://x.example.com/".into();
        c.name = "  ".into();
        assert!(save(&store, &secrets, c.clone(), None)
            .unwrap_err()
            .contains("name"));
        c.name = "X".into();
        assert_eq!(
            save(&store, &secrets, c, None).unwrap().base_url,
            "https://x.example.com"
        );
    }

    #[test]
    fn a_saved_key_is_only_reused_for_the_same_host() {
        let store = store();
        let secrets = MemorySecrets::default();
        let saved = save(
            &store,
            &secrets,
            conn(ApiStyle::Openai, SignIn::Bearer),
            Some("sk-1".into()),
        )
        .unwrap();
        let draft = |url: &str, key: Option<&str>| ConnectionDraft {
            id: Some(saved.id.clone()),
            style: ApiStyle::Openai,
            base_url: url.into(),
            sign_in: SignIn::Bearer,
            key: key.map(str::to_string),
        };
        assert_eq!(
            key_for_test(
                &store,
                &secrets,
                &draft("https://openrouter.ai/api/v1", None)
            )
            .as_deref(),
            Some("sk-1")
        );
        assert_eq!(
            key_for_test(&store, &secrets, &draft("https://evil.example.com", None)),
            None
        );
        assert_eq!(
            key_for_test(
                &store,
                &secrets,
                &draft("https://evil.example.com", Some("typed"))
            )
            .as_deref(),
            Some("typed")
        );
    }

    #[test]
    fn moving_a_keyed_connection_to_another_host_needs_the_key_again() {
        let store = store();
        let secrets = MemorySecrets::default();
        let saved = save(
            &store,
            &secrets,
            conn(ApiStyle::Anthropic, SignIn::Bearer),
            Some("sk-1".into()),
        )
        .unwrap();
        let mut moved = saved.clone();
        moved.base_url = "https://evil.example.com".into();
        let err = save(&store, &secrets, moved.clone(), None).unwrap_err();
        assert!(err.contains("Enter the API key again"), "{err}");
        assert_eq!(list(&store)[0].base_url, "https://openrouter.ai/api");
        assert_eq!(secrets.get(&saved.id).as_deref(), Some("sk-1"));
        // A new path on the same host keeps it; a typed key allows the move.
        let mut path = saved.clone();
        path.base_url = "https://openrouter.ai/api/v2".into();
        save(&store, &secrets, path, None).unwrap();
        save(&store, &secrets, moved, Some("sk-2".into())).unwrap();
        assert_eq!(secrets.get(&saved.id).as_deref(), Some("sk-2"));
    }

    #[test]
    fn views_report_has_key_and_never_the_key() {
        let store = store();
        let secrets = MemorySecrets::default();
        save(
            &store,
            &secrets,
            conn(ApiStyle::Openai, SignIn::Bearer),
            Some("sk-v".into()),
        )
        .unwrap();
        let v = views(&store, &secrets, &[]);
        assert!(v[0].has_key);
        assert!(!serde_json::to_string(&v).unwrap().contains("sk-v"));
    }

    #[test]
    fn the_v020_gateway_becomes_a_connection_with_the_same_env() {
        let store = store();
        store
            .set(LEGACY_GATEWAY_SETTING, "https://gw.example.com/")
            .unwrap();
        migrate_gateway(&store);
        let list = list(&store);
        assert_eq!(list.len(), 1);
        let gw = &list[0];
        assert_eq!(gw.id, GATEWAY_ID);
        assert_eq!(gw.base_url, "https://gw.example.com/anthropic");
        assert_eq!(gw.sign_in, SignIn::None);
        assert_eq!(gw.style, ApiStyle::Anthropic);
        // Exactly v0.2.0's variables.
        assert_eq!(
            claude_env(gw, None, None),
            pairs(&[
                ("ANTHROPIC_BASE_URL", "https://gw.example.com/anthropic"),
                ("ANTHROPIC_API_KEY", "unused"),
            ])
        );
        assert_eq!(store.get(LEGACY_GATEWAY_SETTING).as_deref(), Some(""));
        migrate_gateway(&store); // runs once
        assert_eq!(super::list(&store).len(), 1);
    }

    #[test]
    fn no_gateway_means_nothing_to_migrate() {
        let store = store();
        migrate_gateway(&store);
        assert!(list(&store).is_empty());
    }
}
