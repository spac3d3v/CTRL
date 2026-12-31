//! Persisted user configuration and its validation.
use serde::{Deserialize, Serialize};
use std::{collections::HashSet, fs, io, path::Path};

/// Settings pages CTRL may open. The UI sends an id, never a URI.
pub const SETTINGS_PAGES: &[(&str, &str)] = &[
    ("wifi", "ms-settings:network-wifi"),
    ("bluetooth", "ms-settings:bluetooth"),
    ("display", "ms-settings:display"),
    ("sound", "ms-settings:sound"),
    ("notifications", "ms-settings:notifications"),
    ("power", "ms-settings:powersleep"),
    ("nightlight", "ms-settings:nightlight"),
    ("apps", "ms-settings:appsfeatures"),
    ("startup", "ms-settings:startupapps"),
    ("storage", "ms-settings:storagesense"),
];

pub fn settings_uri(id: &str) -> Option<&'static str> {
    SETTINGS_PAGES.iter().find(|(k, _)| *k == id).map(|(_, v)| *v)
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Config {
    /// Schema revision. Files written before 0.4.0 have none and are upgraded on load.
    #[serde(default)]
    pub revision: u32,
    pub accent: String,
    pub theme: String,
    pub refresh_ms: u64,
    pub track_recent: bool,
    pub start_minimized: bool,
    pub start_page: String,
    pub cards: Vec<String>,
    pub quick_actions: Vec<String>,
    pub pinned: Vec<String>,
    pub recent: Vec<String>,
    pub groups: Vec<Group>,
    pub routines: Vec<Routine>,
    /// Desktop widgets that are open. Owned by the backend.
    pub widgets: Vec<String>,
    pub widgets_on_top: bool,
    pub close_to_tray: bool,
    /// System-wide shortcuts, each from a fixed list. Empty means off.
    pub shortcut_search: String,
    pub shortcut_widgets: String,
    pub shortcut_mute: String,
    /// Ctrl+Shift+Alt+1 to 9 open the pinned apps.
    pub shortcut_pinned: bool,
    /// Lets a phone on the same network watch this PC. Off unless chosen.
    pub phone_access: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Group {
    pub id: String,
    pub name: String,
    pub apps: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Routine {
    pub id: String,
    pub name: String,
    pub apps: Vec<String>,
    pub settings: Vec<String>,
}

pub const CARDS: &[&str] = &["cpu", "memory", "gpu", "network", "disk", "power", "uptime"];
pub const WIDGETS: &[&str] = &["clock", "system", "network", "disks", "volume", "apps", "notes"];
pub const SEARCH_KEYS: &[&str] = &["", "Ctrl+Alt+Space", "Alt+Shift+Space", "Ctrl+Shift+Space"];
pub const WIDGET_KEYS: &[&str] = &["", "Ctrl+Alt+W", "Ctrl+Shift+Alt+W"];
pub const MUTE_KEYS: &[&str] = &["", "Ctrl+Alt+M", "Ctrl+Shift+Alt+M"];
pub const ACCENTS: &[&str] = &["violet", "blue", "teal", "rose", "amber"];

impl Default for Config {
    fn default() -> Self {
        let routine = |id: &str, name: &str| Routine {
            id: id.into(), name: name.into(), apps: vec![], settings: vec![],
        };
        Config {
            revision: 1,
            accent: "violet".into(),
            theme: "dark".into(),
            refresh_ms: 2000,
            track_recent: true,
            start_minimized: false,
            start_page: "overview".into(),
            cards: CARDS.iter().map(|s| s.to_string()).collect(),
            quick_actions: vec!["wifi".into(), "bluetooth".into(), "display".into(), "sound".into()],
            pinned: vec![],
            recent: vec![],
            groups: vec![],
            routines: vec![
                routine("work", "Work Mode"), routine("gaming", "Gaming Mode"),
                routine("study", "Study Mode"), routine("dev", "Development Mode"),
            ],
            widgets: vec![],
            widgets_on_top: false,
            close_to_tray: false,
            shortcut_search: "Ctrl+Alt+Space".into(),
            shortcut_widgets: "Ctrl+Alt+W".into(),
            shortcut_mute: "Ctrl+Alt+M".into(),
            shortcut_pinned: false,
            phone_access: false,
        }
    }
}

fn check_name(name: &str) -> Result<(), String> {
    let n = name.trim();
    if n.is_empty() || n.chars().count() > 40 || n.chars().any(char::is_control) {
        return Err("Names must be 1 to 40 printable characters.".into());
    }
    Ok(())
}

fn check_apps(apps: &[String]) -> Result<(), String> {
    if apps.len() > 50 || apps.iter().any(|a| a.is_empty() || a.len() > 1024 || a.contains('\0')) {
        return Err("Invalid application list.".into());
    }
    Ok(())
}

impl Config {
    pub fn validate(&self) -> Result<(), String> {
        if !ACCENTS.contains(&self.accent.as_str()) {
            return Err("Unknown accent colour.".into());
        }
        if !["dark", "light", "system"].contains(&self.theme.as_str()) {
            return Err("Unknown theme.".into());
        }
        if !(1000..=60_000).contains(&self.refresh_ms) {
            return Err("Refresh interval must be 1 to 60 seconds.".into());
        }
        if !["overview", "controls", "apps", "files", "performance", "storage", "automation", "tools", "desktop", "boost"]
            .contains(&self.start_page.as_str())
        {
            return Err("Unknown start page.".into());
        }
        if self.cards.iter().any(|c| !CARDS.contains(&c.as_str())) {
            return Err("Unknown dashboard card.".into());
        }
        if self.quick_actions.iter().any(|a| settings_uri(a).is_none()) {
            return Err("Unknown quick action.".into());
        }
        if self.widgets.iter().any(|w| !WIDGETS.contains(&w.as_str())) {
            return Err("Unknown widget.".into());
        }
        for (value, allowed) in [
            (&self.shortcut_search, SEARCH_KEYS),
            (&self.shortcut_widgets, WIDGET_KEYS),
            (&self.shortcut_mute, MUTE_KEYS),
        ] {
            if !allowed.contains(&value.as_str()) {
                return Err("Unknown shortcut.".into());
            }
        }
        check_apps(&self.pinned)?;
        check_apps(&self.recent)?;
        if self.groups.len() > 50 || self.routines.len() > 50 {
            return Err("Too many groups or routines.".into());
        }
        let mut ids = HashSet::new();
        for g in &self.groups {
            check_name(&g.name)?;
            check_apps(&g.apps)?;
            if !ids.insert(format!("g:{}", g.id)) {
                return Err("Duplicate group.".into());
            }
        }
        for r in &self.routines {
            check_name(&r.name)?;
            check_apps(&r.apps)?;
            if r.settings.iter().any(|s| settings_uri(s).is_none()) {
                return Err("Routine refers to an unknown settings page.".into());
            }
            if !ids.insert(format!("r:{}", r.id)) {
                return Err("Duplicate routine.".into());
            }
        }
        Ok(())
    }

    fn upgrade(mut self) -> Config {
        if self.revision < 1 {
            if !self.cards.iter().any(|c| c == "network") {
                self.cards.push("network".into());
            }
            self.revision = 1;
        }
        self
    }

    /// Most recent first, without duplicates, capped at 8.
    pub fn push_recent(&mut self, id: &str) {
        if !self.track_recent {
            return;
        }
        self.recent.retain(|r| r != id);
        self.recent.insert(0, id.to_string());
        self.recent.truncate(8);
    }

    /// Loads the file. A damaged file is kept aside rather than overwritten.
    pub fn load(path: &Path) -> (Config, Option<String>) {
        let text = match fs::read_to_string(path) {
            Ok(t) => t,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return (Config::default(), None),
            Err(e) => return (Config::default(), Some(format!("Settings could not be read: {e}"))),
        };
        match serde_json::from_str::<Config>(&text) {
            Ok(c) if c.validate().is_ok() => (c.upgrade(), None),
            _ => {
                let backup = path.with_extension("invalid.json");
                let _ = fs::copy(path, &backup);
                (Config::default(), Some(format!(
                    "Settings file was invalid. A copy was kept at {}.", backup.display())))
            }
        }
    }

    pub fn save(&self, path: &Path) -> Result<(), String> {
        self.validate()?;
        let err = |e: io::Error| format!("Could not save settings: {e}");
        if let Some(dir) = path.parent() {
            fs::create_dir_all(dir).map_err(err)?;
        }
        let tmp = path.with_extension("tmp");
        let json = serde_json::to_vec_pretty(self).map_err(|e| e.to_string())?;
        fs::write(&tmp, json).map_err(err)?;
        fs::rename(&tmp, path).map_err(err)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_are_valid() {
        Config::default().validate().unwrap();
    }

    #[test]
    fn rejects_bad_input() {
        let mut c = Config::default();
        c.refresh_ms = 10;
        assert!(c.validate().is_err());
        let mut c = Config::default();
        c.routines[0].settings = vec!["ms-settings:windowsdefender".into()];
        assert!(c.validate().is_err());
        let mut c = Config::default();
        c.routines[0].name = "  ".into();
        assert!(c.validate().is_err());
        let mut c = Config::default();
        c.shortcut_search = "Win+L".into();
        assert!(c.validate().is_err());
        let mut c = Config::default();
        c.widgets = vec!["../x".into()];
        assert!(c.validate().is_err());
    }

    #[test]
    fn upgrades_old_files_once() {
        let old: Config = serde_json::from_str(r#"{"theme":"light","cards":["cpu"]}"#).unwrap();
        assert_eq!(old.revision, 0);
        let new = old.upgrade();
        assert_eq!(new.cards, ["cpu", "network"]);
        assert_eq!((new.theme.as_str(), new.accent.as_str()), ("light", "violet"));
        let mut unticked = new.clone();
        unticked.cards.pop();
        assert_eq!(unticked.clone().upgrade(), unticked);
    }

    #[test]
    fn recents_dedupe_cap_and_respect_privacy() {
        let mut c = Config::default();
        for i in 0..12 { c.push_recent(&i.to_string()); }
        c.push_recent("5");
        assert_eq!(c.recent.len(), 8);
        assert_eq!(c.recent[0], "5");
        c.track_recent = false;
        c.push_recent("x");
        assert_eq!(c.recent[0], "5");
    }

    #[test]
    fn save_load_round_trip_and_keeps_damaged_file() {
        let dir = std::env::temp_dir().join(format!("ctrl-cfg-{}", std::process::id()));
        let path = dir.join("config.json");
        let mut c = Config::default();
        c.pinned.push("app".into());
        c.save(&path).unwrap();
        c.pinned.push("app2".into());
        c.save(&path).unwrap(); // replacing an existing file must work
        assert_eq!(Config::load(&path).0, c);
        fs::write(&path, "{oops").unwrap();
        let (loaded, warning) = Config::load(&path);
        assert_eq!(loaded, Config::default());
        assert!(warning.is_some());
        assert!(path.with_extension("invalid.json").exists());
        fs::remove_dir_all(dir).unwrap();
    }
}
