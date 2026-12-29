//! Read-only folder size analysis. Links and junctions are never followed.
use serde::Serialize;
use std::{cmp::Reverse, collections::BinaryHeap, fs, path::{Path, PathBuf}};
use std::sync::atomic::{AtomicBool, Ordering};

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub name: String,
    pub path: String,
    pub size: u64,
    pub is_dir: bool,
}

#[derive(Serialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub path: String,
    pub total: u64,
    pub children: Vec<Entry>,
    pub largest: Vec<Entry>,
    pub skipped: u64,
    pub truncated: bool,
}

pub fn is_link(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return true; // reparse point: junction, symlink or cloud placeholder
        }
    }
    meta.file_type().is_symlink()
}

struct Walker<'a> {
    cancel: &'a AtomicBool,
    budget: u64,
    top: BinaryHeap<Reverse<(u64, PathBuf)>>,
    report: Report,
}

impl Walker<'_> {
    fn size_of(&mut self, root: PathBuf, meta: fs::Metadata) -> u64 {
        let mut total = 0;
        let mut stack = vec![(root, meta)];
        while let Some((path, meta)) = stack.pop() {
            if self.budget == 0 || self.cancel.load(Ordering::Relaxed) {
                self.report.truncated = true;
                break;
            }
            self.budget -= 1;
            if is_link(&meta) {
                self.report.skipped += 1;
            } else if meta.is_dir() {
                match fs::read_dir(&path) {
                    Ok(rd) => for e in rd {
                        match e.and_then(|e| Ok((e.path(), e.metadata()?))) {
                            Ok(x) => stack.push(x),
                            Err(_) => self.report.skipped += 1,
                        }
                    },
                    Err(_) => self.report.skipped += 1,
                }
            } else {
                total += meta.len();
                self.top.push(Reverse((meta.len(), path)));
                if self.top.len() > 25 {
                    self.top.pop();
                }
            }
        }
        total
    }
}

fn entry(path: &Path, size: u64, is_dir: bool) -> Entry {
    Entry {
        name: path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
        path: path.to_string_lossy().into_owned(),
        size,
        is_dir,
    }
}

pub fn scan(root: &Path, budget: u64, cancel: &AtomicBool) -> Result<Report, String> {
    if !root.is_absolute() {
        return Err("A full folder path is required.".into());
    }
    let rd = fs::read_dir(root).map_err(|e| format!("Cannot open folder: {e}"))?;
    let mut w = Walker { cancel, budget, top: BinaryHeap::new(), report: Report::default() };
    w.report.path = root.to_string_lossy().into_owned();
    for e in rd {
        let Ok((path, meta)) = e.and_then(|e| Ok((e.path(), e.metadata()?))) else {
            w.report.skipped += 1;
            continue;
        };
        let is_dir = meta.is_dir() && !is_link(&meta);
        let size = w.size_of(path.clone(), meta);
        w.report.total += size;
        w.report.children.push(entry(&path, size, is_dir));
    }
    w.report.children.sort_by_key(|e| Reverse(e.size));
    w.report.children.truncate(200);
    let mut top: Vec<_> = w.top.into_vec();
    top.sort();
    w.report.largest = top.into_iter().map(|Reverse((s, p))| entry(&p, s, false)).collect();
    Ok(w.report)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sums_folders_and_ignores_links() {
        let d = std::env::temp_dir().join(format!("ctrl-scan-{}", std::process::id()));
        fs::create_dir_all(d.join("a/b")).unwrap();
        fs::write(d.join("a/b/big"), [0; 100]).unwrap();
        fs::write(d.join("small"), [0; 10]).unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(d.join("a"), d.join("link")).unwrap();
        let r = scan(&d, 1000, &AtomicBool::new(false)).unwrap();
        assert_eq!(r.total, 110);
        assert_eq!(r.children[0].name, "a");
        assert_eq!(r.largest[0].name, "big");
        assert!(scan(&d, 1, &AtomicBool::new(false)).unwrap().truncated);
        fs::remove_dir_all(d).unwrap();
    }
}
