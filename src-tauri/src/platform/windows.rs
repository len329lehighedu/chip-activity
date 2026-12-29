use super::{nvidia::Nvidia, Foreign, GpuUse};
use std::collections::HashMap;
use std::os::windows::process::CommandExt;
use windows_sys::Win32::Foundation::CloseHandle;
use windows_sys::Win32::System::Performance::*;
use windows_sys::Win32::System::Threading::*;

pub fn performance_cores(n: usize) -> Vec<bool> {
    vec![true; n]
}
pub fn memory_used() -> Option<u64> {
    None
}
pub fn pressure(used: f64) -> u8 {
    if used > 0.95 { 4 } else if used > 0.88 { 2 } else { 1 }
}
pub fn footprint(_pid: u32) -> Option<u64> {
    None
}
pub fn foreign() -> Foreign {
    Foreign::new()
}
pub fn owner(_pid: u32) -> Option<u32> {
    None
}

/// The "GPU Engine" performance counters, the same source Task Manager uses.
pub struct Gpu {
    query: PDH_HQUERY,
    counter: PDH_HCOUNTER,
    ok: bool,
    nvidia: Option<Nvidia>,
}
// The handles are only touched while the sampler's mutex is held.
unsafe impl Send for Gpu {}

impl Gpu {
    pub fn new() -> Self {
        unsafe {
            let mut query: PDH_HQUERY = std::mem::zeroed();
            let mut counter: PDH_HCOUNTER = std::mem::zeroed();
            let path: Vec<u16> = "\\GPU Engine(*)\\Utilization Percentage\0".encode_utf16().collect();
            let ok = PdhOpenQueryW(std::ptr::null(), 0, &mut query) == 0
                && PdhAddEnglishCounterW(query, path.as_ptr(), 0, &mut counter) == 0;
            if ok {
                PdhCollectQueryData(query);
            }
            Gpu { query, counter, ok, nvidia: if ok { None } else { Nvidia::new() } }
        }
    }

    pub fn read(&mut self) -> GpuUse {
        if !self.ok {
            return self.nvidia.as_ref().map(Nvidia::read).unwrap_or_default();
        }
        self.counters().unwrap_or_default()
    }

    fn counters(&self) -> Option<GpuUse> {
        // Instance names look like pid_1234_luid_0x0_0xD1_phys_0_eng_0_engtype_3D.
        let mut engines: HashMap<String, f64> = HashMap::new();
        let mut per: HashMap<u32, HashMap<String, f64>> = HashMap::new();
        unsafe {
            if PdhCollectQueryData(self.query) != 0 {
                return None;
            }
            let (mut size, mut count) = (0u32, 0u32);
            if PdhGetFormattedCounterArrayW(self.counter, PDH_FMT_DOUBLE, &mut size, &mut count, std::ptr::null_mut())
                != PDH_MORE_DATA
            {
                return None;
            }
            // u64 storage keeps the item array aligned.
            let mut buf = vec![0u64; size as usize / 8 + 1];
            let items = buf.as_mut_ptr() as *mut PDH_FMT_COUNTERVALUE_ITEM_W;
            if PdhGetFormattedCounterArrayW(self.counter, PDH_FMT_DOUBLE, &mut size, &mut count, items) != 0 {
                return None;
            }
            for it in std::slice::from_raw_parts(items, count as usize) {
                if it.FmtValue.CStatus > 1 {
                    continue;
                }
                let mut len = 0;
                while *it.szName.add(len) != 0 {
                    len += 1;
                }
                let name = String::from_utf16_lossy(std::slice::from_raw_parts(it.szName, len));
                let v = it.FmtValue.Anonymous.doubleValue / 100.0;
                let Some((pid, engine)) = name.strip_prefix("pid_").and_then(|r| r.split_once('_')) else { continue };
                let Ok(pid) = pid.parse::<u32>() else { continue };
                *engines.entry(engine.into()).or_default() += v;
                *per.entry(pid).or_default().entry(engine.into()).or_default() += v;
            }
        }
        // Engines run in parallel, so the busiest one is the figure that matters.
        let busiest = |m: &HashMap<String, f64>| m.values().fold(0.0, |a: f64, b| a.max(*b)).min(1.0);
        Some(GpuUse { total: Some(busiest(&engines)), by_pid: Some(per.iter().map(|(p, m)| (*p, busiest(m))).collect()) })
    }
}

pub fn set_yielding(pid: u32, on: bool) -> bool {
    unsafe {
        let h = OpenProcess(PROCESS_SET_INFORMATION, 0, pid);
        if h.is_null() {
            return false;
        }
        let ok = SetPriorityClass(h, if on { IDLE_PRIORITY_CLASS } else { NORMAL_PRIORITY_CLASS }) != 0;
        CloseHandle(h);
        ok
    }
}
pub fn is_yielding(pid: u32) -> bool {
    unsafe {
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if h.is_null() {
            return false;
        }
        let c = GetPriorityClass(h);
        CloseHandle(h);
        c == IDLE_PRIORITY_CLASS
    }
}
pub fn pause(_pid: u32) -> bool {
    false
}
pub fn resume(_pid: u32) -> bool {
    false
}
/// Asks windows to close, so apps can still offer to save.
pub fn quit_app(pid: u32) -> bool {
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    std::process::Command::new("taskkill")
        .args(["/PID", &pid.to_string()])
        .creation_flags(CREATE_NO_WINDOW)
        .status()
        .is_ok_and(|s| s.success())
}
/// Console programs have no window to close, so this ends them directly.
pub fn terminate(pid: u32) -> bool {
    unsafe {
        let h = OpenProcess(PROCESS_TERMINATE, 0, pid);
        if h.is_null() {
            return false;
        }
        let ok = TerminateProcess(h, 1) != 0;
        CloseHandle(h);
        ok
    }
}

pub fn is_paused(_pid: u32) -> bool {
    false
}
