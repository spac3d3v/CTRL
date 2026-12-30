//! Tray icon, system-wide shortcuts and desktop widgets.
use crate::util::{blocking, text, Result};
use crate::{controls, known_apps, launch_and_record, lock, AppState};
use ctrl_core::config::{Config, WIDGETS};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, PhysicalPosition, WebviewUrl, WebviewWindowBuilder, Window, WindowEvent};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

#[derive(Default)]
pub struct Desktop {
    /// Where each widget was left, in screen pixels.
    positions: Mutex<HashMap<String, (i32, i32)>>,
    file: PathBuf,
    /// Shortcuts another program already owns.
    pub failed: Mutex<Vec<String>>,
}

impl Desktop {
    pub fn load(file: PathBuf) -> Desktop {
        let positions = std::fs::read(&file).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        Desktop { positions: Mutex::new(positions), file, failed: Mutex::default() }
    }

    fn save(&self) {
        // Only remembers positions, so failing to write it is harmless.
        if let Ok(json) = serde_json::to_vec(&*lock(&self.positions)) {
            let _ = self.file.parent().map(std::fs::create_dir_all);
            let _ = std::fs::write(&self.file, json);
        }
    }
}

fn size(kind: &str) -> (f64, f64) {
    match kind {
        "clock" => (240.0, 130.0),
        "system" => (260.0, 200.0),
        "network" => (240.0, 130.0),
        "disks" => (280.0, 190.0),
        "volume" => (280.0, 130.0),
        _ => (280.0, 260.0),
    }
}

pub fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn open_search(app: &AppHandle) {
    show_main(app);
    if let Some(window) = app.get_webview_window("main") {
        // A fixed script: nothing from outside is ever put into it.
        let _ = window.eval("window.dispatchEvent(new Event('ctrl-search'))");
    }
}

fn open_window(app: &AppHandle, kind: &str) -> Result<()> {
    let label = format!("widget-{kind}");
    if let Some(window) = app.get_webview_window(&label) {
        return window.show().map_err(text("Cannot show the widget"));
    }
    let on_top = lock(&app.state::<AppState>().config).widgets_on_top;
    let (width, height) = size(kind);
    let window = WebviewWindowBuilder::new(app, &label, WebviewUrl::App("index.html".into()))
        .title("CTRL widget")
        .inner_size(width, height)
        .decorations(false)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .skip_taskbar(true)
        .focused(false)
        .visible(false)
        .always_on_top(on_top)
        .always_on_bottom(!on_top)
        // `kind` has been checked against the fixed list.
        .initialization_script(format!("window.__CTRL_WIDGET__ = '{kind}'"))
        .build()
        .map_err(text("Cannot create the widget"))?;

    let saved = lock(&app.state::<AppState>().desktop.positions).get(kind).copied();
    let monitors = window.available_monitors().unwrap_or_default();
    // A screen may have been unplugged since the position was saved.
    let on_screen = |&(x, y): &(i32, i32)| {
        monitors.iter().any(|m| {
            let (p, s) = (m.position(), m.size());
            x >= p.x && y >= p.y && x < p.x + s.width as i32 - 40 && y < p.y + s.height as i32 - 40
        })
    };
    let place = saved.filter(on_screen).or_else(|| {
        // Otherwise stack down the right-hand side of the main screen.
        let m = window.primary_monitor().ok().flatten()?;
        let scale = m.scale_factor();
        let index = WIDGETS.iter().position(|w| *w == kind)? as i32;
        let column = index / 4;
        let x = m.position().x + m.size().width as i32 - ((300 * (column + 1)) as f64 * scale) as i32;
        let y = m.position().y + ((24 + (index % 4) * 220) as f64 * scale) as i32;
        Some((x, y))
    });
    if let Some((x, y)) = place {
        let _ = window.set_position(PhysicalPosition::new(x, y));
    }
    window.show().map_err(text("Cannot show the widget"))
}

/// Opens or closes a widget and remembers the choice.
pub fn set_widget(app: &AppHandle, kind: &str, on: bool) -> Result<Vec<String>> {
    if !WIDGETS.contains(&kind) {
        return Err("Unknown widget.".into());
    }
    if on {
        open_window(app, kind)?;
    }
    let state = app.state::<AppState>();
    let open = {
        let mut config = lock(&state.config);
        config.widgets.retain(|w| w != kind);
        if on {
            config.widgets.push(kind.to_string());
        }
        config.save(&state.config_path)?;
        config.widgets.clone()
    };
    if !on {
        state.desktop.save();
        if let Some(window) = app.get_webview_window(&format!("widget-{kind}")) {
            window.destroy().map_err(text("Cannot close the widget"))?;
        }
    }
    Ok(open)
}

/// Hides every widget, or brings them all back.
fn toggle_widgets(app: &AppHandle) {
    let windows: Vec<_> = app.webview_windows().into_iter().filter(|(l, _)| l.starts_with("widget-")).map(|(_, w)| w).collect();
    if windows.is_empty() {
        return show_main(app);
    }
    let hide = windows.iter().any(|w| w.is_visible().unwrap_or(false));
    for w in windows {
        let _ = if hide { w.hide() } else { w.show() };
    }
}

fn toggle_mute() {
    tauri::async_runtime::spawn(blocking(controls::toggle_mute));
}

fn open_pinned(app: &AppHandle, index: usize) {
    let app = app.clone();
    tauri::async_runtime::spawn(blocking(move || {
        let state = app.state::<AppState>();
        let id = lock(&state.config).pinned.get(index).cloned().ok_or("Nothing is pinned there.")?;
        launch_and_record(&state, &known_apps(&state, false)?, &id)
    }));
}

#[derive(Clone, Copy)]
enum Action {
    Search,
    Widgets,
    Mute,
    Pinned(usize),
}

fn register(app: &AppHandle, config: &Config) {
    let keys = app.global_shortcut();
    let _ = keys.unregister_all();
    let mut wanted = vec![
        (config.shortcut_search.clone(), Action::Search),
        (config.shortcut_widgets.clone(), Action::Widgets),
        (config.shortcut_mute.clone(), Action::Mute),
    ];
    if config.shortcut_pinned {
        wanted.extend((0..config.pinned.len().min(9)).map(|i| (format!("Ctrl+Shift+Alt+{}", i + 1), Action::Pinned(i))));
    }
    let mut failed = Vec::new();
    for (spec, action) in wanted.into_iter().filter(|(s, _)| !s.is_empty()) {
        let result = keys.on_shortcut(spec.as_str(), move |app, _, event| {
            if event.state != ShortcutState::Pressed {
                return;
            }
            match action {
                Action::Search => open_search(app),
                Action::Widgets => toggle_widgets(app),
                Action::Mute => toggle_mute(),
                Action::Pinned(i) => open_pinned(app, i),
            }
        });
        if result.is_err() {
            failed.push(spec);
        }
    }
    *lock(&app.state::<AppState>().desktop.failed) = failed;
}

pub fn config_changed(app: &AppHandle, before: &Config, now: &Config) {
    let pins = now.shortcut_pinned && before.pinned != now.pinned;
    let keys = |c: &Config| (c.shortcut_search.clone(), c.shortcut_widgets.clone(), c.shortcut_mute.clone(), c.shortcut_pinned);
    if pins || keys(before) != keys(now) {
        register(app, now);
    }
    if before.phone_access != now.phone_access {
        crate::phone::apply(app, now.phone_access);
    }
    if before.widgets_on_top != now.widgets_on_top {
        for (label, window) in app.webview_windows() {
            if label.starts_with("widget-") {
                let _ = window.set_always_on_bottom(false);
                let _ = window.set_always_on_top(now.widgets_on_top);
                let _ = window.set_always_on_bottom(!now.widgets_on_top);
            }
        }
    }
}

pub fn start(app: &AppHandle) -> tauri::Result<()> {
    let item = |id: &str, label: &str| MenuItem::with_id(app, id, label, true, None::<&str>);
    let menu = Menu::with_items(
        app,
        &[
            &item("open", "Open CTRL")?,
            &item("search", "Search")?,
            &item("widgets", "Show or hide widgets")?,
            &item("mute", "Mute or unmute")?,
            &item("quit", "Quit CTRL")?,
        ],
    )?;
    let mut tray = TrayIconBuilder::with_id("ctrl")
        .tooltip("CTRL")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => show_main(app),
            "search" => open_search(app),
            "widgets" => toggle_widgets(app),
            "mute" => toggle_mute(),
            "quit" => {
                app.state::<AppState>().desktop.save();
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                show_main(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;

    let config = lock(&app.state::<AppState>().config).clone();
    register(app, &config);
    for kind in &config.widgets {
        // A widget that cannot open must not stop CTRL from starting.
        let _ = open_window(app, kind);
    }
    Ok(())
}

pub fn on_window_event(window: &Window, event: &WindowEvent) {
    let app = window.app_handle();
    let Some(state) = app.try_state::<AppState>() else { return };
    let widget = window.label().strip_prefix("widget-");
    match (widget, event) {
        (Some(kind), WindowEvent::Moved(p)) => {
            if p.x > -30000 {
                lock(&state.desktop.positions).insert(kind.to_string(), (p.x, p.y));
            }
        }
        (Some(_), WindowEvent::Focused(false)) => state.desktop.save(),
        // Alt+F4 on a widget turns it off.
        (Some(kind), WindowEvent::CloseRequested { api, .. }) => {
            api.prevent_close();
            let (app, kind) = (app.clone(), kind.to_string());
            std::thread::spawn(move || set_widget(&app, &kind, false));
        }
        (None, WindowEvent::CloseRequested { api, .. }) => {
            let stay = {
                let config = lock(&state.config);
                config.close_to_tray || config.phone_access || !config.widgets.is_empty()
            };
            if stay {
                api.prevent_close();
                let _ = window.hide();
            } else {
                state.desktop.save();
                app.exit(0);
            }
        }
        _ => {}
    }
}
