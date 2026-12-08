fn main() {
    // The app's own commands. Only nostr.buzz may call them (capabilities/site.json).
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(
            tauri_build::AppManifest::new().commands(&["update_state", "update_check", "update_install"]),
        ),
    )
    .expect("failed to run tauri-build");
}
