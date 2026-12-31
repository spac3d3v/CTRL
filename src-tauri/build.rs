fn main() {
    // Declaring the commands means each one must be granted by a capability.
    let commands: &[&str] = &[
        "get_metrics", "get_processes", "terminate_process", "get_config", "save_config", "clear_recent",
        "list_apps", "launch_app", "open_location", "open_settings", "run_routine", "list_startup",
        "set_startup", "get_controls", "set_volume", "set_mute", "set_brightness", "set_power_plan",
        "set_keep_awake", "get_disks", "scan_folder", "cancel_scan", "reveal_path", "cleanup_locations",
        "cleanup_scan", "cleanup_delete", "get_autostart", "set_autostart", "get_diagnostics",
        "list_dir", "preview_text", "file_sha256", "search_files", "cancel_search", "open_file", "recycle_items", "transfer_items", "rename_item", "new_item", "compress_items", "extract_zip", "allow_media", "thumbnail", "app_icon", "check_update", "install_update",
        "duplicate_folders", "duplicate_scan", "duplicate_cancel", "duplicate_remove",
        "act_on_processes", "boost_status", "set_boost",
        "phone_link", "new_phone_link",
        "get_volume", "set_widget", "show_main", "shortcut_errors", "get_tweaks", "set_tweak", "system_action",
    ];
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(commands)),
    )
    .expect("failed to run tauri-build");
}
