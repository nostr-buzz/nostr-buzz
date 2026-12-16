//! Buzz Connect's local-only window and private bundled agent bridge.
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
use std::sync::{Mutex, PoisonError};
use std::time::Duration;

use serde_json::{json, Value};
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tauri::webview::NewWindowResponse;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

const LABEL: &str = "buzz-connect";
const ENGINE: &str = if cfg!(windows) { "buzz-connect-agent.exe" } else { "buzz-connect-agent" };
// The engine's own waits: a relay publish takes up to 15 s, and Join waits
// up to 60 s for an invitation. Past these the engine counts as stuck.
const REPLY_WAIT: Duration = Duration::from_secs(90);
const JOIN_WAIT: Duration = Duration::from_secs(120);
const ENDED: &str = "Bundled Buzz Connect engine stopped unexpectedly.";
const STUCK: &str = "Buzz Connect stopped responding, so it was stopped. Start it again.";

/// The engine's pipes, held for a whole request: the file chooser, or a join
/// that waits a minute.
struct Agent {
    input: ChildStdin,
    replies: Receiver<String>,
}

/// The process is kept apart from the pipes, so Stop and quitting the app end
/// it at once instead of waiting for a request in flight. Killing it ends that
/// request too: its reply channel closes.
#[derive(Default)]
pub struct Connect {
    pipes: Mutex<Option<Agent>>,
    process: Mutex<Option<Child>>,
}

impl Connect {
    fn kill(&self) {
        let child = self.process.lock().unwrap_or_else(PoisonError::into_inner).take();
        if let Some(mut child) = child {
            let _ = child.kill();
            let _ = child.wait();
        }
    }

    fn running(&self) -> bool {
        let mut process = self.process.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(child) = process.as_mut() {
            if matches!(child.try_wait(), Ok(None)) { return true; }
            if let Some(mut child) = process.take() { let _ = child.wait(); }
        }
        false
    }

    /// One reply. An engine that doesn't answer in time is stopped, so a late
    /// reply can never be read as the answer to the next request.
    fn reply(&self, agent: &Agent, wait: Duration) -> Result<Value, String> {
        let line = match agent.replies.recv_timeout(wait) {
            Ok(line) => line,
            Err(RecvTimeoutError::Timeout) => {
                self.kill();
                return Err(STUCK.into());
            }
            Err(RecvTimeoutError::Disconnected) => return Err(ENDED.into()),
        };
        let reply: Value = serde_json::from_str(&line).map_err(|_| "Invalid engine response")?;
        if let Some(error) = reply["error"].as_str() { return Err(error.to_owned()); }
        Ok(reply)
    }

    fn request(&self, agent: &mut Agent, request: Value, wait: Duration) -> Result<Value, String> {
        writeln!(agent.input, "{}", request).and_then(|()| agent.input.flush()).map_err(|_| ENDED)?;
        let reply = self.reply(agent, wait)?;
        reply.get("result").cloned().ok_or("Missing engine response".into())
    }
}

fn local_origin(url: &Url) -> bool {
    if url.port().is_some() || !url.username().is_empty() || url.password().is_some() {
        return false;
    }
    match (url.scheme(), url.host_str()) {
        ("tauri", Some("localhost")) | ("http" | "https", Some("tauri.localhost")) => true,
        _ => false,
    }
}

#[tauri::command]
pub async fn open_connect(app: AppHandle, window: WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Not available from this window".into());
    }
    show_connect(&app)
}

pub fn show_connect(app: &AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(LABEL) {
        window.show().map_err(|e| e.to_string())?;
        return window.set_focus().map_err(|e| e.to_string());
    }
    WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("index.html".into()))
        .title("Buzz Connect")
        .inner_size(640.0, 790.0)
        .min_inner_size(380.0, 450.0)
        .on_navigation(local_origin)
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .build()
        .map_err(|e| e.to_string())?;
    Ok(())
}

fn valid_npub(value: &str) -> bool {
    value.len() == 63 && value.starts_with("npub1")
        && value[5..].bytes().all(|b| b"qpzry9x8gf2tvdw0s3jn54khce6mua7l".contains(&b))
}

fn binary_path() -> Result<PathBuf, String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let path = exe.parent().ok_or("Application directory unavailable")?.join(ENGINE);
    if !path.is_file() { return Err("The bundled Buzz Connect engine is missing. Repair or update the desktop app.".into()); }
    Ok(path)
}

fn directory(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("buzz-connect");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700)).map_err(|e| e.to_string())?;
    }
    Ok(dir)
}

fn start(connect: &Connect, app: &AppHandle, reachable: bool) -> Result<Agent, String> {
    let mut command = Command::new(binary_path()?);
    command.arg(directory(app)?);
    if reachable { command.arg("--reachable"); }
    command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let mut child = command.spawn().map_err(|e| e.to_string())?;
    let (Some(input), Some(output)) = (child.stdin.take(), child.stdout.take()) else {
        let _ = child.kill();
        let _ = child.wait();
        return Err("Engine pipes unavailable".into());
    };
    // Replies arrive through a channel so a wait can time out. The thread
    // ends when the engine does.
    let (sender, replies) = mpsc::channel();
    std::thread::spawn(move || {
        for line in BufReader::new(output).lines() {
            let Ok(line) = line else { break };
            if sender.send(line).is_err() { break; }
        }
    });
    *connect.process.lock().unwrap_or_else(PoisonError::into_inner) = Some(child);
    let agent = Agent { input, replies };
    match connect.reply(&agent, REPLY_WAIT) {
        Ok(reply) if reply["ok"] == true => Ok(agent),
        Ok(_) => {
            connect.kill();
            Err("Engine startup failed.".into())
        }
        Err(error) => {
            connect.kill();
            Err(error)
        }
    }
}

fn execute(app: &AppHandle, action: &str, value: Option<String>, reachable: bool) -> Result<Value, String> {
    let connect = app.state::<Connect>();
    if action == "stop" {
        // Never waits for a request in flight: killing the engine ends it.
        connect.kill();
        return Ok(json!({"running":false}));
    }
    if action == "inbox" {
        let inbox = directory(app)?.join("received");
        std::fs::create_dir_all(&inbox).map_err(|e| e.to_string())?;
        app.opener().open_path(inbox.to_string_lossy(), None::<&str>).map_err(|e| e.to_string())?;
        return Ok(json!({"running":connect.running(),"output":"Opened received files folder."}));
    }
    let mut pipes = connect.pipes.lock().map_err(|_| "Buzz Connect state unavailable")?;
    if !connect.running() {
        *pipes = None;
        match action {
            "start" => {
                let agent = pipes.insert(start(&connect, app, reachable)?);
                return connect.request(agent, json!({"action":"status"}), REPLY_WAIT);
            }
            "status" => return Ok(json!({"running":false,"available":binary_path().is_ok()})),
            _ => return Err("Start Buzz Connect first.".into()),
        }
    }
    let agent = pipes.as_mut().ok_or("Start Buzz Connect first.")?;
    let value = value.as_deref().unwrap_or_default().trim();
    let request = match action {
        "status" | "create" => json!({"action":action}),
        "join" if valid_npub(value.strip_prefix("noscat:").unwrap_or(value)) => json!({"action":action,"value":value}),
        "invite" | "remove" | "allow" | "deny" if valid_npub(value) => json!({"action":action,"value":value}),
        "cancel" if value.parse::<u64>().is_ok() => json!({"action":action,"value":value}),
        "send" if valid_npub(value) => {
            // Native chooser is the only source of file paths. The webview
            // cannot pass paths or request arbitrary reads or shell commands.
            let Some(file) = app.dialog().file().blocking_pick_file() else {
                return connect.request(agent, json!({"action":"status"}), REPLY_WAIT);
            };
            let path = file.into_path().map_err(|e| e.to_string())?;
            if !path.is_absolute() { return Err("Choose a local file.".into()); }
            let path = path.to_str().ok_or("Choose a file with a Unicode filename.")?;
            json!({"action":"send","value":value,"path":path})
        }
        _ => return Err("Action unavailable or device key invalid.".into()),
    };
    let wait = if action == "join" { JOIN_WAIT } else { REPLY_WAIT };
    connect.request(agent, request, wait)
}

#[tauri::command]
pub async fn connect_command(app: AppHandle, window: WebviewWindow, action: String, value: Option<String>, reachable: Option<bool>) -> Result<Value, String> {
    // The ACL is the first check; this is defense in depth. No website may run these operations.
    if window.label() != LABEL || !window.url().map(|url| local_origin(&url)).unwrap_or(false) {
        return Err("Buzz Connect commands require the local app window.".into());
    }
    tauri::async_runtime::spawn_blocking(move || execute(&app, &action, value, reachable.unwrap_or(false)))
        .await.map_err(|e| e.to_string())?
}

/// Runs on the main thread as the app quits. It takes only the process lock,
/// which no request holds while it waits, so quitting never hangs.
pub fn shutdown(app: &AppHandle) {
    app.state::<Connect>().kill();
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn local_window_origin_is_restricted() {
        for allowed in ["tauri://localhost/index.html", "http://tauri.localhost/index.html", "https://tauri.localhost/index.html"] {
            assert!(local_origin(&Url::parse(allowed).unwrap()));
        }
        for refused in ["https://nostr.buzz/", "http://localhost:8080/", "https://tauri.localhost:8443/", "https://tauri.localhost.evil.example/", "https://user@tauri.localhost/", "about:blank"] {
            assert!(!local_origin(&Url::parse(refused).unwrap()));
        }
    }
    #[test]
    fn pairing_input_rejects_cli_options_and_private_relay_hints() {
        let key = format!("npub1{}", "q".repeat(58));
        assert!(valid_npub(&key));
        assert!(!valid_npub(&format!("{key}?relay=wss://example.test")));
        assert!(!valid_npub("--accept-joins"));
        assert!(!valid_npub("npub1invalid"));
        assert!(!valid_npub(&format!("nsec1{}", "q".repeat(58))));
    }
}
