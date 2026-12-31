//! Windows preferences for the signed-in user. Each is an ordinary, reversible
//! setting: no administrator rights, and nothing security related.
use crate::util::{shell_open, text, Result};
use serde::Serialize;
use std::ffi::c_void;
use windows::core::BOOL;
use windows::Win32::Foundation::{LPARAM, WPARAM};
use windows::Win32::System::Power::SetSuspendState;
use windows::Win32::System::Shutdown::LockWorkStation;
use windows::Win32::UI::Shell::{SHChangeNotify, SHCNE_ASSOCCHANGED, SHCNF_IDLIST};
use windows::Win32::UI::WindowsAndMessaging::{SendMessageTimeoutW, SystemParametersInfoW, HWND_BROADCAST, SMTO_ABORTIFHUNG, SPIF_SENDCHANGE, SPIF_UPDATEINIFILE,
    SPI_GETCLIENTAREAANIMATION, SPI_SETCLIENTAREAANIMATION, SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS, WM_SETTINGCHANGE};
use winreg::{enums::HKEY_CURRENT_USER, RegKey};

const THEME: &str = r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize";
const EXPLORER: &str = r"Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced";
const TASKBAR: &str = r"Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced\TaskbarDeveloperSettings";
const CLIPBOARD: &str = r"Software\Microsoft\Clipboard";
const GAMEBAR: &str = r"Software\Microsoft\GameBar";
const CAPTURE: &str = r"Software\Microsoft\Windows\CurrentVersion\GameDVR";

struct Setting {
    id: &'static str,
    key: &'static str,
    value: &'static str,
    on: u32,
    off: u32,
    /// State when Windows has not written the value.
    default: bool,
}

const fn setting(id: &'static str, key: &'static str, value: &'static str, on: u32, off: u32, default: bool) -> Setting {
    Setting { id, key, value, on, off, default }
}

const SETTINGS: &[Setting] = &[
    setting("darkApps", THEME, "AppsUseLightTheme", 0, 1, false),
    setting("darkWindows", THEME, "SystemUsesLightTheme", 0, 1, false),
    setting("transparency", THEME, "EnableTransparency", 1, 0, true),
    setting("extensions", EXPLORER, "HideFileExt", 0, 1, false),
    setting("hiddenFiles", EXPLORER, "Hidden", 1, 2, false),
    setting("taskbarLeft", EXPLORER, "TaskbarAl", 0, 1, false),
    setting("taskView", EXPLORER, "ShowTaskViewButton", 1, 0, true),
    setting("seconds", EXPLORER, "ShowSecondsInSystemClock", 1, 0, false),
    setting("endTask", TASKBAR, "TaskbarEndTask", 1, 0, false),
    setting("clipboard", CLIPBOARD, "EnableClipboardHistory", 1, 0, false),
    setting("gameMode", GAMEBAR, "AutoGameModeEnabled", 1, 0, true),
    setting("recording", CAPTURE, "AppCaptureEnabled", 1, 0, true),
];

#[derive(Serialize)]
pub struct Tweak {
    id: &'static str,
    on: bool,
}

fn read(s: &Setting) -> bool {
    RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey(s.key)
        .and_then(|k| k.get_value::<u32, _>(s.value))
        .map_or(s.default, |v| v == s.on)
}

fn write(s: &Setting, on: bool) -> Result<()> {
    RegKey::predef(HKEY_CURRENT_USER)
        .create_subkey(s.key)
        .and_then(|(k, _)| k.set_value(s.value, &if on { s.on } else { s.off }))
        .map_err(text("Windows did not allow that change"))
}

/// Asks Explorer and open apps to reread their preferences.
fn announce() {
    for area in ["ImmersiveColorSet", "TraySettings"] {
        let wide: Vec<u16> = area.encode_utf16().chain([0]).collect();
        // SAFETY: the string outlives this synchronous call.
        unsafe {
            SendMessageTimeoutW(HWND_BROADCAST, WM_SETTINGCHANGE, WPARAM(0), LPARAM(wide.as_ptr() as isize), SMTO_ABORTIFHUNG, 200, None);
        }
    }
    unsafe { SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, None, None) };
}

/// Window and control animations are not a registry value: Windows has a call for them.
fn animations() -> bool {
    let mut on = BOOL(1);
    // SAFETY: Windows writes one BOOL to the pointer.
    let _ = unsafe {
        SystemParametersInfoW(SPI_GETCLIENTAREAANIMATION, 0, Some((&mut on as *mut BOOL).cast()), SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0))
    };
    on.as_bool()
}

fn set_animations(on: bool) -> Result<()> {
    // SAFETY: for this action the value itself is passed in place of a pointer.
    unsafe {
        SystemParametersInfoW(SPI_SETCLIENTAREAANIMATION, 0, Some(usize::from(on) as *mut c_void), SPIF_UPDATEINIFILE | SPIF_SENDCHANGE)
    }
    .map_err(text("Windows did not allow that change"))
}

pub fn get(id: &str) -> Option<bool> {
    if id == "animations" {
        return Some(animations());
    }
    SETTINGS.iter().find(|s| s.id == id).map(read)
}

pub fn list() -> Vec<Tweak> {
    let mut all: Vec<Tweak> = SETTINGS.iter().map(|s| Tweak { id: s.id, on: read(s) }).collect();
    all.push(Tweak { id: "animations", on: animations() });
    all
}

pub fn set(id: &str, on: bool) -> Result<()> {
    if id == "animations" {
        return set_animations(on);
    }
    let s = SETTINGS.iter().find(|s| s.id == id).ok_or("Unknown setting.")?;
    write(s, on)?;
    // Game recording is also remembered in a second place.
    if id == "recording" {
        write(&setting("", r"System\GameConfigStore", "GameDVR_Enabled", 1, 0, true), on)?;
    }
    announce();
    // Policy can put a value straight back, so report what is really there.
    if read(s) != on {
        return Err("Windows did not keep that change. It may be managed by policy.".into());
    }
    Ok(())
}

pub fn action(name: &str) -> Result<()> {
    match name {
        "lock" => unsafe { LockWorkStation() }.map_err(text("Cannot lock")),
        // SAFETY: plain call with no pointers. False, false, false means ordinary sleep.
        "sleep" => unsafe { SetSuspendState(false, false, false) }.then_some(()).ok_or_else(|| "Windows would not sleep.".into()),
        "screenshot" => shell_open("ms-screenclip:"),
        _ => Err("Unknown action.".into()),
    }
}

/// Checks that each preference can be read and written back unchanged.
pub fn self_check() -> Result<String> {
    for s in SETTINGS {
        let now = read(s);
        let key = RegKey::predef(HKEY_CURRENT_USER);
        let existed = key.open_subkey(s.key).and_then(|k| k.get_value::<u32, _>(s.value)).is_ok();
        // Leaves a value Windows never wrote alone.
        if existed {
            write(s, now)?;
            if read(s) != now {
                return Err(format!("{} did not read back", s.id));
            }
        }
    }
    Ok(format!("{} preferences readable", SETTINGS.len()))
}
