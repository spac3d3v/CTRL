//! Rules deciding which processes CTRL refuses to terminate.
const CRITICAL: &[&str] = &[
    "system", "system idle process", "registry", "smss.exe", "csrss.exe", "wininit.exe",
    "winlogon.exe", "services.exe", "lsass.exe", "lsaiso.exe", "svchost.exe", "dwm.exe",
    "fontdrvhost.exe", "memory compression", "secure system", "explorer.exe", "sihost.exe",
    "msmpeng.exe", "nissrv.exe", "securityhealthservice.exe", "mpdefendercoreservice.exe",
];

/// True for CTRL itself and the WebView2 processes drawing its window. Apps that
/// CTRL merely launched are not included. `lookup` gives a process's name and parent.
pub fn is_part_of(pid: u32, own_pid: u32, lookup: impl Fn(u32) -> Option<(String, Option<u32>)>) -> bool {
    let mut current = pid;
    for _ in 0..8 {
        if current == own_pid {
            return true;
        }
        match lookup(current) {
            Some((name, Some(parent))) if name.eq_ignore_ascii_case("msedgewebview2.exe") => current = parent,
            _ => return false,
        }
    }
    false
}

/// Returns why a process is protected, or None if termination may be requested.
/// Windows applies its own access checks on top of this.
pub fn protection_reason(
    pid: u32,
    name: &str,
    exe: Option<&str>,
    part_of_ctrl: bool,
    windows_dir: &str,
) -> Option<&'static str> {
    if pid <= 4 {
        return Some("Core Windows process");
    }
    if part_of_ctrl {
        return Some("Part of CTRL");
    }
    if CRITICAL.contains(&name.to_ascii_lowercase().as_str()) {
        return Some("Critical Windows or security process");
    }
    let dir = format!("{}\\", windows_dir.trim_end_matches('\\').to_ascii_lowercase());
    match exe {
        Some(p) if p.to_ascii_lowercase().starts_with(&dir) => Some("Windows component"),
        Some(_) => None,
        None => Some("Windows does not allow CTRL to inspect it"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn check(pid: u32, name: &str, exe: Option<&str>) -> Option<&'static str> {
        protection_reason(pid, name, exe, pid == 100, "C:\\Windows")
    }

    #[test]
    fn protects_system_security_and_self() {
        assert!(check(4, "System", None).is_some());
        assert!(check(900, "LSASS.EXE", Some("C:\\x\\lsass.exe")).is_some());
        assert!(check(900, "a.exe", Some("c:\\windows\\system32\\a.exe")).is_some());
        assert!(check(900, "a.exe", None).is_some());
        assert!(check(100, "ctrl.exe", Some("C:\\a\\ctrl.exe")).is_some());
    }

    #[test]
    fn only_ctrl_and_its_webview_tree_count_as_ctrl() {
        let lookup = |pid| match pid {
            101 => Some(("msedgewebview2.exe".to_string(), Some(100))),
            102 => Some(("msedgewebview2.exe".to_string(), Some(101))),
            103 => Some(("game.exe".to_string(), Some(100))),
            104 => Some(("msedgewebview2.exe".to_string(), Some(103))),
            _ => None,
        };
        assert!(is_part_of(102, 100, lookup));
        assert!(!is_part_of(103, 100, lookup));
        assert!(!is_part_of(104, 100, lookup));
    }

    #[test]
    fn allows_ordinary_apps_including_lookalike_folders() {
        assert!(check(900, "notepad++.exe", Some("C:\\Program Files\\n\\notepad++.exe")).is_none());
        assert!(check(900, "a.exe", Some("C:\\WindowsApps-mine\\a.exe")).is_none());
    }
}
