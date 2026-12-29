//! Startup entries. Disabling writes the same reversible flag as Task Manager;
//! the entry itself is never removed.
use crate::util::{text, Result};
use ctrl_core::startup::{approved_value, is_enabled};
use serde::Serialize;
use std::time::{SystemTime, UNIX_EPOCH};
use winreg::{enums::*, RegKey, RegValue, HKEY};

const RUN: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
const RUN32: &str = r"Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Run";
const APPROVED: &str = r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StartupEntry {
    id: String,
    name: String,
    command: String,
    source: &'static str,
    enabled: bool,
    editable: bool,
}

fn approved(hive: HKEY, kind: &str, name: &str) -> bool {
    let value = RegKey::predef(hive)
        .open_subkey(format!("{APPROVED}\\{kind}"))
        .and_then(|k| k.get_raw_value(name))
        .ok();
    is_enabled(value.as_ref().map(|v| v.bytes.as_ref()))
}

pub fn list() -> Vec<StartupEntry> {
    let mut out = Vec::new();
    for (hive, path, kind, source, editable) in [
        (HKEY_CURRENT_USER, RUN, "Run", "Your account", true),
        (HKEY_LOCAL_MACHINE, RUN, "Run", "All users", false),
        (HKEY_LOCAL_MACHINE, RUN32, "Run32", "All users (32-bit)", false),
    ] {
        let Ok(key) = RegKey::predef(hive).open_subkey(path) else { continue };
        for (name, _) in key.enum_values().flatten() {
            let command: String = key.get_value(&name).unwrap_or_default();
            out.push(StartupEntry {
                id: format!("{source}|{name}"),
                enabled: approved(hive, kind, &name),
                name,
                command,
                source,
                editable,
            });
        }
    }
    for (var, hive, source, editable) in [
        ("APPDATA", HKEY_CURRENT_USER, "Your Startup folder", true),
        ("ProgramData", HKEY_LOCAL_MACHINE, "Shared Startup folder", false),
    ] {
        let Ok(base) = std::env::var(var) else { continue };
        let dir = std::path::Path::new(&base).join(r"Microsoft\Windows\Start Menu\Programs\Startup");
        let Ok(rd) = std::fs::read_dir(dir) else { continue };
        for e in rd.flatten() {
            let name = e.file_name().to_string_lossy().into_owned();
            if name.eq_ignore_ascii_case("desktop.ini") {
                continue;
            }
            out.push(StartupEntry {
                id: format!("{source}|{name}"),
                enabled: approved(hive, "StartupFolder", &name),
                command: e.path().to_string_lossy().into_owned(),
                name,
                source,
                editable,
            });
        }
    }
    out
}

pub fn set_enabled(id: &str, enabled: bool) -> Result<()> {
    let entry = list().into_iter().find(|e| e.id == id).ok_or("That startup entry no longer exists.")?;
    if !entry.editable {
        return Err("This entry applies to all users and needs administrator rights. Change it in Windows Settings or Task Manager.".into());
    }
    let kind = if entry.source == "Your account" { "Run" } else { "StartupFolder" };
    let (key, _) = RegKey::predef(HKEY_CURRENT_USER)
        .create_subkey(format!("{APPROVED}\\{kind}"))
        .map_err(text("Cannot change startup entry"))?;
    let since_1601 = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs()) + 11_644_473_600;
    let bytes = approved_value(enabled, since_1601 * 10_000_000);
    key.set_raw_value(&entry.name, &RegValue { bytes: bytes.to_vec().into(), vtype: REG_BINARY })
        .map_err(text("Cannot change startup entry"))
}

/// CTRL's own "start at sign-in" entry.
pub fn autostart_enabled() -> bool {
    let present = RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey(RUN)
        .and_then(|k| k.get_value::<String, _>("CTRL"))
        .is_ok();
    present && approved(HKEY_CURRENT_USER, "Run", "CTRL")
}

pub fn set_autostart(enabled: bool) -> Result<()> {
    let (key, _) = RegKey::predef(HKEY_CURRENT_USER)
        .create_subkey(RUN)
        .map_err(text("Cannot change startup setting"))?;
    if enabled {
        let exe = std::env::current_exe().map_err(text("Cannot find CTRL"))?;
        key.set_value("CTRL", &format!("\"{}\" --autostart", exe.display()))
            .map_err(text("Cannot change startup setting"))?;
        set_enabled("Your account|CTRL", true)
    } else {
        match key.delete_value("CTRL") {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(format!("Cannot change startup setting: {e}")),
            _ => Ok(()),
        }
    }
}
