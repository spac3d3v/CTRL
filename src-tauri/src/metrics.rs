use crate::util::Result;
use serde::Serialize;
use std::time::Instant;
use sysinfo::{Disks, Networks, System};
use windows::core::w;
use windows::Win32::System::Performance::*;
use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Disk {
    pub mount: String,
    pub label: String,
    pub file_system: String,
    pub total: u64,
    pub free: u64,
    pub removable: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Battery {
    pub percent: Option<u8>,
    pub on_ac: Option<bool>,
    pub charging: bool,
    pub seconds_left: Option<u32>,
    pub saver: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Metrics {
    cpu: f32,
    cpu_name: String,
    memory_used: u64,
    memory_total: u64,
    gpu: Option<f64>,
    disks: Vec<Disk>,
    battery: Option<Battery>,
    uptime: u64,
    /// Bytes per second across all network adapters since the previous reading.
    download: u64,
    upload: u64,
}

pub fn disks() -> Vec<Disk> {
    Disks::new_with_refreshed_list()
        .iter()
        .map(|d| Disk {
            mount: d.mount_point().to_string_lossy().into_owned(),
            label: d.name().to_string_lossy().into_owned(),
            file_system: d.file_system().to_string_lossy().into_owned(),
            total: d.total_space(),
            free: d.available_space(),
            removable: d.is_removable(),
        })
        .collect()
}

fn battery() -> Option<Battery> {
    let mut s = SYSTEM_POWER_STATUS::default();
    unsafe { GetSystemPowerStatus(&mut s) }.ok()?;
    // Flag 128 means no system battery; 255 means unknown.
    if s.BatteryFlag == 255 || s.BatteryFlag & 128 != 0 {
        return None;
    }
    Some(Battery {
        percent: (s.BatteryLifePercent <= 100).then_some(s.BatteryLifePercent),
        on_ac: match s.ACLineStatus { 0 => Some(false), 1 => Some(true), _ => None },
        charging: s.BatteryFlag & 8 != 0,
        seconds_left: (s.BatteryLifeTime != u32::MAX).then_some(s.BatteryLifeTime),
        saver: s.SystemStatusFlag == 1,
    })
}

struct Gpu {
    query: PDH_HQUERY,
    counter: PDH_HCOUNTER,
}

// SAFETY: PDH handles may be used from any thread; access is serialised by the state mutex.
unsafe impl Send for Gpu {}

impl Gpu {
    fn open() -> Option<Gpu> {
        unsafe {
            let mut query = PDH_HQUERY::default();
            if PdhOpenQueryW(None, 0, &mut query) != 0 {
                return None;
            }
            let mut counter = PDH_HCOUNTER::default();
            if PdhAddEnglishCounterW(query, w!("\\GPU Engine(*)\\Utilization Percentage"), 0, &mut counter) != 0 {
                PdhCloseQuery(query);
                return None;
            }
            PdhCollectQueryData(query);
            Some(Gpu { query, counter })
        }
    }

    fn read(&self) -> Option<f64> {
        unsafe {
            if PdhCollectQueryData(self.query) != 0 {
                return None;
            }
            let (mut size, mut count) = (0u32, 0u32);
            PdhGetFormattedCounterArrayW(self.counter, PDH_FMT_DOUBLE, &mut size, &mut count, None);
            if size == 0 {
                return None;
            }
            // u64 backing keeps the item array correctly aligned.
            let mut buf = vec![0u64; (size as usize).div_ceil(8)];
            let items = buf.as_mut_ptr() as *mut PDH_FMT_COUNTERVALUE_ITEM_W;
            if PdhGetFormattedCounterArrayW(self.counter, PDH_FMT_DOUBLE, &mut size, &mut count, Some(items)) != 0 {
                return None;
            }
            let samples: Vec<(String, f64)> = std::slice::from_raw_parts(items, count as usize)
                .iter()
                .filter(|i| i.FmtValue.CStatus <= 1)
                .map(|i| (i.szName.to_string().unwrap_or_default(), i.FmtValue.Anonymous.doubleValue))
                .collect();
            ctrl_core::gpu::busiest_engine(&samples)
        }
    }
}

impl Drop for Gpu {
    fn drop(&mut self) {
        unsafe { PdhCloseQuery(self.query) };
    }
}

pub struct Sampler {
    system: System,
    gpu: Option<Gpu>,
    networks: Networks,
    last: Instant,
}

impl Sampler {
    pub fn new() -> Self {
        let mut system = System::new();
        system.refresh_cpu_all();
        Sampler { system, gpu: Gpu::open(), networks: Networks::new_with_refreshed_list(), last: Instant::now() }
    }

    pub fn sample(&mut self) -> Result<Metrics> {
        self.system.refresh_cpu_usage();
        self.system.refresh_memory();
        self.networks.refresh(true);
        let seconds = self.last.elapsed().as_secs_f64().max(0.001);
        self.last = Instant::now();
        let (down, up) = self.networks.iter().fold((0u64, 0u64), |(d, u), (_, n)| (d + n.received(), u + n.transmitted()));
        Ok(Metrics {
            cpu: self.system.global_cpu_usage(),
            cpu_name: self.system.cpus().first().map(|c| c.brand().trim().to_string()).unwrap_or_default(),
            memory_used: self.system.used_memory(),
            memory_total: self.system.total_memory(),
            gpu: self.gpu.as_ref().and_then(Gpu::read),
            disks: disks(),
            battery: battery(),
            uptime: System::uptime(),
            download: (down as f64 / seconds) as u64,
            upload: (up as f64 / seconds) as u64,
        })
    }
}
