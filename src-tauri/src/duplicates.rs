//! Windows side of the duplicate cleaner. Removal goes to the Recycle Bin only.
use crate::util::{take_pwstr, text, Result};
use ctrl_core::dupes;
use serde::Serialize;
use std::{collections::HashSet, os::windows::io::AsRawHandle, path::{Path, PathBuf}};
use std::sync::{atomic::{AtomicBool, Ordering}, Mutex};
use windows::core::HSTRING;
use windows::Win32::Foundation::HANDLE;
use windows::Win32::Storage::FileSystem::{GetDriveTypeW, GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION};
use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_ALL};
use windows::Win32::UI::Shell::*;

#[derive(Serialize)]
pub struct Folder {
    name: &'static str,
    path: String,
}

/// The user's own folders, wherever Windows has them.
pub fn folders() -> Vec<Folder> {
    [
        ("Downloads", &FOLDERID_Downloads),
        ("Desktop", &FOLDERID_Desktop),
        ("Documents", &FOLDERID_Documents),
        ("Pictures", &FOLDERID_Pictures),
        ("Videos", &FOLDERID_Videos),
        ("Music", &FOLDERID_Music),
    ]
    .into_iter()
    .filter_map(|(name, id)| {
        let path = unsafe { take_pwstr(SHGetKnownFolderPath(id, KF_FLAG_DEFAULT, None).ok()?) };
        Path::new(&path).is_dir().then_some(Folder { name, path })
    })
    .collect()
}

fn identity(path: &Path) -> Option<(u64, u64)> {
    let file = std::fs::File::open(path).ok()?;
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    unsafe { GetFileInformationByHandle(HANDLE(file.as_raw_handle()), &mut info) }.ok()?;
    let index = (u64::from(info.nFileIndexHigh) << 32) | u64::from(info.nFileIndexLow);
    Some((info.dwVolumeSerialNumber.into(), index))
}

/// Only internal drives are sure to have a Recycle Bin.
pub fn on_fixed_drive(path: &str) -> bool {
    let b = path.as_bytes();
    if b.len() < 3 || b[1] != b':' {
        return false;
    }
    const DRIVE_FIXED: u32 = 3;
    unsafe { GetDriveTypeW(&HSTRING::from(&path[..3])) == DRIVE_FIXED }
}

pub fn recycle_file(path: &str) -> Result<()> {
    if !on_fixed_drive(path) {
        return Err("Only files on internal drives can go to the Recycle Bin.".into());
    }
    unsafe {
        let op: IFileOperation = CoCreateInstance(&FileOperation, None, CLSCTX_ALL).map_err(text("Recycle Bin unavailable"))?;
        // No "yes to all" flag, and Windows must warn before any permanent deletion.
        op.SetOperationFlags(FOFX_RECYCLEONDELETE | FOFX_EARLYFAILURE | FOF_NOERRORUI | FOF_WANTNUKEWARNING)
            .map_err(text("Recycle Bin unavailable"))?;
        let item: IShellItem = SHCreateItemFromParsingName(&HSTRING::from(path), None).map_err(text("Cannot open file"))?;
        op.DeleteItem(&item, None).map_err(text("Cannot recycle"))?;
        op.PerformOperations().map_err(text("Cannot recycle (the file may be in use)"))?;
    }
    if Path::new(path).exists() {
        return Err("Left in place (in use or cancelled)".into());
    }
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Scan {
    scan_id: u64,
    #[serde(flatten)]
    report: dupes::Report,
}

#[derive(Serialize)]
pub struct Failure {
    path: String,
    reason: String,
}

#[derive(Serialize)]
pub struct Outcome {
    removed: usize,
    failed: Vec<Failure>,
}

#[derive(Default)]
pub struct Duplicates {
    cancel: AtomicBool,
    busy: Mutex<()>,
    last: Mutex<(u64, Vec<dupes::Group>)>,
}

impl Duplicates {
    pub fn cancel(&self) {
        self.cancel.store(true, Ordering::Relaxed);
    }

    pub fn scan(&self, paths: &[String]) -> Result<Scan> {
        if paths.is_empty() || paths.len() > 10 {
            return Err("Choose between 1 and 10 folders.".into());
        }
        if !paths.iter().all(|p| on_fixed_drive(p)) {
            return Err("Only folders on internal drives can be searched.".into());
        }
        let _one = self.busy.try_lock().map_err(text("A scan is already running"))?;
        self.cancel.store(false, Ordering::Relaxed);
        let roots: Vec<PathBuf> = paths.iter().map(PathBuf::from).collect();
        let report = dupes::find(&roots, 200_000, &self.cancel, identity)?;
        let mut last = self.last.lock().map_err(text("Duplicate cleaner unavailable"))?;
        *last = (last.0 + 1, report.groups.clone());
        Ok(Scan { scan_id: last.0, report })
    }

    pub fn remove(&self, scan_id: u64, ids: &[usize]) -> Result<Outcome> {
        let mut last = self.last.lock().map_err(text("Duplicate cleaner unavailable"))?;
        if last.0 != scan_id || last.1.is_empty() {
            return Err("These results are out of date. Scan again.".into());
        }
        let chosen: HashSet<usize> = ids.iter().copied().collect();
        let (remove, refused) = dupes::plan(&last.1, &chosen)?;
        last.1.clear(); // one removal per scan
        let mut outcome = Outcome {
            removed: 0,
            failed: refused.into_iter().map(|(path, why)| Failure { path, reason: why.into() }).collect(),
        };
        for path in remove {
            match recycle_file(&path) {
                Ok(()) => outcome.removed += 1,
                Err(reason) => outcome.failed.push(Failure { path, reason }),
            }
        }
        Ok(outcome)
    }
}
