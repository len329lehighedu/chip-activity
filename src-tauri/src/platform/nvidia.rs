use super::GpuUse;
use nvml_wrapper::Nvml;
use std::collections::HashMap;

/// NVIDIA's management library, loaded at run time only if the driver is installed.
pub struct Nvidia(Nvml);

impl Nvidia {
    pub fn new() -> Option<Self> {
        Nvml::init().ok().map(Nvidia)
    }

    pub fn read(&self) -> GpuUse {
        let (mut total, mut by_pid) = (None::<f64>, None::<HashMap<u32, f64>>);
        for i in 0..self.0.device_count().unwrap_or(0) {
            let Ok(d) = self.0.device_by_index(i) else { continue };
            if let Ok(u) = d.utilization_rates() {
                total = Some(total.unwrap_or(0.0).max(u.gpu as f64 / 100.0));
            }
            // Samples cover the last few seconds; keep the newest one for each process.
            let since = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|t| (t.as_micros() as u64).saturating_sub(3_000_000))
                .unwrap_or(0);
            match d.process_utilization_stats(since) {
                Ok(samples) => {
                    let mut newest: HashMap<u32, (u64, f64)> = HashMap::new();
                    for s in samples {
                        let e = newest.entry(s.pid).or_default();
                        if s.timestamp >= e.0 {
                            *e = (s.timestamp, s.sm_util as f64 / 100.0);
                        }
                    }
                    let map = by_pid.get_or_insert_with(HashMap::new);
                    for (pid, (_, u)) in newest {
                        *map.entry(pid).or_default() += u;
                    }
                }
                // "Not found" just means no process used this GPU recently.
                Err(nvml_wrapper::error::NvmlError::NotFound) => {
                    by_pid.get_or_insert_with(HashMap::new);
                }
                Err(_) => {}
            }
        }
        GpuUse { total, by_pid }
    }
}
