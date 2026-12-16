//! Buzz Connect's local-only window and private bundled agent bridge.
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::Mutex;

use serde_json::{json, Value};
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tauri::webview::NewWindowResponse;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

const LABEL: &str = "buzz-connect";
const ENGINE: &str = if cfg!(windows) { "buzz-connect-agent.exe" } else { "buzz-connect-agent" };

struct Agent {
    child: Child,
    input: ChildStdin,
    output: BufReader<ChildStdout>,
}

impl Agent {
    fn read(&mut self) -> Result<Value, String> {
        let mut line = String::new();
        if self.output.read_line(&mut line).map_err(|e| e.to_string())? == 0 {
            return Err("Bundled Buzz Connect engine stopped unexpectedly.".into());
        }
        let reply: Value = serde_json::from_str(&line).map_err(|_| "Invalid engine response")?;
        if let Some(error) = reply["error"].as_str() { return Err(error.to_owned()); }
        Ok(reply)
    }

    fn request(&mut self, request: Value) -> Result<Value, String> {
        writeln!(self.input, "{}", request).map_err(|e| e.to_string())?;
        self.input.flush().map_err(|e| e.to_string())?;
        let reply = self.read()?;
        reply.get("result").cloned().ok_or("Missing engine response".into())
    }
}

impl Drop for Agent {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[derive(Default)]
pub struct Connect {
    agent: Option<Agent>,
}

impl Connect {
    fn stop(&mut self) { self.agent = None; }

    fn running(&mut self) -> bool {
        if let Some(agent) = self.agent.as_mut() {
            if matches!(agent.child.try_wait(), Ok(None)) { return true; }
            self.stop();
        }
        false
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

fn start(app: &AppHandle, reachable: bool) -> Result<Agent, String> {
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
    let input = child.stdin.take().ok_or("Engine stdin unavailable")?;
    let output = BufReader::new(child.stdout.take().ok_or("Engine stdout unavailable")?);
    let mut agent = Agent { child, input, output };
    if agent.read()?["ok"] != true { return Err("Engine startup failed.".into()); }
    Ok(agent)
}

fn execute(app: &AppHandle, action: &str, value: Option<String>, reachable: bool) -> Result<Value, String> {
    let state = app.state::<Mutex<Connect>>();
    let mut state = state.lock().map_err(|_| "Buzz Connect state unavailable")?;
    let running = state.running();
    if action == "stop" {
        state.stop();
        return Ok(json!({"running":false}));
    }
    if action == "inbox" {
        let inbox = directory(app)?.join("received");
        std::fs::create_dir_all(&inbox).map_err(|e| e.to_string())?;
        app.opener().open_path(inbox.to_string_lossy(), None::<&str>).map_err(|e| e.to_string())?;
        return Ok(json!({"running":running,"output":"Opened received files folder."}));
    }
    if action == "start" && !running {
        state.agent = Some(start(app, reachable)?);
        return state.agent.as_mut().ok_or("Engine unavailable")?.request(json!({"action":"status"}));
    }
    if action == "status" && !running {
        return Ok(json!({"running":false,"available":binary_path().is_ok()}));
    }
    let value = value.as_deref().unwrap_or_default().trim();
    let agent = state.agent.as_mut().ok_or("Start Buzz Connect first.")?;
    let request = match action {
        "status" | "create" => json!({"action":action}),
        "join" if valid_npub(value.strip_prefix("noscat:").unwrap_or(value)) => json!({"action":action,"value":value}),
        "invite" | "remove" | "allow" | "deny" if valid_npub(value) => json!({"action":action,"value":value}),
        "cancel" if value.parse::<u64>().is_ok() => json!({"action":action,"value":value}),
        "send" if valid_npub(value) => {
            // Native chooser is the only source of file paths. The webview
            // cannot pass paths or request arbitrary reads or shell commands.
            let Some(file) = app.dialog().file().blocking_pick_file() else {
                return agent.request(json!({"action":"status"}));
            };
            let path = file.into_path().map_err(|e| e.to_string())?;
            if !path.is_absolute() { return Err("Choose a local file.".into()); }
            let path = path.to_str().ok_or("Choose a file with a Unicode filename.")?;
            json!({"action":"send","value":value,"path":path})
        }
        _ => return Err("Action unavailable or device key invalid.".into()),
    };
    agent.request(request)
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

pub fn shutdown(app: &AppHandle) {
    if let Ok(mut state) = app.state::<Mutex<Connect>>().lock() {
        state.stop();
    }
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
