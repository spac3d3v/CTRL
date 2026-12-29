//! Installed applications, from the same AppsFolder the Start menu uses.
use crate::util::{shell_open, take_pwstr, text, Result};
use serde::{Deserialize, Serialize};
use std::path::Path;
use windows::core::{Interface, HSTRING};
use windows::Win32::Storage::EnhancedStorage::PKEY_Link_TargetParsingPath;
use windows::Win32::System::Com::CoTaskMemFree;
use windows::Win32::UI::Shell::*;
use winreg::{enums::*, RegKey};

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct App {
    pub id: String,
    pub name: String,
    pub location: Option<String>,
}

/// InstallLocation by display name, from the Windows uninstall registry (read only).
fn registry_locations() -> Vec<(String, String)> {
    let mut out = Vec::new();
    for (hive, path) in [
        (HKEY_LOCAL_MACHINE, r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall"),
        (HKEY_LOCAL_MACHINE, r"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall"),
        (HKEY_CURRENT_USER, r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall"),
    ] {
        let Ok(key) = RegKey::predef(hive).open_subkey(path) else { continue };
        for sub in key.enum_keys().flatten() {
            let Ok(k) = key.open_subkey(sub) else { continue };
            let (Ok(name), Ok(dir)) = (k.get_value::<String, _>("DisplayName"), k.get_value::<String, _>("InstallLocation"))
            else { continue };
            let dir = dir.trim().trim_matches('"').to_string();
            if Path::new(&dir).is_dir() {
                out.push((name.to_lowercase(), dir));
            }
        }
    }
    out
}

pub fn list() -> Result<Vec<App>> {
    let locations = registry_locations();
    let mut apps = Vec::new();
    unsafe {
        let folder: IShellItem = SHGetKnownFolderItem(&FOLDERID_AppsFolder, KF_FLAG_DEFAULT, None)
            .map_err(text("Cannot read the Applications folder"))?;
        let items: IEnumShellItems = folder
            .BindToHandler(None, &BHID_EnumItems)
            .map_err(text("Cannot list applications"))?;
        loop {
            let mut next = [None];
            let mut fetched = 0;
            items.Next(&mut next, Some(&mut fetched)).map_err(text("Cannot list applications"))?;
            let Some(item) = next[0].take() else { break };
            let (Ok(name), Ok(id)) = (
                item.GetDisplayName(SIGDN_NORMALDISPLAY),
                item.GetDisplayName(SIGDN_PARENTRELATIVEPARSING),
            ) else { continue };
            let (name, id) = (take_pwstr(name), take_pwstr(id));
            let lower = id.to_lowercase();
            // Documentation and web shortcuts are not applications.
            if [".url", ".txt", ".htm", ".html", ".chm", ".pdf"].iter().any(|x| lower.ends_with(x))
                || lower.starts_with("http")
            {
                continue;
            }
            let target = item
                .cast::<IShellItem2>()
                .and_then(|i| i.GetString(&PKEY_Link_TargetParsingPath))
                .ok()
                .map(|p| take_pwstr(p));
            let location = target
                .as_deref()
                .filter(|t| Path::new(t).is_file())
                .and_then(|t| Path::new(t).parent())
                .map(|p| p.to_string_lossy().into_owned())
                .or_else(|| {
                    let n = name.to_lowercase();
                    locations.iter().find(|(d, _)| *d == n).map(|(_, l)| l.clone())
                });
            apps.push(App { id, name, location });
        }
    }
    apps.sort_by_key(|a| a.name.to_lowercase());
    Ok(apps)
}

/// Only ids that Windows itself listed are launched.
pub fn launch(known: &[App], id: &str) -> Result<()> {
    let app = known.iter().find(|a| a.id == id).ok_or("That application is no longer installed.")?;
    shell_open(&format!("shell:AppsFolder\\{}", app.id))
}

/// Opens an Explorer window with the item selected. Never executes it.
pub fn reveal(path: &str) -> Result<()> {
    let p = Path::new(path);
    if !p.is_absolute() || !p.exists() {
        return Err("That location no longer exists or cannot be accessed.".into());
    }
    unsafe {
        let mut pidl = std::ptr::null_mut();
        SHParseDisplayName(&HSTRING::from(path), None, &mut pidl, 0, None)
            .map_err(text("Cannot open location"))?;
        let result = SHOpenFolderAndSelectItems(pidl, None, 0).map_err(text("Cannot open location"));
        CoTaskMemFree(Some(pidl as *const _));
        result
    }
}
