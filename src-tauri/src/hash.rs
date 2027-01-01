//! SHA-256 for the Tools page.
use crate::util::{text, Result};
use std::path::Path;

/// SHA-256, to compare a download with the value its publisher lists.
pub fn sha256(path: &str) -> Result<String> {
    use sha2::{Digest, Sha256};
    let p = Path::new(path);
    // Local drives only: network shares can hang for minutes.
    let b = path.as_bytes();
    if !(b.len() >= 3 && b[0].is_ascii_alphabetic() && b[1] == b':' && b[2] == b'\\') {
        return Err("Only files on this PC's drives are supported.".into());
    }
    if !p.is_file() {
        return Err("Choose a file that exists.".into());
    }
    let mut file = std::fs::File::open(p).map_err(text("Cannot read file"))?;
    let mut hash = Sha256::new();
    let mut buffer = vec![0u8; 1 << 16];
    loop {
        match std::io::Read::read(&mut file, &mut buffer).map_err(text("Cannot read file"))? {
            0 => break,
            n => hash.update(&buffer[..n]),
        }
    }
    Ok(hash.finalize().iter().map(|b| format!("{b:02x}")).collect())
}
