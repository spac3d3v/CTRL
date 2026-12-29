//! Turns per-process GPU engine counters into one figure, as Task Manager does.
use std::collections::HashMap;

/// Instance names look like `pid_12_luid_0x0_0xA_phys_0_eng_0_engtype_3D`.
/// Sums each physical engine across processes and reports the busiest one.
pub fn busiest_engine(samples: &[(String, f64)]) -> Option<f64> {
    let mut engines: HashMap<&str, f64> = HashMap::new();
    for (name, value) in samples {
        let Some(at) = name.find("luid_") else { continue };
        if value.is_finite() && *value >= 0.0 {
            *engines.entry(&name[at..]).or_default() += value;
        }
    }
    engines.into_values().reduce(f64::max).map(|v| v.min(100.0))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sums_processes_per_engine() {
        let s = |n: &str, v| (n.to_string(), v);
        let got = busiest_engine(&[
            s("pid_1_luid_A_eng_0_engtype_3D", 30.0),
            s("pid_2_luid_A_eng_0_engtype_3D", 25.0),
            s("pid_1_luid_A_eng_1_engtype_Copy", 40.0),
        ]);
        assert_eq!(got, Some(55.0));
        assert_eq!(busiest_engine(&[]), None);
    }
}
