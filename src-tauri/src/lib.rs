//! CTRL backend. Every command validates its own input; the UI is not trusted.
mod apps;
mod boost;
mod controls;
mod desktop;
mod phone;
mod tweaks;
mod duplicates;
mod fileops;
mod files;
mod images;
mod selftest;
mod updates;
mod metrics;
mod processes;
mod startup;
mod storage;
mod util;

use ctrl_core::config::{settings_uri, Config};
use serde::Serialize;
use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, State};
use util::{blocking, shell_open, Result};

struct AppState {
    config: Mutex<Config>,
    config_path: PathBuf,
    config_warning: Option<String>,
    sampler: Mutex<metrics::Sampler>,
    processes: Mutex<processes::Processes>,
    apps: Mutex<Vec<apps::App>>,
    keep_awake: Mutex<controls::KeepAwake>,
    storage: storage::Storage,
    duplicates: duplicates::Duplicates,
    search: files::Search,
    images: images::Images,
    apps_cache: PathBuf,
    /// One reading shared by the window and the widgets.
    last_metrics: Mutex<Option<(Instant, metrics::Metrics)>>,
    desktop: desktop::Desktop,
    phone: phone::Phone,
    boost_file: PathBuf,
}

/// A panic elsewhere must not make the whole app unusable.
fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// Runs a closure with the app state on a background thread.
async fn with<T: Send + 'static>(
    app: AppHandle,
    f: impl FnOnce(&AppState) -> Result<T> + Send + 'static,
) -> Result<T> {
    blocking(move || f(&app.state::<AppState>())).await
}

fn known_apps(s: &AppState, refresh: bool) -> Result<Vec<apps::App>> {
    let cached = lock(&s.apps).clone();
    if !refresh && !cached.is_empty() {
        return Ok(cached);
    }
    let fresh = apps::list()?;
    // Only a speed-up, so failing to write it is harmless.
    if let (Some(dir), Ok(json)) = (s.apps_cache.parent(), serde_json::to_vec(&fresh)) {
        let _ = std::fs::create_dir_all(dir).and_then(|_| std::fs::write(&s.apps_cache, json));
    }
    *lock(&s.apps) = fresh.clone();
    Ok(fresh)
}

fn launch_and_record(s: &AppState, known: &[apps::App], id: &str) -> Result<()> {
    apps::launch(known, id)?;
    let mut config = lock(&s.config);
    config.push_recent(id);
    // The app did start, so a failed history write is not a launch failure.
    let _ = config.save(&s.config_path);
    Ok(())
}

#[tauri::command]
async fn get_metrics(app: AppHandle) -> Result<metrics::Metrics> {
    with(app, sample_metrics)
    .await
}

#[tauri::command]
async fn get_processes(app: AppHandle) -> Result<Vec<processes::Process>> {
    with(app, |s| Ok(lock(&s.processes).list())).await
}

#[tauri::command]
async fn terminate_process(app: AppHandle, pid: u32, started: u64) -> Result<()> {
    with(app, move |s| lock(&s.processes).terminate(pid, started)).await
}

#[tauri::command]
fn get_config(state: State<'_, AppState>) -> Config {
    lock(&state.config).clone()
}

/// One reading, shared by everything that shows it.
fn sample_metrics(state: &AppState) -> Result<metrics::Metrics> {
    let mut last = lock(&state.last_metrics);
    if let Some((at, m)) = last.as_ref() {
        if at.elapsed() < Duration::from_millis(900) {
            return Ok(m.clone());
        }
    }
    let fresh = lock(&state.sampler).sample()?;
    *last = Some((Instant::now(), fresh.clone()));
    Ok(fresh)
}

#[tauri::command]
async fn phone_link(app: AppHandle) -> Result<phone::Link> {
    with(app, phone::link).await
}

#[tauri::command]
async fn new_phone_link(app: AppHandle) -> Result<()> {
    blocking(move || phone::reset(&app)).await
}

#[tauri::command]
async fn act_on_processes(app: AppHandle, targets: Vec<processes::Target>, act: processes::Act) -> Result<processes::Outcome> {
    with(app, move |s| lock(&s.processes).apply_all(&targets, act)).await
}

#[tauri::command]
async fn boost_status(app: AppHandle) -> Result<boost::Status> {
    with(app, |s| Ok(boost::status(&s.boost_file))).await
}

#[tauri::command]
async fn set_boost(app: AppHandle, on: bool) -> Result<boost::Status> {
    with(app, move |s| {
        let mut awake = lock(&s.keep_awake);
        if on { boost::start(&s.boost_file, &mut awake) } else { boost::stop(&s.boost_file, &mut awake) }
    })
    .await
}

#[tauri::command]
fn save_config(app: AppHandle, state: State<'_, AppState>, mut config: Config) -> Result<Config> {
    let before = {
        let mut current = lock(&state.config);
        // Launch history and open widgets are owned by the backend.
        config.recent = if config.track_recent { current.recent.clone() } else { vec![] };
        config.widgets = current.widgets.clone();
        config.save(&state.config_path)?;
        std::mem::replace(&mut *current, config.clone())
    };
    desktop::config_changed(&app, &before, &config);
    Ok(config)
}

#[tauri::command]
fn clear_recent(state: State<'_, AppState>) -> Result<Config> {
    let mut config = lock(&state.config);
    config.recent.clear();
    config.save(&state.config_path)?;
    Ok(config.clone())
}

#[tauri::command]
async fn list_apps(app: AppHandle, refresh: bool) -> Result<Vec<apps::App>> {
    with(app, move |s| known_apps(s, refresh)).await
}

#[tauri::command]
async fn launch_app(app: AppHandle, id: String) -> Result<()> {
    with(app, move |s| launch_and_record(s, &known_apps(s, false)?, &id)).await
}

#[tauri::command]
async fn open_location(app: AppHandle, id: String) -> Result<()> {
    with(app, move |s| {
        let location = known_apps(s, false)?
            .into_iter()
            .find(|a| a.id == id)
            .and_then(|a| a.location)
            .ok_or("Windows does not report an install location for this app.")?;
        apps::reveal(&location)
    })
    .await
}

#[tauri::command]
async fn open_settings(page: String) -> Result<()> {
    blocking(move || shell_open(settings_uri(&page).ok_or("Unknown settings page.")?)).await
}

#[derive(Serialize)]
struct Step {
    label: String,
    error: Option<String>,
}

#[tauri::command]
async fn run_routine(app: AppHandle, id: String) -> Result<Vec<Step>> {
    with(app, move |s| {
        let routine = lock(&s.config)
            .routines
            .iter()
            .find(|r| r.id == id)
            .cloned()
            .ok_or("That routine no longer exists.")?;
        let known = known_apps(s, false)?;
        let mut steps = Vec::new();
        for id in &routine.apps {
            let label = known.iter().find(|a| &a.id == id).map_or(id, |a| &a.name).clone();
            steps.push(Step { label, error: launch_and_record(s, &known, id).err() });
        }
        for page in &routine.settings {
            let result = settings_uri(page).ok_or_else(|| "Unknown page".to_string()).and_then(shell_open);
            steps.push(Step { label: format!("Settings: {page}"), error: result.err() });
        }
        Ok(steps)
    })
    .await
}

#[tauri::command]
async fn list_startup() -> Result<Vec<startup::StartupEntry>> {
    blocking(|| Ok(startup::list())).await
}

#[tauri::command]
async fn set_startup(id: String, enabled: bool) -> Result<()> {
    blocking(move || startup::set_enabled(&id, enabled)).await
}

#[tauri::command]
async fn get_controls(app: AppHandle) -> Result<controls::Controls> {
    with(app, |s| Ok(controls::read(lock(&s.keep_awake).active()))).await
}

#[tauri::command]
async fn set_volume(level: f32) -> Result<()> {
    blocking(move || controls::set_volume(level)).await
}

#[tauri::command]
async fn set_mute(muted: bool) -> Result<()> {
    blocking(move || controls::set_mute(muted)).await
}

#[tauri::command]
async fn set_brightness(id: String, level: u32) -> Result<()> {
    blocking(move || controls::set_brightness(&id, level)).await
}

#[tauri::command]
async fn set_power_plan(id: String) -> Result<()> {
    blocking(move || controls::set_power_plan(&id)).await
}

#[tauri::command]
fn set_keep_awake(state: State<'_, AppState>, on: bool) -> Result<()> {
    lock(&state.keep_awake).set(on)
}

#[tauri::command]
async fn get_volume() -> Result<controls::Volume> {
    blocking(controls::volume).await
}

/// Async because creating a window from a blocking command deadlocks on Windows.
#[tauri::command]
async fn set_widget(app: AppHandle, kind: String, on: bool) -> Result<Vec<String>> {
    desktop::set_widget(&app, &kind, on)
}

#[tauri::command]
fn show_main(app: AppHandle) {
    desktop::show_main(&app);
}

#[tauri::command]
fn shortcut_errors(state: State<'_, AppState>) -> Vec<String> {
    lock(&state.desktop.failed).clone()
}

#[tauri::command]
async fn get_tweaks() -> Result<Vec<tweaks::Tweak>> {
    blocking(|| Ok(tweaks::list())).await
}

#[tauri::command]
async fn set_tweak(id: String, on: bool) -> Result<()> {
    blocking(move || tweaks::set(&id, on)).await
}

#[tauri::command]
async fn system_action(action: String) -> Result<()> {
    blocking(move || tweaks::action(&action)).await
}

#[tauri::command]
async fn get_disks() -> Result<Vec<metrics::Disk>> {
    blocking(|| Ok(metrics::disks())).await
}

#[tauri::command]
async fn scan_folder(app: AppHandle, path: String) -> Result<ctrl_core::scan::Report> {
    with(app, move |s| s.storage.scan(&path)).await
}

#[tauri::command]
fn cancel_scan(state: State<'_, AppState>) {
    state.storage.cancel();
}

#[tauri::command]
async fn reveal_path(path: String) -> Result<()> {
    blocking(move || apps::reveal(&path)).await
}

#[tauri::command]
fn cleanup_locations() -> Vec<storage::Location> {
    storage::locations()
}

#[tauri::command]
async fn cleanup_scan(app: AppHandle, locations: Vec<String>) -> Result<storage::CleanupScan> {
    with(app, move |s| s.storage.cleanup_scan(&locations)).await
}

#[tauri::command]
async fn cleanup_delete(app: AppHandle, scan_id: u64, files: Vec<usize>) -> Result<storage::CleanupResult> {
    with(app, move |s| s.storage.cleanup_delete(scan_id, &files)).await
}

#[tauri::command]
async fn duplicate_folders() -> Result<Vec<duplicates::Folder>> {
    blocking(|| Ok(duplicates::folders())).await
}

#[tauri::command]
async fn duplicate_scan(app: AppHandle, paths: Vec<String>) -> Result<duplicates::Scan> {
    with(app, move |s| s.duplicates.scan(&paths)).await
}

#[tauri::command]
fn duplicate_cancel(state: State<'_, AppState>) {
    state.duplicates.cancel();
}

#[tauri::command]
async fn duplicate_remove(app: AppHandle, scan_id: u64, files: Vec<usize>) -> Result<duplicates::Outcome> {
    with(app, move |s| s.duplicates.remove(scan_id, &files)).await
}

#[tauri::command]
async fn get_autostart() -> Result<bool> {
    blocking(|| Ok(startup::autostart_enabled())).await
}

#[tauri::command]
async fn set_autostart(enabled: bool) -> Result<()> {
    blocking(move || startup::set_autostart(enabled)).await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Diagnostics {
    version: &'static str,
    os: String,
    config_path: String,
    config_warning: Option<String>,
}

#[tauri::command]
fn get_diagnostics(state: State<'_, AppState>) -> Diagnostics {
    Diagnostics {
        version: env!("CARGO_PKG_VERSION"),
        os: format!(
            "{} ({})",
            sysinfo::System::long_os_version().unwrap_or_else(|| "Windows".into()),
            std::env::consts::ARCH
        ),
        config_path: state.config_path.display().to_string(),
        config_warning: state.config_warning.clone(),
    }
}

#[tauri::command]
async fn list_dir(path: String) -> Result<ctrl_core::browse::Listing> {
    blocking(move || files::list(&path)).await
}

#[tauri::command]
async fn search_files(app: AppHandle, root: String, query: String) -> Result<ctrl_core::browse::Listing> {
    with(app, move |s| s.search.run(&root, &query)).await
}

#[tauri::command]
fn cancel_search(state: State<'_, AppState>) {
    state.search.cancel();
}

#[tauri::command]
async fn preview_text(path: String) -> Result<Option<String>> {
    blocking(move || files::preview_text(&path)).await
}

#[tauri::command]
async fn file_sha256(path: String) -> Result<String> {
    blocking(move || files::sha256(&path)).await
}

#[tauri::command]
async fn open_file(path: String, confirmed: bool) -> Result<()> {
    blocking(move || files::open(&path, confirmed)).await
}

#[tauri::command]
async fn recycle_items(paths: Vec<String>) -> Result<()> {
    blocking(move || fileops::recycle(&paths)).await
}

#[tauri::command]
async fn transfer_items(sources: Vec<String>, dest: String, move_them: bool) -> Result<()> {
    blocking(move || fileops::transfer(&sources, &dest, move_them, false)).await
}

#[tauri::command]
async fn rename_item(path: String, name: String) -> Result<()> {
    blocking(move || fileops::rename(&path, &name, false)).await
}

#[tauri::command]
async fn new_item(dir: String, name: String, folder: bool) -> Result<()> {
    blocking(move || fileops::create(&dir, &name, folder, false)).await
}

#[tauri::command]
async fn compress_items(paths: Vec<String>, dest: String) -> Result<String> {
    blocking(move || fileops::compress(&paths, &dest)).await
}

#[tauri::command]
async fn extract_zip(path: String) -> Result<String> {
    blocking(move || fileops::extract(&path)).await
}

/// Lets the preview play one media file, and nothing else.
#[tauri::command]
fn allow_media(app: AppHandle, path: String) -> Result<()> {
    if !files::local(&path)?.is_file() || !files::is_media(&path) {
        return Err("That file cannot be played.".into());
    }
    app.asset_protocol_scope().allow_file(&path).map_err(|e| e.to_string())
}

#[tauri::command]
async fn thumbnail(app: AppHandle, path: String, modified: u64, large: bool) -> Result<String> {
    with(app, move |s| {
        files::local(&path)?;
        s.images.get(&path, modified, if large { 1280 } else { 64 })
    })
    .await
}

#[tauri::command]
async fn app_icon(app: AppHandle, id: String) -> Result<String> {
    with(app, move |s| {
        let known = known_apps(s, false)?;
        let found = known.iter().find(|a| a.id == id).ok_or("Unknown application.")?;
        s.images.get(&format!("shell:AppsFolder\\{}", found.id), 0, 48)
    })
    .await
}

pub fn run() {
    let mut args = std::env::args().skip(1);
    if args.next().as_deref() == Some("--selftest") {
        let passed = args.next().is_some_and(|report| selftest::run(&report));
        std::process::exit(if passed { 0 } else { 1 });
    }
    let result = tauri::Builder::default()
        // Must be registered first. A second copy would overwrite the first one's settings.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| desktop::show_main(app)))
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .on_window_event(desktop::on_window_event)
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let config_path = app.path().app_config_dir()?.join("config.json");
            let (config, config_warning) = Config::load(&config_path);
            if config.start_minimized && std::env::args().any(|a| a == "--autostart") {
                if let Some(window) = app.get_webview_window("main") {
                    if config.close_to_tray {
                        window.hide()?;
                    } else {
                        window.minimize()?;
                    }
                }
            }
            let positions = app.path().app_config_dir()?.join("widgets.json");
            let phone_key = app.path().app_config_dir()?.join("phone.key");
            let phone_on = config.phone_access;
            let boost_file = app.path().app_config_dir()?.join("boost.json");
            let apps_cache = app.path().app_cache_dir()?.join("apps.json");
            let cached: Vec<apps::App> = std::fs::read(&apps_cache)
                .ok()
                .and_then(|b| serde_json::from_slice(&b).ok())
                .unwrap_or_default();
            app.manage(AppState {
                config: Mutex::new(config),
                config_path,
                config_warning,
                sampler: Mutex::new(metrics::Sampler::new()),
                processes: Mutex::new(processes::Processes::new()),
                apps: Mutex::new(cached),
                keep_awake: Mutex::default(),
                storage: storage::Storage::default(),
                duplicates: duplicates::Duplicates::default(),
                search: files::Search::default(),
                images: images::Images::default(),
                apps_cache,
                last_metrics: Mutex::default(),
                desktop: desktop::Desktop::load(positions),
                phone: phone::Phone::new(phone_key),
                boost_file,
            });
            phone::apply(app.handle(), phone_on);
            desktop::start(app.handle())?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_metrics, get_processes, terminate_process, get_config, save_config, clear_recent,
            list_apps, launch_app, open_location, open_settings, run_routine, list_startup,
            set_startup, get_controls, set_volume, set_mute, set_brightness, set_power_plan,
            set_keep_awake, get_disks, scan_folder, cancel_scan, reveal_path, cleanup_locations,
            cleanup_scan, cleanup_delete, get_autostart, set_autostart, get_diagnostics,
            duplicate_folders, duplicate_scan, duplicate_cancel, duplicate_remove,
            list_dir, preview_text, file_sha256, search_files, cancel_search, open_file, recycle_items, transfer_items, rename_item, new_item, compress_items, extract_zip, allow_media, thumbnail, app_icon,
            updates::check_update, updates::install_update,
            phone_link, new_phone_link, act_on_processes, boost_status, set_boost, get_volume, set_widget, show_main, shortcut_errors, get_tweaks, set_tweak, system_action
        ])
        .run(tauri::generate_context!());
    if let Err(e) = result {
        eprintln!("CTRL failed to start: {e}");
        std::process::exit(1);
    }
}
