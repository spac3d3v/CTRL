use crate::util::{text, Result};
use ctrl_core::{cleanup, scan};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::{atomic::{AtomicBool, Ordering}, Mutex};
use std::time::Duration;

const DAY: u64 = 24 * 60 * 60;

/// The only places cleanup can ever touch: (id, label, folder under LocalAppData, minimum age in days).
const LOCATIONS: &[(&str, &str, &str, u64)] = &[
    ("temp", "Temporary files", "Temp", 1),
    ("dumps", "App crash dumps", "CrashDumps", 7),
    ("shaders", "DirectX shader cache", "D3DSCache", 7),
];

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Location {
    id: &'static str,
    label: &'static str,
    path: String,
    min_age_days: u64,
}

fn folder(sub: &str) -> Option<PathBuf> {
    let base = PathBuf::from(std::env::var_os("LOCALAPPDATA")?);
    base.is_absolute().then(|| base.join(sub))
}

pub fn locations() -> Vec<Location> {
    LOCATIONS
        .iter()
        .filter_map(|(id, label, sub, days)| {
            let path = folder(sub)?;
            path.is_dir().then(|| Location { id, label, path: path.display().to_string(), min_age_days: *days })
        })
        .collect()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupScan {
    scan_id: u64,
    files: Vec<cleanup::Candidate>,
    total: u64,
    truncated: bool,
}

#[derive(Serialize)]
pub struct Failure {
    path: String,
    reason: String,
}

#[derive(Serialize)]
pub struct CleanupResult {
    deleted: usize,
    freed: u64,
    failed: Vec<Failure>,
}

#[derive(Default)]
pub struct Storage {
    cancel: AtomicBool,
    scanning: Mutex<()>,
    last: Mutex<(u64, Vec<cleanup::Candidate>)>,
}

impl Storage {
    pub fn scan(&self, path: &str) -> Result<scan::Report> {
        // Network paths can hang for minutes and are not local storage.
        if path.starts_with("\\\\") {
            return Err("Network locations are not supported.".into());
        }
        let _one = self.scanning.try_lock().map_err(text("A scan is already running"))?;
        self.cancel.store(false, Ordering::Relaxed);
        scan::scan(Path::new(path), 1_500_000, &self.cancel)
    }

    pub fn cancel(&self) {
        self.cancel.store(true, Ordering::Relaxed);
    }

    pub fn cleanup_scan(&self, selected: &[String]) -> Result<CleanupScan> {
        let mut files = Vec::new();
        let mut truncated = false;
        for (id, _, sub, days) in LOCATIONS {
            if !selected.iter().any(|s| s == id) {
                continue;
            }
            if let Some(root) = folder(sub) {
                truncated |= cleanup::collect(&root, Duration::from_secs(days * DAY), 5000, &mut files);
            }
        }
        let mut last = self.last.lock().map_err(text("Cleanup unavailable"))?;
        *last = (last.0 + 1, files.clone());
        let total = files.iter().map(|f| f.size).sum();
        Ok(CleanupScan { scan_id: last.0, files, total, truncated })
    }

    /// Deletes only entries from the latest scan, which is then discarded.
    pub fn cleanup_delete(&self, scan_id: u64, ids: &[usize]) -> Result<CleanupResult> {
        let mut last = self.last.lock().map_err(text("Cleanup unavailable"))?;
        if last.0 != scan_id || last.1.is_empty() {
            return Err("This list is out of date. Scan again.".into());
        }
        let files = std::mem::take(&mut last.1);
        let wanted: std::collections::HashSet<_> = ids.iter().collect();
        let mut result = CleanupResult { deleted: 0, freed: 0, failed: vec![] };
        for c in files.iter().filter(|c| wanted.contains(&c.id)) {
            match cleanup::delete(c) {
                Ok(()) => {
                    result.deleted += 1;
                    result.freed += c.size;
                }
                Err(reason) => result.failed.push(Failure { path: c.path.clone(), reason }),
            }
        }
        Ok(result)
    }
}
