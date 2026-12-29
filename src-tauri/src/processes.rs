use crate::util::Result;
use ctrl_core::process::{is_part_of, protection_reason};
use serde::Serialize;
use std::{collections::HashMap, ffi::c_void};
use sysinfo::{Pid, ProcessesToUpdate, ProcessRefreshKind, System, UpdateKind};
use windows::core::{w, BOOL, HSTRING, PCWSTR};
use windows::Win32::Foundation::{CloseHandle, FILETIME, HANDLE};
use windows::Win32::Storage::FileSystem::{GetFileVersionInfoSizeW, GetFileVersionInfoW, VerQueryValueW};
use windows::Win32::System::RemoteDesktop::ProcessIdToSessionId;
use windows::Win32::System::Threading::*;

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

    /// `started` must match the listed process so a reused PID is never terminated.
    pub fn terminate(&mut self, pid: u32, started: u64) -> Result<()> {
        let id = Pid::from_u32(pid);
        self.refresh(ProcessesToUpdate::All);
        let p = self.system.process(id).ok_or("That process has already exited.")?;
        if p.start_time() != started {
            return Err("That process has exited and its ID was reused. Nothing was ended.".into());
        }
        if let Some(why) = reason(&self.system, id) {
            return Err(format!("CTRL will not end this process: {why}."));
        }
        unsafe {
            let handle = OpenProcess(PROCESS_TERMINATE | PROCESS_QUERY_LIMITED_INFORMATION, false, pid)
                .map_err(|_| "Access denied. The app may be running as administrator.".to_string())?;
            let result = terminate_handle(handle, started);
            let _ = CloseHandle(handle);
            result
        }
    }
}

unsafe fn terminate_handle(handle: HANDLE, started: u64) -> Result<()> {
    // Re-check through the handle: it now pins one specific process.
    let (mut created, mut exit, mut kernel, mut user) =
        (FILETIME::default(), FILETIME::default(), FILETIME::default(), FILETIME::default());
    GetProcessTimes(handle, &mut created, &mut exit, &mut kernel, &mut user)
        .map_err(|e| e.to_string())?;
    let ticks = (u64::from(created.dwHighDateTime) << 32) | u64::from(created.dwLowDateTime);
    let unix = (ticks / 10_000_000).saturating_sub(11_644_473_600);
    if unix.abs_diff(started) > 1 {
        return Err("The process changed. Nothing was ended.".into());
    }
    let mut critical = BOOL(0);
    IsProcessCritical(handle, &mut critical).map_err(|e| e.to_string())?;
    if critical.as_bool() {
        return Err("Windows marks this process as critical.".into());
    }
    TerminateProcess(handle, 1).map_err(|e| format!("Windows refused to end it: {e}"))
}
