//! What the operating systems do not agree on. Each backend exposes the same functions.

use std::collections::HashMap;

#[derive(Default)]
pub struct GpuUse {
    /// Whole-GPU utilization 0..1, or None when this machine does not expose it.
    pub total: Option<f64>,
    /// Share of GPU time by pid, or None when only the total is known.
    pub by_pid: Option<HashMap<u32, f64>>,
}

/// CPU (in cores) and memory of processes that need elevated rights to read directly.
pub type Foreign = HashMap<u32, (f64, u64)>;

#[cfg(target_os = "macos")]
#[path = "macos.rs"]
mod imp;
#[cfg(target_os = "linux")]
#[path = "linux.rs"]
mod imp;
#[cfg(windows)]
#[path = "windows.rs"]
mod imp;
#[cfg(any(windows, target_os = "linux"))]
mod nvidia;
#[cfg(unix)]
mod unix;

pub use imp::*;
#[cfg(unix)]
pub use unix::{pause, resume};
