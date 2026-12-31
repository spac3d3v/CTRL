//! `ctrl.exe --selftest report.txt`: read-only checks of the Windows integrations,
//! run on every GitHub build.
use crate::{apps, controls, fileops, images, metrics, processes, startup, tweaks, util};

pub fn run(report: &str) -> bool {
    use windows::Win32::System::Com::{CoInitializeEx, COINIT_APARTMENTTHREADED};
    // SAFETY: this short-lived thread exits with the process.
    let _ = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
    let mut lines = Vec::new();
    let mut ok = true;
    let mut check = |name: &str, required: bool, result: util::Result<String>| {
        ok &= result.is_ok() || !required;
        let (state, detail) = match result {
            Ok(d) => ("PASS", d),
            Err(e) => (if required { "FAIL" } else { "UNAVAILABLE" }, e),
        };
        lines.push(format!("{state} {name}: {detail}"));
    };

    let mut sampler = metrics::Sampler::new();
    check("metrics", true, sampler.sample().map(|_| "read".into()));
    let count = processes::Processes::new().list().len();
    check("processes", true, if count > 3 { Ok(format!("{count} listed")) } else { Err("none".into()) });
    let installed = apps::list();
    check("apps", true, installed.as_ref().map(|a| format!("{} found", a.len())).map_err(Clone::clone));
    let icon = installed.ok().and_then(|a| a.first().map(|a| format!("shell:AppsFolder\\{}", a.id)));
    check(
        "app icon",
        false,
        icon.ok_or_else(|| "no apps".to_string())
            .and_then(|t| images::Images::default().get(&t, 0, 48))
            .map(|u| format!("{} characters", u.len())),
    );
    check("startup entries", true, Ok(format!("{} found", startup::list().len())));
    check("controls", true, Ok(controls::summary()));
    check("windows settings", true, tweaks::self_check());
    check("game boost", true, crate::boost::self_check());
    check("process speed", true, processes::self_check());
    check("file operations", true, file_operations());
    let written = std::fs::write(report, lines.join("\n")).is_ok();
    ok && written
}

/// New folder, new file, rename, copy, move, zip and unzip inside a scratch folder.
fn file_operations() -> util::Result<String> {
    let base = std::env::temp_dir().join(format!("ctrl-selftest-{}", std::process::id()));
    std::fs::create_dir_all(base.join("out")).map_err(|e| e.to_string())?;
    let at = |p: &str| base.join(p).display().to_string();
    let root = base.display().to_string();
    let result = (|| {
        fileops::create(&root, "folder", true, true)?;
        fileops::create(&at("folder"), "a.txt", false, true)?;
        fileops::rename(&at("folder\\a.txt"), "b.txt", true)?;
        fileops::transfer(&[at("folder\\b.txt")], &root, false, true)?;
        fileops::transfer(&[at("b.txt")], &at("out"), true, true)?;
        let zip = ctrl_core::ops::compress(&[base.join("folder")], &base)?;
        let unzipped = ctrl_core::ops::extract(&zip, 1 << 20, |_| {})?;
        for p in [base.join("folder\\b.txt"), base.join("out\\b.txt"), unzipped.join("folder\\b.txt")] {
            if !p.is_file() {
                return Err(format!("missing {}", p.display()));
            }
        }
        Ok("create, rename, copy, move, zip and unzip all worked".to_string())
    })();
    let _ = std::fs::remove_dir_all(&base);
    result
}
