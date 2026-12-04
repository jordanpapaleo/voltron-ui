use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::{Arc, Mutex};
use std::thread;

use tauri_plugin_voltron_chat::connections::{
    check, ApiStyle, ConnectionCheck, ConnectionDraft, SignIn,
};

const PATH: &str = "/usr/bin:/bin";

/// A one-shot HTTP server: answers the first request with `status` and `body`,
/// and records the request it saw.
fn serve(status: &str, body: &str) -> (String, Arc<Mutex<String>>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let seen = Arc::new(Mutex::new(String::new()));
    let (seen2, status, body) = (seen.clone(), status.to_string(), body.to_string());
    thread::spawn(move || {
        let (mut s, _) = listener.accept().unwrap();
        let mut buf = [0u8; 4096];
        let n = s.read(&mut buf).unwrap();
        *seen2.lock().unwrap() = String::from_utf8_lossy(&buf[..n]).into_owned();
        let _ = write!(
            s,
            "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        );
    });
    (url, seen)
}

fn draft(url: &str, style: ApiStyle, sign_in: SignIn) -> ConnectionDraft {
    ConnectionDraft {
        id: None,
        style,
        base_url: url.into(),
        sign_in,
        key: None,
    }
}

#[test]
fn anthropic_style_lists_models_with_the_placeholder_key() {
    let (url, seen) = serve(
        "200 OK",
        r#"{"data":[{"id":"claude-opus-5-5","display_name":"Claude Opus 5.5","created_at":"2026-11-15T00:00:00Z"},{"id":"gpt-6"}]}"#,
    );
    let status = check(
        &draft(
            &format!("{url}/anthropic"),
            ApiStyle::Anthropic,
            SignIn::None,
        ),
        None,
        PATH,
    );
    assert!(status.reachable, "{status:?}");
    assert_eq!(status.models.len(), 2);
    let request = seen.lock().unwrap().to_lowercase();
    assert!(
        request.starts_with("get /anthropic/v1/models "),
        "{request}"
    );
    assert!(request.contains("x-api-key: unused"), "{request}");
    assert!(
        request.contains("anthropic-version: 2023-06-01"),
        "{request}"
    );
}

#[test]
fn bearer_keys_reach_the_server() {
    let (url, seen) = serve("200 OK", r#"{"data":[{"id":"x-ai/grok-5"}]}"#);
    let status = check(
        &draft(&url, ApiStyle::Anthropic, SignIn::Bearer),
        Some("sk-or-9"),
        PATH,
    );
    assert!(status.reachable, "{status:?}");
    let request = seen.lock().unwrap().to_lowercase();
    assert!(
        request.contains("authorization: bearer sk-or-9"),
        "{request}"
    );
}

#[test]
fn openai_style_lists_base_slash_models() {
    let (url, seen) = serve(
        "200 OK",
        r#"{"object":"list","data":[{"id":"qwen3:8b","created":1}]}"#,
    );
    let status = check(
        &draft(&format!("{url}/v1"), ApiStyle::Openai, SignIn::ApiKey),
        Some("k1"),
        PATH,
    );
    assert!(status.reachable, "{status:?}");
    let request = seen.lock().unwrap().to_lowercase();
    assert!(request.starts_with("get /v1/models "), "{request}");
    assert!(request.contains("authorization: bearer k1"), "{request}");
    assert!(!request.contains("anthropic-version"), "{request}");
}

#[test]
fn a_missing_key_is_reported_without_a_request() {
    let status = check(
        &draft("https://api.x.ai/v1", ApiStyle::Openai, SignIn::Bearer),
        None,
        PATH,
    );
    assert!(!status.reachable);
    assert!(status.error.unwrap().contains("API key"));
}

#[test]
fn an_http_error_is_unreachable() {
    let (url, _) = serve("500 Internal Server Error", "{}");
    let status = check(&draft(&url, ApiStyle::Anthropic, SignIn::None), None, PATH);
    assert!(!status.reachable);
    assert!(status.error.unwrap().contains("Couldn't reach"));
}

#[test]
fn an_unreachable_keyless_endpoint_does_not_ask_about_a_key() {
    let (url, _) = serve("500 Internal Server Error", "{}");
    let error = check(&draft(&url, ApiStyle::Anthropic, SignIn::None), None, PATH)
        .error
        .unwrap();
    assert!(error.contains("Couldn't reach"), "{error}");
    assert!(error.contains("running"), "{error}");
    assert!(!error.contains("key"), "{error}");
    let (url, _) = serve("500 Internal Server Error", "{}");
    let error = check(
        &draft(&url, ApiStyle::Openai, SignIn::Bearer),
        Some("k"),
        PATH,
    )
    .error
    .unwrap();
    assert!(error.contains("the key"), "{error}");
}

#[test]
fn an_empty_listing_is_reported() {
    let (url, _) = serve("200 OK", r#"{"data":[]}"#);
    let status = check(&draft(&url, ApiStyle::Openai, SignIn::None), None, PATH);
    assert!(!status.reachable);
    assert!(status.error.unwrap().contains("no models"));
}

#[test]
fn a_closed_port_is_unreachable() {
    let port = {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        l.local_addr().unwrap().port()
    };
    let status: ConnectionCheck = check(
        &draft(
            &format!("http://127.0.0.1:{port}"),
            ApiStyle::Anthropic,
            SignIn::None,
        ),
        None,
        PATH,
    );
    assert!(!status.reachable);
    assert!(status.models.is_empty());
    assert!(status.error.is_some());
}

#[test]
fn a_remote_http_address_is_refused_without_a_request() {
    let status = check(
        &draft("http://gw.example.com", ApiStyle::Anthropic, SignIn::None),
        None,
        PATH,
    );
    assert!(!status.reachable);
    assert!(status.error.unwrap().contains("https"));
}
