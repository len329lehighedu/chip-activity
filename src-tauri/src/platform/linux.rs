use super::{nvidia::Nvidia, Foreign, GpuUse};
use std::fs;
use std::path::PathBuf;

pub use super::unix::terminate;

pub fn performance_cores(n: usize) -> Vec<bool> {
    // Present only on Intel hybrid CPUs, for example "8-15".
    let mut out = vec![true; n];
    if let Ok(list) = fs::read_to_string("/sys/devices/cpu_atom/cpus") {
        for part in list.trim().split(',') {
            let mut ends = part.split('-').filter_map(|x| x.parse::<usize>().ok());
            if let Some(a) = ends.next() {
                for i in a..=ends.next().unwrap_or(a) {
                    if let Some(c) = out.get_mut(i) {
                        *c = false;
                    }
                }
            }
        }
    }
    out
}

pub fn memory_used() -> Option<u64> {
    None
}

/// Kernel pressure-stall information: share of time tasks waited for memory.
pub fn pressure(_used: f64) -> u8 {
    let stalled = fs::read_to_string("/proc/pressure/memory")
        .ok()
        .and_then(|t| t.split("avg10=").nth(1)?.split(' ').next()?.parse::<f64>().ok())
        .unwrap_or(0.0);
    if stalled > 40.0 { 4 } else if stalled > 10.0 { 2 } else { 1 }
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

pub struct Gpu {
    nvidia: Option<Nvidia>,
    busy_files: Vec<PathBuf>,
}

impl Gpu {
    pub fn new() -> Self {
        // amdgpu publishes a ready-made percentage.
        let busy_files = fs::read_dir("/sys/class/drm")
            .map(|d| d.flatten().map(|e| e.path().join("device/gpu_busy_percent")).filter(|p| p.exists()).collect())
            .unwrap_or_default();
        Gpu { nvidia: Nvidia::new(), busy_files }
    }
    pub fn read(&mut self) -> GpuUse {
        let mut g = self.nvidia.as_ref().map(Nvidia::read).unwrap_or_default();
        for f in &self.busy_files {
            if let Some(v) = fs::read_to_string(f).ok().and_then(|t| t.trim().parse::<f64>().ok()) {
                g.total = Some(g.total.unwrap_or(0.0).max(v / 100.0));
            }
        }
        g
    }
}

/// Raises niceness. Linux does not let a normal user lower it again.
pub fn set_yielding(pid: u32, on: bool) -> bool {
    if !on || pid <= 1 {
        return false;
    }
    // Niceness is per thread on Linux.
    let Ok(tasks) = fs::read_dir(format!("/proc/{pid}/task")) else { return false };
    tasks
        .flatten()
        .filter_map(|t| t.file_name().to_str()?.parse::<libc::id_t>().ok())
        .fold(true, |ok, tid| unsafe { libc::setpriority(libc::PRIO_PROCESS, tid, 15) == 0 } && ok)
}
pub fn is_yielding(pid: u32) -> bool {
    unsafe { libc::getpriority(libc::PRIO_PROCESS, pid as libc::id_t) >= 15 }
}
pub fn quit_app(pid: u32) -> bool {
    terminate(pid)
}

pub fn is_paused(pid: u32) -> bool {
    // The state letter follows the command name, which may itself contain parentheses.
    fs::read_to_string(format!("/proc/{pid}/stat"))
        .is_ok_and(|s| s.rsplit(") ").next().is_some_and(|r| r.starts_with('T')))
}
