fn main() {
    // Each window receives only its explicitly listed commands.
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(
            tauri_build::AppManifest::new().commands(&["update_state", "update_check", "update_install", "open_connect", "connect_command", "received_save_begin", "received_save_chunk", "received_save_finish", "received_save_cancel", "received_open_saved"]),
        ),
    )
    .expect("failed to run tauri-build");
}
