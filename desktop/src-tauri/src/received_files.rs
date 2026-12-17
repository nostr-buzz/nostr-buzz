//! Save verified WebRTC files from the hosted site without relying on WebView blob downloads.
//! The site never supplies a destination path or gets general filesystem/opener permissions.
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

use tauri::{AppHandle, Manager, WebviewWindow};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_opener::OpenerExt;
use tempfile::NamedTempFile;

const MAX_BYTES: u64 = 128 * 1024 * 1024;
const CHUNK_BYTES: usize = 256 * 1024;
static NEXT_ID: AtomicU64 = AtomicU64::new(1);

struct PendingFile {
    id: String,
    target: PathBuf,
    temporary: NamedTempFile,
    expected: u64,
    written: u64,
}

#[derive(Default)]
pub struct ReceivedFiles {
    choosing: bool,
    pending: Option<PendingFile>,
    saved: Option<(String, PathBuf)>,
}

fn authorize(window: &WebviewWindow) -> Result<(), String> {
    let url = window.url().map_err(|e| e.to_string())?;
    if window.label() != "main"
        || url.scheme() != "https"
        || url.host_str() != Some("nostr.buzz")
        || url.port_or_known_default() != Some(443)
    {
        return Err("Received files are only available on Buzz Connect.".into());
    }
    Ok(())
}

fn suggested_name(name: &str) -> String {
    let safe: String = name
        .chars()
        .take(200)
        .map(|c| {
            if c.is_control() || "/\\:*?\"<>|".contains(c)
                || matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
            {
                '_'
            } else {
                c
            }
        })
        .collect();
    let safe = safe.trim().trim_matches('.');
    if safe.is_empty() { "file".into() } else { safe.into() }
}

#[tauri::command]
pub async fn received_save_begin(
    app: AppHandle,
    window: WebviewWindow,
    name: String,
    size: u64,
) -> Result<Option<String>, String> {
    authorize(&window)?;
    if size > MAX_BYTES {
        return Err("File exceeds 128 MiB.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Mutex<ReceivedFiles>>();
        {
            let mut state = state.lock().map_err(|_| "File save unavailable.")?;
            if state.choosing {
                return Err("A save dialog is already open.".into());
            }
            // A new explicit save also clears interrupted transfers (e.g. after reload).
            state.pending = None;
            state.choosing = true;
        }
        let result = (|| {
            let mut dialog = app.dialog().file()
                .set_parent(&window)
                .set_title("Save received file")
                .set_file_name(suggested_name(&name));
            if let Ok(dir) = app.path().download_dir() {
                dialog = dialog.set_directory(dir);
            }
            let Some(path) = dialog.blocking_save_file() else { return Ok(None) };
            authorize(&window)?;
            let target = path.into_path().map_err(|e| e.to_string())?;
            let parent = target.parent().ok_or("Invalid destination.")?;
            let temporary = tempfile::Builder::new().prefix(".buzz-received-")
                .tempfile_in(parent).map_err(|e| format!("Could not create file: {e}"))?;
            let id = NEXT_ID.fetch_add(1, Ordering::Relaxed).to_string();
            Ok::<_, String>(Some(PendingFile { id, target, temporary, expected: size, written: 0 }))
        })();
        let mut state = state.lock().map_err(|_| "File save unavailable.")?;
        state.choosing = false;
        let pending = result?;
        let id = pending.as_ref().map(|file| file.id.clone());
        state.pending = pending;
        Ok(id)
    }).await.map_err(|e| e.to_string())?
}

fn decode_chunk(hex: &str) -> Result<Vec<u8>, String> {
    if hex.len() > CHUNK_BYTES * 2 || hex.len() % 2 != 0 || !hex.is_ascii() {
        return Err("Invalid file chunk.".into());
    }
    hex.as_bytes().chunks_exact(2).map(|pair| {
        let digit = |b: u8| (b as char).to_digit(16).ok_or("Invalid file chunk.".to_string());
        Ok(((digit(pair[0])? << 4) | digit(pair[1])?) as u8)
    }).collect()
}

#[tauri::command]
pub async fn received_save_chunk(
    app: AppHandle, window: WebviewWindow, id: String, offset: u64, hex: String,
) -> Result<(), String> {
    authorize(&window)?;
    let bytes = decode_chunk(&hex)?;
    let state = app.state::<Mutex<ReceivedFiles>>();
    let mut state = state.lock().map_err(|_| "File save unavailable.")?;
    let file = state.pending.as_mut().filter(|file| file.id == id).ok_or("Save expired.")?;
    if offset != file.written || bytes.is_empty() || bytes.len() as u64 > file.expected - file.written {
        return Err("Unexpected file chunk.".into());
    }
    file.temporary.write_all(&bytes).map_err(|e| e.to_string())?;
    file.written += bytes.len() as u64;
    Ok(())
}

#[tauri::command]
pub async fn received_save_finish(
    app: AppHandle, window: WebviewWindow, id: String,
) -> Result<bool, String> {
    authorize(&window)?;
    let state = app.state::<Mutex<ReceivedFiles>>();
    let mut state = state.lock().map_err(|_| "File save unavailable.")?;
    if state.pending.as_ref().map(|file| file.id.as_str()) != Some(id.as_str()) {
        return Err("Save expired.".into());
    }
    let file = state.pending.take().ok_or("Save expired.")?;
    if file.written != file.expected {
        return Err("Incomplete file.".into());
    }
    file.temporary.as_file().sync_all().map_err(|e| e.to_string())?;
    // The native save dialog handles replacement confirmation. Persist atomically so an
    // interrupted write never truncates the chosen destination or leaves a partial final file.
    file.temporary.persist(&file.target).map_err(|e| format!("Could not save file: {e}"))?;
    let openable = can_open(&file.target);
    state.saved = Some((file.id, file.target));
    Ok(openable)
}

#[tauri::command]
pub async fn received_save_cancel(
    app: AppHandle, window: WebviewWindow, id: String,
) -> Result<(), String> {
    authorize(&window)?;
    let state = app.state::<Mutex<ReceivedFiles>>();
    let mut state = state.lock().map_err(|_| "File save unavailable.")?;
    if state.pending.as_ref().map(|file| file.id.as_str()) == Some(id.as_str()) {
        state.pending = None;
    }
    Ok(())
}

fn can_open(path: &Path) -> bool {
    let ext = path.extension().and_then(|s| s.to_str()).unwrap_or("").to_ascii_lowercase();
    matches!(ext.as_str(), "png" | "jpg" | "jpeg" | "gif" | "webp" | "heic" | "heif" |
        "bmp" | "tif" | "tiff" | "pdf" | "txt" | "csv" | "mp3" | "wav" | "m4a" |
        "flac" | "ogg" | "mp4" | "mov" | "webm" | "mkv" | "docx" | "xlsx" | "pptx")
}

#[tauri::command]
pub async fn received_open_saved(
    app: AppHandle, window: WebviewWindow, id: String, reveal: bool,
) -> Result<(), String> {
    authorize(&window)?;
    let path = {
        let state = app.state::<Mutex<ReceivedFiles>>();
        let state = state.lock().map_err(|_| "File save unavailable.")?;
        state.saved.as_ref().filter(|(saved_id, _)| *saved_id == id)
            .map(|(_, path)| path.clone()).ok_or("Save this file first.")?
    };
    tauri::async_runtime::spawn_blocking(move || {
        if !path.symlink_metadata().map(|meta| meta.is_file()).unwrap_or(false) {
            return Err("Saved file is no longer at that location.".into());
        }
        // Other file types can be located in the system file manager, never launched by IPC.
        if reveal || !can_open(&path) {
            return app.opener().reveal_item_in_dir(&path).map_err(|e| e.to_string());
        }
        let name = path.file_name().unwrap_or_default().to_string_lossy();
        if app.dialog().message(format!("Open {name} in its default app? Only open files you trust."))
            .title("Open received file")
            .kind(MessageDialogKind::Warning)
            .buttons(MessageDialogButtons::OkCancel)
            .parent(&window)
            .blocking_show()
        {
            authorize(&window)?;
            if !path.symlink_metadata().map(|meta| meta.is_file()).unwrap_or(false) {
                return Err("Saved file is no longer at that location.".into());
            }
            app.opener().open_path(path.to_string_lossy().into_owned(), None::<&str>).map_err(|e| e.to_string())?;
        }
        Ok(())
    }).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitizes_suggested_names() {
        assert_eq!(suggested_name("../photo.png"), "_photo.png");
        assert_eq!(suggested_name("..."), "file");
        assert_eq!(suggested_name("a\\b.jpg"), "a_b.jpg");
    }

    #[test]
    fn chunks_are_bounded_and_validated() {
        assert_eq!(decode_chunk("00feff").unwrap(), vec![0, 254, 255]);
        assert!(decode_chunk("0").is_err());
        assert!(decode_chunk("zz").is_err());
        assert!(decode_chunk(&"00".repeat(CHUNK_BYTES + 1)).is_err());
    }

    #[test]
    fn executable_and_active_formats_are_not_launched() {
        assert!(can_open(Path::new("Photo.PNG")));
        assert!(can_open(Path::new("report.pdf")));
        for name in ["run.command", "run.exe", "run.app", "index.html", "image.svg", "shortcut.desktop"] {
            assert!(!can_open(Path::new(name)));
        }
    }
}
