//! nostr.buzz for Mac, Windows and Linux: the web app in its own window, and the computer's app
//! for nostr: links.
//!
//! The window shows https://nostr.buzz itself, so the app is always the latest version. Links to
//! other sites open in the browser. A nostr: link clicked anywhere (another app, a web page)
//! opens its profile, post or article here.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use tauri::webview::{DownloadEvent, NewWindowResponse, PageLoadEvent, PermissionKind, PermissionResponse};
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_updater::UpdaterExt;

const SITE: &str = "https://nostr.buzz";
const HOST: &str = "nostr.buzz";
const WINDOW: &str = "main";
/// Runs on the page first: tells the website it is in the desktop app (it then hides "Install
/// the app", for one) and gives it the computer's notifications.
const PAGE_SCRIPT: &str = concat!(
    "Object.defineProperty(window,'nostrBuzzDesktop',{value:Object.freeze({version:'",
    env!("CARGO_PKG_VERSION"),
    "'})});",
    include_str!("page.js")
);

/// Whether the app's page has loaded, so a link can open in it without a reload.
static LOADED: AtomicBool = AtomicBool::new(false);

/// How often the app looks for a new version of itself. The site inside is always current.
const UPDATE_EVERY: Duration = Duration::from_secs(6 * 60 * 60);

const BECH32: &str = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
const PUBLIC_IDS: [&str; 5] = ["npub", "nprofile", "note", "nevent", "naddr"];

#[derive(Debug, PartialEq)]
enum Target {
    /// The app's page for a profile, post or article.
    Page(String),
    /// A private key (nsec). It is never opened or kept.
    Secret,
}

/// Where a nostr: link opens in the app.
fn nostr_target(link: &str) -> Option<Target> {
    let text = link.trim().to_ascii_lowercase();
    if text.contains("nsec1") {
        return Some(Target::Secret);
    }
    let rest = text.strip_prefix("web+nostr:").or_else(|| text.strip_prefix("nostr:"))?;
    let id = rest.trim_start_matches('/').split(['/', '?', '#']).next()?;
    let (prefix, data) = id.split_once('1')?;
    let valid = id.len() <= 4096
        && PUBLIC_IDS.contains(&prefix)
        && data.len() >= 6
        && data.chars().all(|c| BECH32.contains(c));
    valid.then(|| Target::Page(format!("/{id}")))
}

fn show_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(WINDOW) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// Goes to a page of the app. Once it has loaded this is an in-app move, so a call or a
/// half-written message isn't lost to a reload.
fn go_to(app: &AppHandle, path: &str) {
    let Some(window) = app.get_webview_window(WINDOW) else { return };
    if LOADED.load(Ordering::SeqCst) {
        let Ok(path) = serde_json::to_string(path) else { return };
        let _ = window.eval(format!(
            "history.pushState({{usr:null,key:Math.random().toString(36).slice(2,10),idx:(history.state?.idx??0)+1}},'',{path});\
             dispatchEvent(new PopStateEvent('popstate',{{state:history.state}}))"
        ));
    } else if let Ok(url) = format!("{SITE}{path}").parse::<Url>() {
        let _ = window.navigate(url);
    }
}

/// Opens a nostr: link clicked anywhere on the computer.
fn open_link(app: &AppHandle, link: &str) {
    match nostr_target(link) {
        Some(Target::Page(path)) => go_to(app, &path),
        Some(Target::Secret) => {
            app.dialog()
                .message("This is a private key (nsec). Never share it.")
                .title("Can't open this link")
                .kind(MessageDialogKind::Warning)
                .show(|_| {});
        }
        None => {}
    }
    show_window(app);
}

/// Opens a link to another site, or to a wallet or mail app, outside the app.
fn open_outside(app: &AppHandle, url: &Url) {
    if matches!(url.scheme(), "https" | "http" | "mailto" | "lightning" | "bitcoin") {
        let _ = app.opener().open_url(url.as_str(), None::<&str>);
    }
}

/// Keeps the app up to date: looks for a new version (a signed GitHub release) when it starts
/// and every few hours, puts it in place and offers a restart.
fn keep_updated(app: AppHandle) {
    if cfg!(debug_assertions) {
        return;
    }
    tauri::async_runtime::spawn(async move {
        loop {
            if matches!(update(&app).await, Ok(true)) {
                return;
            }
            tokio::time::sleep(UPDATE_EVERY).await;
        }
    });
}

/// Gets a new version when there is one (true). On a Mac and Linux it goes in place right away
/// and runs from the next start; on Windows installing closes the app, so it waits for a yes.
async fn update(app: &AppHandle) -> tauri_plugin_updater::Result<bool> {
    let Some(update) = app.updater()?.check().await? else {
        return Ok(false);
    };
    let bytes = update.download(|_, _| {}, || {}).await?;
    if !cfg!(windows) {
        update.install(&bytes)?;
    }
    let handle = app.clone();
    app.dialog()
        .message("Restart nostr.buzz to use the new version.")
        .title("Update ready")
        .buttons(MessageDialogButtons::OkCancelCustom("Restart".into(), "Later".into()))
        .show(move |restart| {
            if restart {
                if cfg!(windows) {
                    // Closes the app, installs the new version and opens it again.
                    let _ = update.install(&bytes);
                }
                handle.restart();
            }
        });
    Ok(true)
}

fn is_site(url: &Url) -> bool {
    url.scheme() == "https" && url.host_str() == Some(HOST)
}

/// A free file name in `dir`: "photo.jpg", else "photo (2).jpg" and so on.
fn free_path(dir: &Path, name: &str) -> PathBuf {
    let path = dir.join(name);
    if !path.exists() {
        return path;
    }
    let (stem, ext) = match name.rsplit_once('.') {
        Some((stem, ext)) if !stem.is_empty() => (stem, format!(".{ext}")),
        _ => (name, String::new()),
    };
    (2..1000)
        .map(|n| dir.join(format!("{stem} ({n}){ext}")))
        .find(|path| !path.exists())
        .unwrap_or(path)
}

fn main() {
    tauri::Builder::default()
        // A second start (a nostr: link on Windows and Linux) brings the open window forward
        // and hands it the link.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_window(app)))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .setup(|app| {
            #[cfg(any(windows, target_os = "linux"))]
            let _ = app.deep_link().register_all();

            let start = app
                .deep_link()
                .get_current()
                .ok()
                .flatten()
                .into_iter()
                .flatten()
                .find_map(|url| match nostr_target(url.as_str()) {
                    Some(Target::Page(path)) => Some(path),
                    _ => None,
                })
                .unwrap_or_else(|| "/".into());

            let handle = app.handle().clone();
            app.deep_link().on_open_url(move |event| {
                for url in event.urls() {
                    open_link(&handle, url.as_str());
                }
            });

            // A click on a notification opens what it is about (a chat, say).
            let clicks = app.handle().clone();
            app.notification().on_action(move |action| {
                let page = action
                    .notification()
                    .and_then(|notification| notification.extra().get("path"))
                    .and_then(|path| path.as_str())
                    .filter(|path| path.starts_with('/') && !path.starts_with("//") && path.len() < 2048);
                if let Some(path) = page {
                    go_to(&clicks, path);
                }
                show_window(&clicks);
            })?;

            let navigation = app.handle().clone();
            let popup = app.handle().clone();
            WebviewWindowBuilder::new(app, WINDOW, WebviewUrl::External(format!("{SITE}{start}").parse()?))
                .title("nostr.buzz")
                .inner_size(1200.0, 820.0)
                .min_inner_size(400.0, 560.0)
                .initialization_script(PAGE_SCRIPT)
                .on_navigation(move |url| match url.scheme() {
                    _ if is_site(url) => true,
                    "about" | "blob" => true,
                    "nostr" | "web+nostr" => {
                        open_link(&navigation, url.as_str());
                        false
                    }
                    _ => {
                        open_outside(&navigation, url);
                        false
                    }
                })
                .on_new_window(move |url, _features| {
                    if is_site(&url) {
                        let path = match url.query() {
                            Some(query) => format!("{}?{query}", url.path()),
                            None => url.path().to_string(),
                        };
                        go_to(&popup, &path);
                    } else if matches!(url.scheme(), "nostr" | "web+nostr") {
                        open_link(&popup, url.as_str());
                    } else {
                        open_outside(&popup, &url);
                    }
                    NewWindowResponse::Deny
                })
                .on_page_load(|_, payload| {
                    LOADED.store(
                        payload.event() == PageLoadEvent::Finished && is_site(payload.url()),
                        Ordering::SeqCst,
                    );
                })
                .on_download(|webview, event| {
                    if let DownloadEvent::Requested { destination, .. } = event {
                        if let Ok(dir) = webview.app_handle().path().download_dir() {
                            let name = destination
                                .file_name()
                                .and_then(|name| name.to_str())
                                .filter(|name| !name.is_empty())
                                .unwrap_or("download")
                                .to_string();
                            *destination = free_path(&dir, &name);
                        }
                    }
                    true
                })
                // Calls, screen sharing and pasting. The page is always nostr.buzz itself.
                .on_permission_request(|_, kind| match kind {
                    PermissionKind::Camera
                    | PermissionKind::Microphone
                    | PermissionKind::DisplayCapture
                    | PermissionKind::Notifications
                    | PermissionKind::ClipboardRead => PermissionResponse::Allow,
                    _ => PermissionResponse::Default,
                })
                .build()?;
            keep_updated(app.handle().clone());
            Ok(())
        })
        // On a Mac, closing the window keeps the app running, as Mac apps do.
        .on_window_event(|window, event| {
            #[cfg(target_os = "macos")]
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
            #[cfg(not(target_os = "macos"))]
            let _ = (window, event);
        })
        .build(tauri::generate_context!())
        .expect("nostr.buzz could not start")
        .run(|app, event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = event {
                show_window(app);
            }
            #[cfg(not(target_os = "macos"))]
            let _ = (app, event);
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    const NPUB: &str = "npub180cvv07tjdrrgpa0j7j7tmnyl2yr6yr7l8j4s3evf6u64th6gkwsyjh6w6";

    #[test]
    fn opens_public_ids() {
        let page = Some(Target::Page(format!("/{NPUB}")));
        assert_eq!(nostr_target(&format!("nostr:{NPUB}")), page);
        assert_eq!(nostr_target(&format!("NOSTR:{}", NPUB.to_uppercase())), page);
        assert_eq!(nostr_target(&format!("nostr://{NPUB}")), page);
        assert_eq!(nostr_target(&format!("web+nostr:{NPUB}?relay=x")), page);
        assert_eq!(nostr_target("nostr:note1qqqqqqqq"), Some(Target::Page("/note1qqqqqqqq".into())));
    }

    #[test]
    fn refuses_keys_and_junk() {
        assert_eq!(nostr_target("nostr:nsec1qqqqqqqqqqqq"), Some(Target::Secret));
        assert_eq!(nostr_target("nostr:npub1abc'><script>"), None);
        assert_eq!(nostr_target("nostr:npub1bbbbbb"), None);
        assert_eq!(nostr_target("nostr:"), None);
        assert_eq!(nostr_target("https://nostr.buzz"), None);
        assert_eq!(nostr_target("nostr:lnurl1qqqqqqqq"), None);
    }
}
