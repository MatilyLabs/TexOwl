fn main() {
    // TexOwl's own commands are listed here so that they can be allowed for
    // the local backend's page only (see capabilities/app.json).
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&["app_info", "pick_folder", "check_update", "install_update"]),
    ))
    .expect("failed to run tauri-build");
}
