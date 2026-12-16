//! The first Buzz Connect milestone: a local-only control window for an explicitly installed
//! Noscat CLI. The hosted Nostr.buzz webview can open the window but cannot run any CLI command.
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;

use serde_json::{json, Value};
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tauri::webview::NewWindowResponse;

const LABEL: &str = "buzz-connect";

#[derive(Default)]
pub struct Connect {
    executable: Option<PathBuf>,
    process: Option<Child>,
}

impl Connect {
    fn stop(&mut self) {
        if let Some(mut child) = self.process.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }

    fn running(&mut self) -> Result<bool, String> {
        match self.process.as_mut() {
            Some(child) => match child.try_wait().map_err(|e| e.to_string())? {
                None => Ok(true),
                Some(_) => {
                    self.process = None;
                    Ok(false)
                }
            },
            None => Ok(false),
        }
    }
}

impl Drop for Connect {
    fn drop(&mut self) { self.stop(); }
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

fn binary_path(value: &str) -> Result<PathBuf, String> {
    let path = Path::new(value.trim());
    if !path.is_absolute() {
        return Err("Enter an absolute path to your installed Noscat executable.".into());
    }
    let file = path.file_name().and_then(|n| n.to_str()).unwrap_or_default();
    if !matches!(file.to_ascii_lowercase().as_str(), "noscat" | "noscat.exe") || !path.is_file() {
        return Err("Select an existing noscat or noscat.exe executable.".into());
    }
    path.canonicalize().map_err(|e| e.to_string())
}

fn command(executable: &Path) -> Command {
    let mut cmd = Command::new(executable);
    // Never invoke a shell or inherit a web-supplied command line.
    // The app's mesh identity must not be overridden by the user's shell environment.
    cmd.env_remove("NOSCAT_IDENTITY").env_remove("NOSCAT_DIR");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    cmd.stdin(Stdio::null());
    cmd
}

fn output(mut cmd: Command) -> Result<String, String> {
    let result = cmd.output().map_err(|e| e.to_string())?;
    fn sanitize(bytes: &[u8]) -> String {
        String::from_utf8_lossy(&bytes[..bytes.len().min(32_768)])
            .chars().filter(|c| *c == '\n' || *c == '\t' || !c.is_control()).collect()
    }
    let stdout = sanitize(&result.stdout);
    let stderr = sanitize(&result.stderr);
    if !result.status.success() {
        return Err(if stderr.trim().is_empty() {
            format!("Noscat exited with {}. {}", result.status, stdout.trim())
        } else { stderr });
    }
    Ok(if stdout.trim().is_empty() { stderr } else { stdout })
}

fn mesh_command(executable: &Path, directory: &Path, args: &[&str]) -> Command {
    let mut cmd = command(executable);
    cmd.arg("--dir").arg(directory).args(args);
    cmd
}

fn valid_npub(value: &str) -> bool {
    value.len() == 63 && value.starts_with("npub1")
        && value[5..].bytes().all(|b| b"qpzry9x8gf2tvdw0s3jn54khce6mua7l".contains(&b))
}

fn valid_pairing(value: &str) -> bool {
    if valid_npub(value) { return true; }
    let Some(rest) = value.strip_prefix("noscat:") else { return false; };
    // The CLI may contact public relays while setting up default access rules.
    // Do not accept private-relay pairing URIs until that lifecycle is supported.
    valid_npub(rest)
}

fn restrict_access(exe: &Path, dir: &Path) -> Result<(), String> {
    // Phase one is device membership only. No incoming files, forwards or terminals.
    for group in ["send", "services", "control"] {
        output(mesh_command(exe, dir, &["deny", "everyone", group]))?;
    }
    Ok(())
}

fn execute(app: &AppHandle, action: &str, value: Option<String>, reachable: bool) -> Result<Value, String> {
    let state = app.state::<Mutex<Connect>>();
    let mut state = state.lock().map_err(|_| "Buzz Connect state unavailable".to_string())?;
    let running = state.running()?;
    match action {
        "status" => return Ok(json!({"configured": state.executable.is_some(), "running": running})),
        "configure" => {
            if running { return Err("Stop the mesh before changing the executable.".into()); }
            let path = binary_path(value.as_deref().unwrap_or_default())?;
            let mut check = command(&path);
            check.arg("--version");
            let version = output(check)?;
            if !version.to_ascii_lowercase().contains("noscat 0.10.") {
                return Err("This milestone requires Noscat 0.10.x.".into());
            }
            state.executable = Some(path);
            return Ok(json!({"output": version, "configured": true, "running": false}));
        }
        "stop" => {
            state.stop();
            return Ok(json!({"configured": state.executable.is_some(), "running": false}));
        }
        _ => {}
    }
    let exe = state.executable.clone().ok_or("Configure an installed Noscat executable first.")?;
    let directory = app.path().app_data_dir().map_err(|e| e.to_string())?.join("buzz-connect");
    std::fs::create_dir_all(&directory).map_err(|e| e.to_string())?;
    let argument = value.as_deref().unwrap_or_default().trim();
    let text = match action {
        "create" if !running => {
            restrict_access(&exe, &directory)?;
            output(mesh_command(&exe, &directory, &["mesh", "create", "Buzz Connect"]))?
        }
        "join" if !running && valid_pairing(argument) => {
            restrict_access(&exe, &directory)?;
            output(mesh_command(&exe, &directory, &["mesh", "join", argument, "--timeout", "60"]))?
        }
        "identity" => output(mesh_command(&exe, &directory, &["id"]))?,
        "requests" => output(mesh_command(&exe, &directory, &["mesh", "requests"]))?,
        "members" => output(mesh_command(&exe, &directory, &["mesh", "members"]))?,
        "pairing" => output(mesh_command(&exe, &directory, &["mesh", "qr"]))?,
        "invite" if running && valid_npub(argument) =>
            output(mesh_command(&exe, &directory, &["mesh", "invite", argument]))?,
        "remove" if valid_npub(argument) =>
            output(mesh_command(&exe, &directory, &["mesh", "remove", argument]))?,
        "start" if !running => {
            restrict_access(&exe, &directory)?;
            let args: &[&str] = if reachable { &["up", "--reachable"] } else { &["up"] };
            let child = mesh_command(&exe, &directory, args)
                .stdout(Stdio::null()).stderr(Stdio::null()).spawn().map_err(|e| e.to_string())?;
            state.process = Some(child);
            return Ok(json!({"configured": true, "running": state.running()?}));
        }
        _ => return Err("This action is unavailable in the current state, or the pairing code is invalid.".into()),
    };
    Ok(json!({"output": text, "configured": true, "running": state.running()?}))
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
        for allowed in [
            "tauri://localhost/index.html",
            "http://tauri.localhost/index.html",
            "https://tauri.localhost/index.html",
        ] {
            assert!(local_origin(&Url::parse(allowed).unwrap()));
        }
        for refused in [
            "https://nostr.buzz/",
            "http://localhost:8080/",
            "https://tauri.localhost:8443/",
            "https://tauri.localhost.evil.example/",
            "https://user@tauri.localhost/",
            "about:blank",
        ] {
            assert!(!local_origin(&Url::parse(refused).unwrap()));
        }
    }

    #[test]
    fn pairing_input_does_not_accept_cli_options_or_private_relay_hints() {
        // The CLI validates the cryptographic checksum; this boundary only accepts a public-key shape.
        let key = format!("npub1{}", "q".repeat(58));
        assert!(valid_npub(&key));
        assert!(valid_pairing(&key));
        assert!(valid_pairing(&format!("noscat:{key}")));
        assert!(!valid_pairing(&format!("noscat:{key}?relay=wss://example.test")));
        assert!(!valid_pairing("--accept-joins"));
        assert!(!valid_pairing("npub1invalid"));
        assert!(!valid_pairing(&format!("{key} --reachable")));
        assert!(!valid_npub(&format!("nsec1{}", "q".repeat(58))));
    }
}
