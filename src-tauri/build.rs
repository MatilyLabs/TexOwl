fn main() {
    // TexOwl's own commands are listed here so that they can be allowed for
    // the local backend's page only (see capabilities/app.json).
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "app_info",
            "pick_folder",
            "pick_tex_file",
            "take_opened_files",
            "open_default_apps_settings",
            "tex_default_state",
            "save_download",
            "check_update",
            "install_update",
        ]),
    ))
    .expect("failed to run tauri-build");
}
