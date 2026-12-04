use std::path::PathBuf;
use std::time::{Duration, Instant};

use tauri_plugin_voltron_chat::runtime::codex::status::{
    check_with, sign_in_with, Login, RuntimeModel,
};

fn fake() -> PathBuf {
    PathBuf::from(format!(
        "{}/tests/fake-codex-status.py",
        env!("CARGO_MANIFEST_DIR")
    ))
}

fn env(account: &str) -> Vec<(String, String)> {
    vec![("FAKE_ACCOUNT".into(), account.into())]
}

#[test]
fn signed_in_with_chatgpt_reports_the_plan_and_models_but_never_the_email() {
    let s = check_with(&fake(), &env("plus"), Duration::from_secs(10));
    assert!(s.installed && s.signed_in);
    assert_eq!(s.version.as_deref(), Some("0.169.0"));
    assert_eq!(s.plan.as_deref(), Some("plus"));
    assert_eq!(
        s.models,
        vec![
            RuntimeModel {
                id: "gpt-6.2-sol".into(),
                label: "GPT-6.2-Sol".into(),
                is_default: true
            },
            RuntimeModel {
                id: "gpt-6.2-astra".into(),
                label: "GPT-6.2-Astra".into(),
                is_default: false
            },
        ]
    );
    assert!(!serde_json::to_string(&s).unwrap().contains("example.com"));
}

#[test]
fn an_api_key_account_counts_as_signed_in() {
    let s = check_with(&fake(), &env("apikey"), Duration::from_secs(10));
    assert!(s.signed_in);
    assert_eq!(s.plan.as_deref(), Some("API key"));
}

#[test]
fn signed_out_has_no_models() {
    let s = check_with(&fake(), &env("none"), Duration::from_secs(10));
    assert!(s.installed && !s.signed_in);
    assert!(s.models.is_empty());
}

#[test]
fn a_silent_codex_times_out_instead_of_hanging() {
    let started = Instant::now();
    let s = check_with(&fake(), &env("silent"), Duration::from_millis(800));
    assert!(started.elapsed() < Duration::from_secs(5));
    assert!(s.installed && !s.signed_in);
}

#[test]
fn sign_in_reports_how_codex_login_ended() {
    let ok = vec![("FAKE_LOGIN_EXIT".to_string(), "0".to_string())];
    assert!(sign_in_with(&fake(), &ok, Duration::from_secs(10)).is_ok());
    let failed = vec![("FAKE_LOGIN_EXIT".to_string(), "1".to_string())];
    assert!(sign_in_with(&fake(), &failed, Duration::from_secs(10)).is_err());
}

/// Real Codex CLI: `cargo test -p forge-core --test codex_status -- --ignored --nocapture`.
#[test]
#[ignore]
fn real_codex_status() {
    let s = tauri_plugin_voltron_chat::runtime::codex::status::check(&voltron_env::login_path());
    println!("{s:?}");
    assert!(s.installed && s.signed_in && !s.models.is_empty());
}

#[test]
fn a_login_shows_its_url_and_can_be_cancelled() {
    let envs = vec![("FAKE_LOGIN_EXIT".to_string(), "wait".to_string())];
    let login = Login::start(&fake(), &envs).unwrap();
    let deadline = Instant::now() + Duration::from_secs(5);
    while login.url().is_none() {
        assert!(Instant::now() < deadline, "no URL captured");
        std::thread::sleep(Duration::from_millis(50));
    }
    assert_eq!(
        login.url().as_deref(),
        Some("https://auth.openai.com/oauth/authorize?client_id=x&state=y")
    );
    let waiter = {
        let login = login.clone();
        std::thread::spawn(move || login.wait(Duration::from_secs(30)))
    };
    std::thread::sleep(Duration::from_millis(200));
    let started = Instant::now();
    login.cancel();
    let result = waiter.join().unwrap();
    assert_eq!(result, Err("Sign-in cancelled.".to_string()));
    assert!(started.elapsed() < Duration::from_secs(5));
}
