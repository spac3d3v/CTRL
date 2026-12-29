//! The `StartupApproved` registry value Task Manager uses to toggle startup items.
/// First byte even (or value absent) means enabled; odd means disabled.
pub fn is_enabled(value: Option<&[u8]>) -> bool {
    value.and_then(|v| v.first()).map_or(true, |b| b & 1 == 0)
}

/// 12 bytes: state, three zero bytes, then the FILETIME of disabling.
pub fn approved_value(enabled: bool, filetime: u64) -> [u8; 12] {
    let mut out = [0u8; 12];
    out[0] = if enabled { 2 } else { 3 };
    if !enabled {
        out[4..].copy_from_slice(&filetime.to_le_bytes());
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn round_trip() {
        assert!(is_enabled(None));
        assert!(is_enabled(Some(&approved_value(true, 9))));
        assert!(!is_enabled(Some(&approved_value(false, 9))));
        assert!(is_enabled(Some(&[6, 0])));
    }
}
