//! Cleanup of fixed temporary locations: scan, review, then delete only what was listed.
use crate::scan::is_link;
use serde::Serialize;
use std::{fs, path::{Path, PathBuf}, time::{Duration, SystemTime}};

#[derive(Serialize, Clone, Debug)]
pub struct Candidate {
    pub id: usize,
    pub path: String,
    pub size: u64,
    #[serde(skip)]
    pub root: PathBuf,
    #[serde(skip)]
    pub modified: SystemTime,
}

/// Lists regular files under `root` untouched for at least `min_age`.
pub fn collect(root: &Path, min_age: Duration, limit: usize, out: &mut Vec<Candidate>) -> bool {
    let Ok(meta) = fs::symlink_metadata(root) else { return false };
    if !meta.is_dir() || is_link(&meta) {
        return false;
    }
    let now = SystemTime::now();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(rd) = fs::read_dir(&dir) else { continue };
        for e in rd.flatten() {
            let Ok(meta) = e.metadata() else { continue };
            if is_link(&meta) {
                continue;
            }
            if meta.is_dir() {
                stack.push(e.path());
                continue;
            }
            let Ok(modified) = meta.modified() else { continue };
            if now.duration_since(modified).map_or(true, |age| age < min_age) {
                continue;
            }
            if out.len() >= limit {
                return true;
            }
            out.push(Candidate {
                id: out.len(),
                path: e.path().to_string_lossy().into_owned(),
                size: meta.len(),
                root: root.to_path_buf(),
                modified,
            });
        }
    }
    false
}

/// Deletes one reviewed file, refusing if anything changed since the scan.
pub fn delete(c: &Candidate) -> Result<(), String> {
    let path = Path::new(&c.path);
    let meta = fs::symlink_metadata(path).map_err(|e| e.to_string())?;
    if !meta.is_file() || is_link(&meta) {
        return Err("No longer a regular file".into());
    }
    if meta.len() != c.size || meta.modified().ok() != Some(c.modified) {
        return Err("Changed since the scan".into());
    }
    // Guards against a parent folder being swapped for a junction after the scan.
    let real = fs::canonicalize(path).map_err(|e| e.to_string())?;
    let root = fs::canonicalize(&c.root).map_err(|e| e.to_string())?;
    if !real.starts_with(&root) {
        return Err("Outside the cleanup location".into());
    }
    fs::remove_file(real).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn temp(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("ctrl-clean-{tag}-{}", std::process::id()));
        fs::create_dir_all(d.join("root/sub")).unwrap();
        d
    }

    #[test]
    fn skips_recent_files_and_deletes_only_unchanged_ones() {
        let d = temp("a");
        fs::write(d.join("root/sub/f"), "abc").unwrap();
        fs::write(d.join("root/g"), "abc").unwrap();
        let mut out = vec![];
        collect(&d.join("root"), Duration::from_secs(3600), 10, &mut out);
        assert!(out.is_empty());
        collect(&d.join("root"), Duration::ZERO, 10, &mut out);
        assert_eq!(out.len(), 2);
        fs::write(&out[0].path, "changed!").unwrap();
        assert!(delete(&out[0]).is_err());
        delete(&out[1]).unwrap();
        assert!(!Path::new(&out[1].path).exists());
        fs::remove_dir_all(d).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn refuses_when_a_folder_is_swapped_for_a_link() {
        let d = temp("b");
        fs::write(d.join("root/sub/f"), "abc").unwrap();
        let mut out = vec![];
        collect(&d.join("root"), Duration::ZERO, 10, &mut out);
        fs::rename(d.join("root/sub"), d.join("outside")).unwrap();
        std::os::unix::fs::symlink(d.join("outside"), d.join("root/sub")).unwrap();
        assert!(delete(&out[0]).is_err());
        assert!(d.join("outside/f").exists());
        fs::remove_dir_all(d).unwrap();
    }
}
