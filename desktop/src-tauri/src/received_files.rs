//! Save verified WebRTC files from the hosted site without relying on WebView blob downloads.
//! The site never supplies a destination path or gets general filesystem/opener permissions.
use std::fs::File;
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
/// File systems allow about 255 bytes per name, and Persian or Arabic letters take two each.
const MAX_NAME_BYTES: usize = 200;
static NEXT_ID: AtomicU64 = AtomicU64::new(1);

/// The chosen file itself, written directly. Removed again unless the save finishes.
struct DirectFile {
    file: File,
    path: PathBuf,
    keep: bool,
}

impl Drop for DirectFile {
    fn drop(&mut self) {
        if !self.keep {
            let _ = std::fs::remove_file(&self.path);
        }
    }
}

enum Output {
    /// Beside the destination and renamed over it at the end, so an interrupted save never
    /// truncates the chosen destination or leaves a partial final file.
    Atomic(NamedTempFile),
    /// When only the chosen file may be written (macOS privacy protection of Downloads, say,
    /// declines a file beside it).
    Direct(DirectFile),
}

impl Output {
    fn create(target: &Path) -> Result<Self, String> {
        let parent = target.parent().ok_or("Invalid destination.")?;
        let mut builder = tempfile::Builder::new();
        builder.prefix(".buzz-received-");
        // Readable like any download (the umask still applies), not only by its owner.
        #[cfg(unix)]
        builder.permissions(std::os::unix::fs::PermissionsExt::from_mode(0o666));
        if let Ok(temporary) = builder.tempfile_in(parent) {
            return Ok(Output::Atomic(temporary));
        }
        let file = File::create(target).map_err(|e| format!("Could not create file: {e}"))?;
        Ok(Output::Direct(DirectFile { file, path: target.to_path_buf(), keep: false }))
    }

    fn file(&mut self) -> &mut File {
        match self {
            Output::Atomic(temporary) => temporary.as_file_mut(),
            Output::Direct(direct) => &mut direct.file,
        }
    }

    fn finish(mut self, target: &Path) -> Result<(), String> {
        self.file().sync_all().map_err(|e| e.to_string())?;
        match self {
            Output::Atomic(temporary) => {
                // The native save dialog has already asked before replacing a file.
                temporary.persist(target).map_err(|e| format!("Could not save file: {e}"))?;
            }
            Output::Direct(mut direct) => direct.keep = true,
        }
        Ok(())
    }
}

struct PendingFile {
    id: String,
    target: PathBuf,
    output: Output,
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
        .take(1024)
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
    if safe.is_empty() {
        return "file".into();
    }
    // A long name is shortened by bytes, not letters, and keeps its extension.
    let ext = match safe.rfind('.') {
        Some(dot) if dot > 0 && safe.len() - dot <= 16 => &safe[dot..],
        _ => "",
    };
    let mut stem = String::new();
    for c in safe[..safe.len() - ext.len()].chars() {
        if stem.len() + c.len_utf8() + ext.len() > MAX_NAME_BYTES {
            break;
        }
        stem.push(c);
    }
    format!("{}{ext}", stem.trim_end())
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
            let output = Output::create(&target)?;
            let id = NEXT_ID.fetch_add(1, Ordering::Relaxed).to_string();
            Ok::<_, String>(Some(PendingFile { id, target, output, expected: size, written: 0 }))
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
    file.output.file().write_all(&bytes).map_err(|e| e.to_string())?;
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
    file.output.finish(&file.target)?;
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
        let long = suggested_name(&format!("{}.jpg", "عکس".repeat(100)));
        assert!(long.len() <= MAX_NAME_BYTES && long.ends_with(".jpg"), "{long}");
        assert!(suggested_name(&"x".repeat(500)).len() <= MAX_NAME_BYTES);
    }

    #[test]
    fn an_unfinished_save_leaves_no_file() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("photo.png");
        let mut output = Output::create(&target).unwrap();
        assert!(matches!(output, Output::Atomic(_)));
        output.file().write_all(b"part").unwrap();
        drop(output);
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);

        let mut output = Output::create(&target).unwrap();
        output.file().write_all(b"done").unwrap();
        output.finish(&target).unwrap();
        assert_eq!(std::fs::read(&target).unwrap(), b"done");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let plain = dir.path().join("plain.txt");
            File::create(&plain).unwrap();
            let mode = |path: &Path| std::fs::metadata(path).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode(&target), mode(&plain), "permissions like any new file");
            std::fs::remove_file(plain).unwrap();
        }

        let direct = dir.path().join("direct.png");
        let file = File::create(&direct).unwrap();
        drop(Output::Direct(DirectFile { file, path: direct.clone(), keep: false }));
        assert!(!direct.exists());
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
