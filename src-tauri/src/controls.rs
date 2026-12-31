//! Volume, brightness, power plans and keep-awake.
use crate::util::{text, Result};
use serde::{Deserialize, Serialize};
use std::sync::mpsc;
use windows::core::{BOOL, GUID, PWSTR};
use windows::Win32::Devices::Display::*;
use windows::Win32::Foundation::{LocalFree, HLOCAL, LPARAM, RECT};
use windows::Win32::Graphics::Gdi::{EnumDisplayMonitors, HDC, HMONITOR};
use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
use windows::Win32::Media::Audio::{eConsole, eRender, IMMDeviceEnumerator, MMDeviceEnumerator};
use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_ALL};
use windows::Win32::System::Power::*;
use wmi::{COMLibrary, WMIConnection};

#[derive(Serialize)]
pub struct Volume {
    level: f32,
    muted: bool,
}

#[derive(Serialize)]
pub struct Display {
    id: String,
    name: String,
    level: u32,
}

#[derive(Serialize)]
pub struct PowerPlan {
    id: String,
    name: String,
    active: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Controls {
    volume: Option<Volume>,
    volume_error: Option<String>,
    displays: Vec<Display>,
    power_plans: Vec<PowerPlan>,
    keep_awake: bool,
}

fn endpoint() -> Result<IAudioEndpointVolume> {
    unsafe {
        let devices: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
            .map_err(text("Audio service unavailable"))?;
        devices
            .GetDefaultAudioEndpoint(eRender, eConsole)
            .and_then(|d| d.Activate::<IAudioEndpointVolume>(CLSCTX_ALL, None))
            .map_err(|_| "No audio output device is available.".to_string())
    }
}

pub fn volume() -> Result<Volume> {
    let e = endpoint()?;
    unsafe {
        Ok(Volume {
            level: e.GetMasterVolumeLevelScalar().map_err(text("Cannot read volume"))? * 100.0,
            muted: e.GetMute().map_err(text("Cannot read mute state"))?.as_bool(),
        })
    }
}

pub fn set_volume(level: f32) -> Result<()> {
    if !(0.0..=100.0).contains(&level) {
        return Err("Volume must be between 0 and 100.".into());
    }
    unsafe { endpoint()?.SetMasterVolumeLevelScalar(level / 100.0, std::ptr::null()) }
        .map_err(text("Cannot set volume"))
}

pub fn set_mute(muted: bool) -> Result<()> {
    unsafe { endpoint()?.SetMute(muted, std::ptr::null()) }.map_err(text("Cannot change mute"))
}

pub fn toggle_mute() -> Result<()> {
    set_mute(!volume()?.muted)
}

// ---- Laptop panels (WMI) ----

#[derive(Deserialize)]
#[serde(rename = "WmiMonitorBrightness", rename_all = "PascalCase")]
struct WmiBrightness {
    instance_name: String,
    current_brightness: u8,
}

#[derive(Deserialize)]
struct WmiObject {
    #[serde(rename = "__Path")]
    path: String,
    #[serde(rename = "InstanceName")]
    instance_name: String,
}

#[derive(Serialize)]
#[serde(rename_all = "PascalCase")]
struct SetBrightness {
    timeout: u32,
    brightness: u8,
}

fn wmi_connection() -> Result<WMIConnection> {
    // COM is already initialised by `blocking`.
    let com = unsafe { COMLibrary::assume_initialized() };
    WMIConnection::with_namespace_path("ROOT\\WMI", com).map_err(text("WMI unavailable"))
}

fn wmi_displays() -> Vec<Display> {
    let Ok(con) = wmi_connection() else { return vec![] };
    let rows: Vec<WmiBrightness> = con.query().unwrap_or_default();
    rows.into_iter()
        .map(|r| Display {
            id: format!("wmi:{}", r.instance_name),
            name: "Built-in display".into(),
            level: r.current_brightness.into(),
        })
        .collect()
}

fn wmi_set(instance: &str, level: u8) -> Result<()> {
    let con = wmi_connection()?;
    // Match in Rust so the UI value never becomes part of a query.
    let methods: Vec<WmiObject> = con
        .raw_query("SELECT __Path, InstanceName FROM WmiMonitorBrightnessMethods")
        .map_err(text("Brightness control unavailable"))?;
    let target = methods.iter().find(|m| m.instance_name == instance).ok_or("Display not found.")?;
    con.exec_instance_method::<WmiBrightnessMethods, ()>(&target.path, "WmiSetBrightness", SetBrightness { timeout: 0, brightness: level })
        .map_err(text("Cannot set brightness"))
}

#[derive(Deserialize)]
#[serde(rename = "WmiMonitorBrightnessMethods")]
struct WmiBrightnessMethods {}

// ---- External monitors (DDC/CI) ----

unsafe extern "system" fn collect_monitor(m: HMONITOR, _: HDC, _: *mut RECT, data: LPARAM) -> BOOL {
    (*(data.0 as *mut Vec<HMONITOR>)).push(m);
    true.into()
}

/// Calls `f` for each physical monitor, then releases the handles.
fn each_monitor(mut f: impl FnMut(usize, &PHYSICAL_MONITOR)) {
    let mut handles: Vec<HMONITOR> = Vec::new();
    unsafe {
        let _ = EnumDisplayMonitors(None, None, Some(collect_monitor), LPARAM(&mut handles as *mut _ as isize));
        let mut index = 0;
        for h in handles {
            let mut n = 0;
            if GetNumberOfPhysicalMonitorsFromHMONITOR(h, &mut n).is_err() {
                continue;
            }
            let mut physical = vec![PHYSICAL_MONITOR::default(); n as usize];
            if GetPhysicalMonitorsFromHMONITOR(h, &mut physical).is_err() {
                continue;
            }
            for m in &physical {
                f(index, m);
                index += 1;
            }
            let _ = DestroyPhysicalMonitors(&physical);
        }
    }
}

fn brightness_of(m: &PHYSICAL_MONITOR) -> Option<(u32, u32, u32)> {
    let (mut min, mut cur, mut max) = (0, 0, 0);
    let ok = unsafe { GetMonitorBrightness(m.hPhysicalMonitor, &mut min, &mut cur, &mut max) };
    (ok != 0 && max > min).then_some((min, cur, max))
}

fn ddc_displays() -> Vec<Display> {
    let mut out = Vec::new();
    each_monitor(|i, m| {
        if let Some((min, cur, max)) = brightness_of(m) {
            // PHYSICAL_MONITOR is packed: copy the array before borrowing it.
            let raw = m.szPhysicalMonitorDescription;
            let end = raw.iter().position(|c| *c == 0).unwrap_or(raw.len());
            out.push(Display {
                id: format!("ddc:{i}"),
                name: String::from_utf16_lossy(&raw[..end]),
                level: cur.saturating_sub(min) * 100 / (max - min),
            });
        }
    });
    out
}

pub fn set_brightness(id: &str, level: u32) -> Result<()> {
    if level > 100 {
        return Err("Brightness must be between 0 and 100.".into());
    }
    if let Some(instance) = id.strip_prefix("wmi:") {
        return wmi_set(instance, level as u8);
    }
    let wanted: usize = id.strip_prefix("ddc:").and_then(|n| n.parse().ok()).ok_or("Unknown display.")?;
    let mut result = Err("Display not found.".to_string());
    each_monitor(|i, m| {
        if i != wanted {
            return;
        }
        result = match brightness_of(m) {
            Some((min, _, max)) => {
                let value = min + (max - min) * level / 100;
                if unsafe { SetMonitorBrightness(m.hPhysicalMonitor, value) } != 0 {
                    Ok(())
                } else {
                    Err("The monitor rejected the change.".into())
                }
            }
            None => Err("This monitor does not support brightness control.".into()),
        };
    });
    result
}

// ---- Power plans ----

fn guid_text(g: &GUID) -> String {
    format!("{:032x}", g.to_u128())
}

fn plan_guids() -> Vec<GUID> {
    let mut out = Vec::new();
    for index in 0..64 {
        let mut guid = GUID::zeroed();
        let mut size = std::mem::size_of::<GUID>() as u32;
        let status = unsafe {
            PowerEnumerate(None, None, None, ACCESS_SCHEME, index, Some(&mut guid as *mut _ as *mut u8), &mut size)
        };
        if status.0 != 0 {
            break;
        }
        out.push(guid);
    }
    out
}

fn plan_name(g: &GUID) -> Option<String> {
    let mut size = 0;
    unsafe {
        let _ = PowerReadFriendlyName(None, Some(g), None, None, None, &mut size);
        if size < 2 {
            return None;
        }
        let mut buf = vec![0u16; size as usize / 2];
        let status = PowerReadFriendlyName(None, Some(g), None, None, Some(buf.as_mut_ptr() as *mut u8), &mut size);
        (status.0 == 0).then(|| PWSTR(buf.as_mut_ptr()).to_string().unwrap_or_default())
    }
}

fn active_plan() -> Option<GUID> {
    unsafe {
        let mut p: *mut GUID = std::ptr::null_mut();
        if PowerGetActiveScheme(None, &mut p).0 != 0 || p.is_null() {
            return None;
        }
        let g = *p;
        LocalFree(Some(HLOCAL(p as *mut _)));
        Some(g)
    }
}

fn power_plans() -> Vec<PowerPlan> {
    let active = active_plan();
    plan_guids()
        .into_iter()
        .map(|g| PowerPlan {
            id: guid_text(&g),
            name: plan_name(&g).unwrap_or_else(|| "Unnamed plan".into()),
            active: active == Some(g),
        })
        .collect()
}

pub fn set_power_plan(id: &str) -> Result<()> {
    let guid = plan_guids().into_iter().find(|g| guid_text(g) == id).ok_or("Unknown power plan.")?;
    let status = unsafe { PowerSetActiveScheme(None, Some(&guid)) };
    if status.0 == 0 {
        Ok(())
    } else {
        Err(format!("Windows did not allow the plan change (error {}). It may be managed by policy.", status.0))
    }
}

pub fn active_plan_id() -> Option<String> {
    active_plan().map(|g| guid_text(&g))
}

/// The id of the built-in High performance plan, where this PC has it.
pub fn high_performance_id() -> Option<String> {
    let high = GUID::from_u128(0x8c5e7fda_e8bf_4a96_9a85_a6e23a8c635c);
    plan_guids().contains(&high).then(|| guid_text(&high))
}

// ---- Keep awake ----

/// The execution state belongs to a thread, so one thread holds it until dropped.
#[derive(Default)]
pub struct KeepAwake(Option<mpsc::Sender<()>>);

impl KeepAwake {
    pub fn set(&mut self, on: bool) -> Result<()> {
        if !on {
            self.0 = None; // closing the channel releases the request
            return Ok(());
        }
        if self.0.is_some() {
            return Ok(());
        }
        let (stop, wait) = mpsc::channel::<()>();
        let (ready, started) = mpsc::channel::<bool>();
        std::thread::spawn(move || unsafe {
            let previous = SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED);
            let _ = ready.send(previous.0 != 0);
            let _ = wait.recv();
            SetThreadExecutionState(ES_CONTINUOUS);
        });
        if started.recv() != Ok(true) {
            return Err("Windows refused the keep-awake request.".into());
        }
        self.0 = Some(stop);
        Ok(())
    }

    pub fn active(&self) -> bool {
        self.0.is_some()
    }
}

pub fn read(keep_awake: bool) -> Controls {
    let (volume, volume_error) = match volume() {
        Ok(v) => (Some(v), None),
        Err(e) => (None, Some(e)),
    };
    let mut displays = wmi_displays();
    displays.extend(ddc_displays());
    Controls { volume, volume_error, displays, power_plans: power_plans(), keep_awake }
}

/// What this machine exposes, for the self-check.
pub fn summary() -> String {
    let c = read(false);
    format!(
        "volume {}, {} adjustable displays, {} power plans",
        if c.volume.is_some() { "available" } else { "unavailable" },
        c.displays.len(),
        c.power_plans.len()
    )
}
