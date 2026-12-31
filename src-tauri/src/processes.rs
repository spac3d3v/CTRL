use crate::util::Result;
use ctrl_core::process::{is_part_of, protection_reason};
use serde::{Deserialize, Serialize};
use std::{collections::HashMap, ffi::c_void};
use sysinfo::{Pid, ProcessesToUpdate, ProcessRefreshKind, System, UpdateKind};
use windows::core::{w, BOOL, HSTRING, PCWSTR};
use windows::Win32::Foundation::{CloseHandle, FILETIME, HANDLE, HWND, LPARAM, WPARAM};
use windows::Win32::Storage::FileSystem::{GetFileVersionInfoSizeW, GetFileVersionInfoW, VerQueryValueW};
use windows::Win32::System::RemoteDesktop::ProcessIdToSessionId;
use windows::Win32::System::Threading::*;
use windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GetWindow, GetWindowThreadProcessId, IsWindowVisible, PostMessageW, GW_OWNER, WM_CLOSE,
};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Process {
    pid: u32,
    name: String,
    description: Option<String>,
    path: Option<String>,
    cpu: f32,
    memory: u64,
    started: u64,
    protected_reason: Option<&'static str>,
}

/// A process as it was listed, so that a reused ID is never acted on.
#[derive(Deserialize)]
pub struct Target {
    pub pid: u32,
    pub started: u64,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Act {
    /// Ask its windows to close, so the app can prompt to save.
    Close,
    ForceEnd,
    /// Give way to other programs until it is restarted.
    SlowDown,
    NormalSpeed,
}

#[derive(Serialize, Default)]
pub struct Outcome {
    pub done: u32,
    pub failed: Vec<String>,
}

/// The FileDescription from the executable's version resource.
fn file_description(path: &str) -> Option<String> {
    let path = HSTRING::from(path);
    unsafe {
        let size = GetFileVersionInfoSizeW(&path, None);
        if size == 0 {
            return None;
        }
        let mut data = vec![0u8; size as usize];
        GetFileVersionInfoW(&path, None, size, data.as_mut_ptr() as *mut c_void).ok()?;
        let mut ptr: *mut c_void = std::ptr::null_mut();
        let mut len = 0u32;
        let block = data.as_ptr() as *const c_void;
        if !VerQueryValueW(block, w!("\\VarFileInfo\\Translation"), &mut ptr, &mut len).as_bool() || len < 4 {
            return None;
        }
        let lang = *(ptr as *const u16);
        let page = *(ptr as *const u16).add(1);
        let key = HSTRING::from(format!("\\StringFileInfo\\{lang:04x}{page:04x}\\FileDescription"));
        if !VerQueryValueW(block, PCWSTR(key.as_ptr()), &mut ptr, &mut len).as_bool() || len == 0 {
            return None;
        }
        let s = String::from_utf16_lossy(std::slice::from_raw_parts(ptr as *const u16, len as usize));
        let s = s.trim_end_matches('\0').trim().to_string();
        (!s.is_empty()).then_some(s)
    }
}

fn session_of(pid: u32) -> Option<u32> {
    let mut s = 0;
    unsafe { ProcessIdToSessionId(pid, &mut s) }.ok().map(|_| s)
}

fn reason(system: &System, pid: Pid) -> Option<&'static str> {
    let p = system.process(pid)?;
    let own = std::process::id();
    let windows_dir = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into());
    let exe = p.exe().map(|e| e.to_string_lossy().into_owned());
    protection_reason(
        pid.as_u32(),
        &p.name().to_string_lossy(),
        exe.as_deref(),
        is_part_of(pid.as_u32(), own, |id| {
            let p = system.process(Pid::from_u32(id))?;
            Some((p.name().to_string_lossy().into_owned(), p.parent().map(Pid::as_u32)))
        }),
        &windows_dir,
    )
    .or_else(|| (session_of(pid.as_u32()) != session_of(own)).then_some("Belongs to the system or another user"))
}

pub struct Processes {
    system: System,
    descriptions: HashMap<String, Option<String>>,
}

impl Processes {
    pub fn new() -> Self {
        Processes { system: System::new(), descriptions: HashMap::new() }
    }

    fn refresh(&mut self, which: ProcessesToUpdate<'_>) {
        self.system.refresh_processes_specifics(
            which,
            true,
            ProcessRefreshKind::nothing().with_cpu().with_memory().with_exe(UpdateKind::OnlyIfNotSet),
        );
    }

    pub fn list(&mut self) -> Vec<Process> {
        self.refresh(ProcessesToUpdate::All);
        let cores = std::thread::available_parallelism().map_or(1, |n| n.get()) as f32;
        let mut out = Vec::new();
        for (pid, p) in self.system.processes() {
            let path = p.exe().map(|e| e.to_string_lossy().into_owned());
            let description = path.as_ref().and_then(|path| {
                self.descriptions.entry(path.clone()).or_insert_with(|| file_description(path)).clone()
            });
            out.push(Process {
                pid: pid.as_u32(),
                name: p.name().to_string_lossy().into_owned(),
                description,
                path,
                cpu: (p.cpu_usage() / cores).min(100.0),
                memory: p.memory(),
                started: p.start_time(),
                protected_reason: reason(&self.system, *pid),
            });
        }
        out
    }

    /// Opens a listed process after checking that it is still the same one and may be touched.
    fn open(&mut self, t: &Target, access: PROCESS_ACCESS_RIGHTS) -> Result<HANDLE> {
        let id = Pid::from_u32(t.pid);
        let p = self.system.process(id).ok_or("That process has already exited.")?;
        if p.start_time() != t.started {
            return Err("That process has exited and its ID was reused. Nothing was done.".into());
        }
        if let Some(why) = reason(&self.system, id) {
            return Err(format!("CTRL will not touch this process: {why}."));
        }
        unsafe {
            let handle = OpenProcess(access | PROCESS_QUERY_LIMITED_INFORMATION, false, t.pid)
                .map_err(|_| "Access denied. The app may be running as administrator.".to_string())?;
            if let Err(e) = verify(handle, t.started) {
                let _ = CloseHandle(handle);
                return Err(e);
            }
            Ok(handle)
        }
    }

    pub fn terminate(&mut self, pid: u32, started: u64) -> Result<()> {
        self.refresh(ProcessesToUpdate::All);
        self.apply(&Target { pid, started }, Act::ForceEnd).map(drop)
    }

    /// True when something was actually done to the process.
    fn apply(&mut self, t: &Target, act: Act) -> Result<bool> {
        let access = match act {
            Act::Close => PROCESS_QUERY_LIMITED_INFORMATION,
            Act::ForceEnd => PROCESS_TERMINATE,
            Act::SlowDown | Act::NormalSpeed => PROCESS_SET_INFORMATION,
        };
        let handle = self.open(t, access)?;
        // SAFETY: the handle was just opened and is closed below.
        let result = unsafe {
            match act {
                Act::Close => Ok(ask_to_close(t.pid) > 0),
                Act::ForceEnd => TerminateProcess(handle, 1).map(|()| true).map_err(|e| format!("Windows refused to end it: {e}")),
                Act::SlowDown => change_priority(handle, true),
                Act::NormalSpeed => change_priority(handle, false),
            }
        };
        unsafe {
            let _ = CloseHandle(handle);
        }
        result
    }

    pub fn apply_all(&mut self, targets: &[Target], act: Act) -> Result<Outcome> {
        if targets.len() > 500 {
            return Err("Too many processes at once.".into());
        }
        self.refresh(ProcessesToUpdate::All);
        let mut out = Outcome::default();
        for t in targets {
            match self.apply(t, act) {
                Ok(true) => out.done += 1,
                Ok(false) => {}
                // Helper processes often leave with their parent.
                Err(e) if e.contains("already exited") => {}
                Err(e) => {
                    if !out.failed.contains(&e) {
                        out.failed.push(e);
                    }
                }
            }
        }
        Ok(out)
    }
}

/// Re-checks through the handle, which now pins one specific process.
unsafe fn verify(handle: HANDLE, started: u64) -> Result<()> {
    let (mut created, mut exit, mut kernel, mut user) =
        (FILETIME::default(), FILETIME::default(), FILETIME::default(), FILETIME::default());
    GetProcessTimes(handle, &mut created, &mut exit, &mut kernel, &mut user).map_err(|e| e.to_string())?;
    let ticks = (u64::from(created.dwHighDateTime) << 32) | u64::from(created.dwLowDateTime);
    let unix = (ticks / 10_000_000).saturating_sub(11_644_473_600);
    if unix.abs_diff(started) > 1 {
        return Err("The process changed. Nothing was done.".into());
    }
    let mut critical = BOOL(0);
    IsProcessCritical(handle, &mut critical).map_err(|e| e.to_string())?;
    if critical.as_bool() {
        return Err("Windows marks this process as critical.".into());
    }
    Ok(())
}

/// Only moves between normal and below normal, so a priority someone chose is left alone.
pub unsafe fn change_priority(handle: HANDLE, low: bool) -> Result<bool> {
    let (from, to) = if low {
        (NORMAL_PRIORITY_CLASS, BELOW_NORMAL_PRIORITY_CLASS)
    } else {
        (BELOW_NORMAL_PRIORITY_CLASS, NORMAL_PRIORITY_CLASS)
    };
    if GetPriorityClass(handle) != from.0 {
        return Ok(false);
    }
    SetPriorityClass(handle, to).map(|()| true).map_err(|e| format!("Windows refused to change its speed: {e}"))
}

/// Posts a close request to each main window the process is showing.
unsafe fn ask_to_close(pid: u32) -> u32 {
    struct Search {
        pid: u32,
        asked: u32,
    }
    unsafe extern "system" fn visit(window: HWND, data: LPARAM) -> BOOL {
        let search = &mut *(data.0 as *mut Search);
        let mut owner = 0;
        GetWindowThreadProcessId(window, Some(&mut owner));
        if owner == search.pid
            && IsWindowVisible(window).as_bool()
            && GetWindow(window, GW_OWNER).map_or(true, |w| w.is_invalid())
            && PostMessageW(Some(window), WM_CLOSE, WPARAM(0), LPARAM(0)).is_ok()
        {
            search.asked += 1;
        }
        BOOL(1)
    }
    let mut search = Search { pid, asked: 0 };
    let _ = EnumWindows(Some(visit), LPARAM(&mut search as *mut Search as isize));
    search.asked
}

/// Slows down, restores and ends a helper started for this purpose.
pub fn self_check() -> Result<String> {
    use std::os::windows::io::AsRawHandle;
    let mut child = std::process::Command::new("ping")
        .args(["-n", "30", "127.0.0.1"])
        .stdout(std::process::Stdio::null())
        .spawn()
        .map_err(|e| e.to_string())?;
    let handle = HANDLE(child.as_raw_handle());
    // SAFETY: the child owns this handle until it is dropped below.
    let result = unsafe {
        // Build machines may start programs below normal already.
        SetPriorityClass(handle, NORMAL_PRIORITY_CLASS)
            .map_err(|e| e.to_string())
            .and_then(|()| change_priority(handle, true))
            .and_then(|slowed| Ok((slowed, change_priority(handle, false)?)))
    };
    let _ = child.kill();
    let _ = child.wait();
    match result? {
        (true, true) => Ok("slowed a test process and restored it".into()),
        other => Err(format!("unexpected result {other:?}")),
    }
}
