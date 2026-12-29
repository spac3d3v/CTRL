//! Finds files with identical contents. Reads only; removal is the caller's job.
use crate::scan::is_link;
use serde::Serialize;
use std::{collections::{HashMap, HashSet}, fs::{self, File}, io::{self, Read}, path::{Path, PathBuf}};
use std::sync::atomic::{AtomicBool, Ordering};

/// Folder names that are never searched, wherever they appear.
const EXCLUDED: &[&str] = &[
    "windows", "program files", "program files (x86)", "programdata", "appdata",
    "$recycle.bin", "system volume information", ".git", "node_modules",
];

pub fn is_excluded(path: &Path) -> bool {
    path.components()
        .any(|c| EXCLUDED.iter().any(|x| c.as_os_str().to_string_lossy().eq_ignore_ascii_case(x)))
}

#[derive(Serialize, Clone, Debug)]
pub struct Copy {
    pub id: usize,
    pub path: String,
    /// Seconds since 1970.
    pub modified: u64,
}

#[derive(Serialize, Clone, Debug)]
pub struct Group {
    pub size: u64,
    #[serde(skip)]
    pub hash: [u8; 32],
    pub files: Vec<Copy>,
}

#[derive(Serialize, Default, Debug)]
pub struct Report {
    pub groups: Vec<Group>,
    pub checked: usize,
    pub skipped: usize,
    pub truncated: bool,
}

/// Hashes at most `limit` bytes, stopping early if cancelled.
pub fn hash(path: &Path, limit: u64, cancel: &AtomicBool) -> io::Result<[u8; 32]> {
    let mut reader = File::open(path)?.take(limit);
    let mut hasher = blake3::Hasher::new();
    let mut buf = vec![0; 1 << 16];
    loop {
        if cancel.load(Ordering::Relaxed) {
            return Err(io::Error::new(io::ErrorKind::Interrupted, "cancelled"));
        }
        match reader.read(&mut buf)? {
            0 => return Ok(*hasher.finalize().as_bytes()),
            n => { hasher.update(&buf[..n]); }
        }
    }
}

/// `identity` returns the same value for hard links to one file, so they are not
/// reported as copies.
pub fn find(
    roots: &[PathBuf],
    budget: usize,
    cancel: &AtomicBool,
    identity: impl Fn(&Path) -> Option<(u64, u64)>,
) -> Result<Report, String> {
    let mut report = Report::default();
    let mut by_size: HashMap<u64, Vec<(PathBuf, u64)>> = HashMap::new();
    let mut seen = HashSet::new();
    let mut stack = Vec::new();
    for root in roots {
        let meta = fs::symlink_metadata(root).map_err(|e| format!("Cannot open {}: {e}", root.display()))?;
        if !root.is_absolute() || !meta.is_dir() {
            return Err(format!("{} is not a folder.", root.display()));
        }
        if is_link(&meta) {
            return Err(format!("{} is a link or cloud-synced folder, which is not searched.", root.display()));
        }
        if is_excluded(root) {
            return Err(format!("{} is a system or application folder.", root.display()));
        }
        stack.push(root.clone());
    }
    while let Some(dir) = stack.pop() {
        if cancel.load(Ordering::Relaxed) || report.checked >= budget {
            report.truncated = true;
            break;
        }
        // Overlapping roots must not list a file twice.
        if !seen.insert(dir.clone()) {
            continue;
        }
        let Ok(rd) = fs::read_dir(&dir) else { report.skipped += 1; continue };
        for e in rd {
            let Ok((path, meta)) = e.and_then(|e| Ok((e.path(), e.metadata()?))) else {
                report.skipped += 1;
                continue;
            };
            if is_link(&meta) || is_excluded(&path) {
                report.skipped += 1;
            } else if meta.is_dir() {
                stack.push(path);
            } else if meta.len() > 0 {
                report.checked += 1;
                let modified = meta.modified().ok()
                    .and_then(|m| m.duration_since(std::time::UNIX_EPOCH).ok())
                    .map_or(0, |d| d.as_secs());
                by_size.entry(meta.len()).or_default().push((path, modified));
            }
        }
    }

    let mut next_id = 0;
    for (size, files) in by_size {
        if files.len() < 2 {
            continue;
        }
        // A cheap first-block comparison avoids reading most large files in full.
        let mut by_start: HashMap<[u8; 32], Vec<(PathBuf, u64)>> = HashMap::new();
        for f in files {
            match hash(&f.0, 1 << 16, cancel) {
                Ok(h) => by_start.entry(h).or_default().push(f),
                Err(_) => report.skipped += 1,
            }
        }
        for candidates in by_start.into_values().filter(|c| c.len() > 1) {
            let mut by_hash: HashMap<[u8; 32], Vec<(PathBuf, u64)>> = HashMap::new();
            let mut identities = HashSet::new();
            for f in candidates {
                if identity(&f.0).is_some_and(|id| !identities.insert(id)) {
                    continue;
                }
                match hash(&f.0, u64::MAX, cancel) {
                    Ok(h) => by_hash.entry(h).or_default().push(f),
                    Err(_) => report.skipped += 1,
                }
            }
            for (hash, mut same) in by_hash.into_iter().filter(|(_, s)| s.len() > 1) {
                same.sort_by(|a, b| (a.1, &a.0).cmp(&(b.1, &b.0))); // oldest first
                let files = same.into_iter().map(|(p, modified)| {
                    next_id += 1;
                    Copy { id: next_id, path: p.to_string_lossy().into_owned(), modified }
                }).collect();
                report.groups.push(Group { size, hash, files });
            }
        }
    }
    report.truncated |= cancel.load(Ordering::Relaxed);
    report.groups.sort_by_key(|g| std::cmp::Reverse(g.size * (g.files.len() as u64 - 1)));
    if report.groups.len() > 500 {
        report.groups.truncate(500);
        report.truncated = true;
    }
    Ok(report)
}

/// Which chosen files may be removed. Every group must keep one untouched copy, and
/// both it and each removed file must still match what was scanned.
pub fn plan(groups: &[Group], chosen: &HashSet<usize>) -> Result<(Vec<String>, Vec<(String, &'static str)>), String> {
    if groups.iter().any(|g| g.files.iter().all(|f| chosen.contains(&f.id))) {
        return Err("Keep at least one copy in every group.".into());
    }
    let never = AtomicBool::new(false);
    let unchanged = |path: &str, g: &Group| {
        let p = Path::new(path);
        fs::symlink_metadata(p).is_ok_and(|m| m.is_file() && !is_link(&m) && m.len() == g.size)
            && hash(p, u64::MAX, &never).is_ok_and(|h| h == g.hash)
    };
    let (mut remove, mut refused) = (vec![], vec![]);
    for g in groups {
        let picked: Vec<_> = g.files.iter().filter(|f| chosen.contains(&f.id)).collect();
        if picked.is_empty() {
            continue;
        }
        let keeper = g.files.iter().filter(|f| !chosen.contains(&f.id)).any(|f| unchanged(&f.path, g));
        for f in picked {
            if !keeper {
                refused.push((f.path.clone(), "The copy being kept has changed or gone"));
            } else if !unchanged(&f.path, g) {
                refused.push((f.path.clone(), "Changed since the scan"));
            } else {
                remove.push(f.path.clone());
            }
        }
    }
    Ok((remove, refused))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn setup(tag: &str) -> PathBuf {
        // Not the temp folder: on Windows that is inside AppData, which is never searched.
        let d = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join(format!("../../target/ctrl-dupe-{tag}-{}", std::process::id()));
        fs::create_dir_all(d.join("sub")).unwrap();
        fs::create_dir_all(d.join("AppData")).unwrap();
        let d = fs::canonicalize(d).unwrap();
        for p in ["a", "sub/b", "AppData/c"] { fs::write(d.join(p), "same contents").unwrap(); }
        fs::write(d.join("other"), "same  length!").unwrap();
        d
    }
    fn run(d: &Path) -> Report {
        // The root is listed twice to prove overlapping choices are harmless.
        find(&[d.to_path_buf(), d.to_path_buf()], 100, &AtomicBool::new(false), |_| None).unwrap()
    }

    #[test]
    fn matches_contents_not_size_and_skips_excluded_folders() {
        let d = setup("a");
        let r = run(&d);
        assert_eq!(r.groups.len(), 1);
        assert_eq!(r.groups[0].files.len(), 2);
        let linked = find(std::slice::from_ref(&d), 100, &AtomicBool::new(false), |_| Some((1, 1))).unwrap();
        assert!(linked.groups.is_empty());
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn always_keeps_a_verified_copy() {
        let d = setup("b");
        let r = run(&d);
        let ids: Vec<usize> = r.groups[0].files.iter().map(|f| f.id).collect();
        assert!(plan(&r.groups, &ids.iter().copied().collect()).is_err());
        let one = HashSet::from([ids[1]]);
        assert_eq!(plan(&r.groups, &one).unwrap().0, vec![r.groups[0].files[1].path.clone()]);
        fs::write(&r.groups[0].files[0].path, "edited since!").unwrap();
        let (remove, refused) = plan(&r.groups, &one).unwrap();
        assert!(remove.is_empty() && refused.len() == 1);
        fs::remove_dir_all(d).unwrap();
    }
}
