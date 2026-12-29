//! In-app updates from this project's GitHub releases. Only runs when the user asks.
//! The updater rejects any download not signed with the project's update key.
use crate::util::{text, Result};
use serde::Serialize;
use tauri::AppHandle;
use tauri_plugin_updater::UpdaterExt;

#[derive(Serialize)]
pub struct Update {
    version: String,
    notes: String,
}

async fn find(app: &AppHandle) -> Result<Option<tauri_plugin_updater::Update>> {
    app.updater()
        .map_err(text("Updates are unavailable"))?
        .check()
        .await
        .map_err(text("Could not check for updates"))
}

#[tauri::command]
pub async fn check_update(app: AppHandle) -> Result<Option<Update>> {
    Ok(find(&app).await?.map(|u| Update { version: u.version.clone(), notes: u.body.clone().unwrap_or_default() }))
}

/// Downloads, verifies and runs the installer. Windows closes CTRL and reopens it.
#[tauri::command]
pub async fn install_update(app: AppHandle) -> Result<()> {
    let update = find(&app).await?.ok_or("CTRL is already up to date.")?;
    update
        .download_and_install(|_, _| {}, || {})
        .await
        .map_err(text("The update could not be installed"))?;
    app.restart();
}
