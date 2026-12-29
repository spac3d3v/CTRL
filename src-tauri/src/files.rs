//! File explorer: list, search, open and recycle.
use crate::util::{shell_open, text, Result};
use ctrl_core::{browse, dupes};
use std::path::Path;
use std::sync::{atomic::{AtomicBool, Ordering}, Mutex};

/// Local drive paths only: network shares can hang for minutes.
pub fn local(path: &str) -> Result<&Path> {
    let b = path.as_bytes();
    let drive = b.len() >= 3 && b[0].is_ascii_alphabetic() && b[1] == b':' && b[2] == b'\\';
    if !drive || path.contains('\0') {
        return Err("Only folders on this PC's drives are supported.".into());
    }
    Ok(Path::new(path))
}

#[derive(Default)]
pub struct Search {
    cancel: AtomicBool,
    busy: Mutex<()>,
}

impl Search {
    pub fn run(&self, root: &str, query: &str) -> Result<browse::Listing> {
        let root = local(root)?;
        let _one = self.busy.try_lock().map_err(text("A search is already running"))?;
        self.cancel.store(false, Ordering::Relaxed);
        browse::search(root, query, 500, 500_000, &self.cancel)
    }

    pub fn cancel(&self) {
        self.cancel.store(true, Ordering::Relaxed);
    }
}

pub fn list(path: &str) -> Result<browse::Listing> {
    browse::list(local(path)?, 5000)
}

pub fn open(path: &str, confirmed: bool) -> Result<()> {
    let p = local(path)?;
    if !p.is_file() {
        return Err("That file no longer exists.".into());
    }
    if browse::runs_code(p) && !confirmed {
        return Err("This file runs code and needs confirmation.".into());
    }
    shell_open(path)
}

/// Single files only, never folders or anything under Windows or application folders.
pub fn recycle(path: &str) -> Result<()> {
    let p = local(path)?;
    let meta = std::fs::symlink_metadata(p).map_err(text("Cannot read file"))?;
    if !meta.is_file() {
        return Err("Only single files can be recycled here.".into());
    }
    if dupes::is_excluded(p) {
        return Err("CTRL does not remove files from system or application folders.".into());
    }
    crate::duplicates::recycle_file(path)
}
