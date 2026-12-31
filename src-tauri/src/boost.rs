//! Game boost: a few reversible changes, with the previous values saved first.
use crate::controls::{self, KeepAwake};
use crate::tweaks;
use crate::util::{text, Result};
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Serialize, Deserialize)]
struct Before {
    plan: Option<String>,
    game_mode: bool,
    recording: bool,
    keep_awake: bool,
}

#[derive(Serialize)]
pub struct Status {
    active: bool,
    /// What happened in words, including anything Windows refused.
    notes: Vec<String>,
}

pub fn status(file: &Path) -> Status {
    Status { active: file.exists(), notes: vec![] }
}

pub fn start(file: &Path, awake: &mut KeepAwake) -> Result<Status> {
    if file.exists() {
        return Ok(status(file));
    }
    let before = Before {
        plan: controls::active_plan_id(),
        game_mode: tweaks::get("gameMode").unwrap_or(true),
        recording: tweaks::get("recording").unwrap_or(true),
        keep_awake: awake.active(),
    };
    // Saved before changing anything, so it can be undone even after a crash.
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir).map_err(text("Cannot save current settings"))?;
    }
    let json = serde_json::to_vec(&before).map_err(text("Cannot save current settings"))?;
    std::fs::write(file, json).map_err(text("Cannot save current settings"))?;

    let mut notes = Vec::new();
    let mut note = |done: Result<()>, what: &str| {
        notes.push(match done {
            Ok(()) => what.to_string(),
            Err(e) => format!("Not changed: {what}. {e}"),
        })
    };
    match controls::high_performance_id() {
        Some(id) => note(controls::set_power_plan(&id), "High performance power plan"),
        None => note(Err("This PC does not offer it.".into()), "High performance power plan"),
    }
    note(tweaks::set("gameMode", true), "Windows Game Mode on");
    note(tweaks::set("recording", false), "Background game recording off");
    note(awake.set(true), "Screen and PC kept awake");
    Ok(Status { active: true, notes })
}

pub fn stop(file: &Path, awake: &mut KeepAwake) -> Result<Status> {
    let Ok(json) = std::fs::read(file) else { return Ok(status(file)) };
    let before: Before = serde_json::from_slice(&json).map_err(text("The saved settings are damaged"))?;
    let mut notes = Vec::new();
    if let Some(plan) = &before.plan {
        if let Err(e) = controls::set_power_plan(plan) {
            notes.push(format!("Power plan not restored. {e}"));
        }
    }
    for (id, on) in [("gameMode", before.game_mode), ("recording", before.recording)] {
        if let Err(e) = tweaks::set(id, on) {
            notes.push(e);
        }
    }
    awake.set(before.keep_awake)?;
    // Keep the saved values if anything failed, so that Stop can be tried again.
    if notes.is_empty() {
        std::fs::remove_file(file).map_err(text("Cannot clear saved settings"))?;
        notes.push("Your previous settings are back.".into());
    }
    Ok(Status { active: file.exists(), notes })
}

/// Turns boost on and off again and checks the power plan returned.
pub fn self_check() -> Result<String> {
    let file = std::env::temp_dir().join(format!("ctrl-boost-check-{}.json", std::process::id()));
    let mut awake = KeepAwake::default();
    let plan = controls::active_plan_id();
    let on = start(&file, &mut awake)?;
    let off = stop(&file, &mut awake)?;
    if off.active || controls::active_plan_id() != plan {
        return Err(format!("not restored: {}", off.notes.join("; ")));
    }
    Ok(on.notes.join("; "))
}
