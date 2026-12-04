//! The chat's own tool server for agents (MCP over stdio), offering
//! `request_folder_access(path, reason)`. The app's executable runs it: the
//! supervisor adds `<exe> [args] --voltron-chat-mcp` to every chat's launch,
//! with the app's socket and the chat id in the environment, and the app's
//! `main` starts with `if tauri_plugin_voltron_chat::mcp::maybe_run() { return; }`.
//!
//! A call asks the app over its local socket (one JSON line each way: see
//! `access::AccessAsk` / `AccessReply`) and waits until the user answers (or
//! the app denies it because its turn or process ended). Each call waits on
//! its own thread, so a call still waiting never holds up the next message.

use std::io::{BufRead, BufReader, Write};
use std::os::unix::net::UnixStream;
use std::path::Path;
use std::sync::Mutex;

use serde_json::{json, Value};

use crate::access::{AccessAsk, AccessReply};

/// The tool server's name; Claude Code names its tools `mcp__voltron-chat__<tool>`.
pub const SERVER_NAME: &str = "voltron-chat";
/// The argument that runs the app's executable as this server.
pub const ARG: &str = "--voltron-chat-mcp";
/// The app's access socket.
pub const ENV_SOCKET: &str = "VOLTRON_CHAT_SOCKET";
/// The chat this server belongs to.
pub const ENV_CHAT: &str = "VOLTRON_CHAT_ID";
pub const TOOL: &str = "request_folder_access";
/// How long Codex lets a call to this server run (`tool_timeout_sec`): the
/// user may take a while to answer. Codex's own default is 60 s.
pub const TOOL_TIMEOUT_SECS: u64 = 86_400;

/// Runs the tool server on stdin/stdout when the process was started with
/// `--voltron-chat-mcp`, then returns `true` (the app should exit). Returns
/// `false` at once otherwise.
pub fn maybe_run() -> bool {
    if !std::env::args().any(|a| a == ARG) {
        return false;
    }
    let socket = std::env::var_os(ENV_SOCKET);
    let chat_id = std::env::var(ENV_CHAT).unwrap_or_default();
    let ask = |path: &str, reason: &str| -> Result<String, String> {
        let socket = socket
            .as_ref()
            .ok_or("Couldn't reach the app: it didn't say where to ask.")?;
        ask_app(Path::new(socket), &chat_id, path, reason).map(|r| r.message)
    };
    let stdin = std::io::stdin();
    serve(stdin.lock(), std::io::stdout(), &ask);
    true
}

/// Asks the app (over its socket) for access to `path`; blocks until the
/// user answers.
pub fn ask_app(
    socket: &Path,
    chat_id: &str,
    path: &str,
    reason: &str,
) -> Result<AccessReply, String> {
    let unreachable = |e: std::io::Error| format!("Couldn't reach the app: {e}");
    let mut stream = UnixStream::connect(socket).map_err(unreachable)?;
    let ask = AccessAsk {
        chat_id: chat_id.to_string(),
        path: path.to_string(),
        reason: reason.to_string(),
    };
    let line = serde_json::to_string(&ask).map_err(|e| e.to_string())?;
    writeln!(stream, "{line}")
        .and_then(|_| stream.flush())
        .map_err(unreachable)?;
    let mut reply = String::new();
    BufReader::new(stream)
        .read_line(&mut reply)
        .map_err(unreachable)?;
    serde_json::from_str(&reply)
        .map_err(|_| "Couldn't reach the app: it closed before answering.".to_string())
}

fn tools() -> Value {
    json!([{
        "name": TOOL,
        "description": "Ask the user for access to a folder outside this chat's folders. \
    The user sees the path and your reason and allows or denies it. An allowed folder is \
    added to the chat and becomes available from the user's next message.",
        "inputSchema": {"type": "object", "required": ["path", "reason"], "properties": {
            "path": {"type": "string", "description": "The folder's full path (absolute, or starting with ~)."},
            "reason": {"type": "string", "description": "One line: why you need it."}
        }}
    }])
}

/// The reply to one JSON-RPC message; `None` for notifications. `ask` asks
/// the user for (path, reason) and returns the text for the agent.
pub fn handle(msg: &Value, ask: &dyn Fn(&str, &str) -> Result<String, String>) -> Option<Value> {
    let id = msg.get("id")?.clone();
    let method = msg
        .get("method")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let params = msg.get("params").cloned().unwrap_or(Value::Null);
    let result = match method {
        "initialize" => json!({
            "protocolVersion": params.get("protocolVersion").cloned().unwrap_or(json!("2025-06-18")),
            "capabilities": {"tools": {}},
            "serverInfo": {"name": SERVER_NAME, "version": env!("CARGO_PKG_VERSION")}
        }),
        "ping" => json!({}),
        "tools/list" => json!({"tools": tools()}),
        "tools/call" => {
            let name = params
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or_default();
            let args = params.get("arguments").cloned().unwrap_or(json!({}));
            let text = |k: &str| args.get(k).and_then(Value::as_str).map(str::trim);
            let answer = match (name, text("path")) {
                (TOOL, Some(path)) if !path.is_empty() => ask(path, text("reason").unwrap_or("")),
                (TOOL, _) => Err("Give the folder's path.".to_string()),
                (other, _) => Err(format!("Unknown tool {other}.")),
            };
            match answer {
                Ok(t) => json!({"content": [{"type": "text", "text": t}]}),
                Err(e) => json!({"content": [{"type": "text", "text": e}], "isError": true}),
            }
        }
        _ => {
            return Some(json!({
                "jsonrpc": "2.0", "id": id,
                "error": {"code": -32601, "message": format!("Method not found: {method}")}
            }))
        }
    };
    Some(json!({"jsonrpc": "2.0", "id": id, "result": result}))
}

/// Serves MCP on `input`/`output` until `input` closes (then waits for the
/// calls still running). Tool calls run on their own threads, so replies can
/// come back out of order (JSON-RPC matches them by id).
pub fn serve(
    input: impl BufRead,
    output: impl Write + Send,
    ask: &(dyn Fn(&str, &str) -> Result<String, String> + Sync),
) {
    let output = Mutex::new(output);
    let write = |reply: Value| -> bool {
        let mut out = output.lock().unwrap_or_else(|e| e.into_inner());
        writeln!(out, "{reply}").and_then(|_| out.flush()).is_ok()
    };
    std::thread::scope(|scope| {
        for line in input.lines().map_while(Result::ok) {
            if line.trim().is_empty() {
                continue;
            }
            let msg = match serde_json::from_str::<Value>(&line) {
                Ok(msg) => msg,
                Err(_) => {
                    let parse_error = json!({
                        "jsonrpc": "2.0", "id": null,
                        "error": {"code": -32700, "message": "Parse error"}
                    });
                    if !write(parse_error) {
                        return;
                    }
                    continue;
                }
            };
            if msg.get("method").and_then(Value::as_str) == Some("tools/call") {
                let write = &write;
                scope.spawn(move || {
                    if let Some(r) = handle(&msg, ask) {
                        write(r);
                    }
                });
            } else if let Some(r) = handle(&msg, ask) {
                if !write(r) {
                    return;
                }
            }
        }
    });
}
