use super::{Foreign, GpuUse};
use core_foundation::array::{CFArray, CFArrayRef};
use core_foundation::base::{CFType, TCFType};
use core_foundation::data::CFData;
use core_foundation::dictionary::{CFDictionary, CFDictionaryRef};
use core_foundation::number::CFNumber;
use core_foundation::string::CFString;
use io_kit_sys::*;
use std::collections::HashMap;
use std::ffi::c_void;
use std::mem::{size_of, zeroed};
use std::process::Command;
use std::time::Instant;

pub use super::unix::terminate;

/// An IOKit object, released on drop.
struct Io(u32);
impl Drop for Io {
    fn drop(&mut self) {
        unsafe { IOObjectRelease(self.0) };
    }
}
impl Io {
    fn prop(&self, key: &str) -> Option<CFType> {
        let key = CFString::new(key);
        unsafe {
            let v = IORegistryEntryCreateCFProperty(self.0, key.as_concrete_TypeRef(), std::ptr::null(), 0);
            (!v.is_null()).then(|| CFType::wrap_under_create_rule(v))
        }
    }
    fn children(&self, plane: &std::ffi::CStr) -> Vec<Io> {
        let mut it = 0;
        unsafe {
            if IORegistryEntryGetChildIterator(self.0, plane.as_ptr(), &mut it) != 0 {
                return vec![];
            }
        }
        drain(it)
    }
}
fn drain(it: u32) -> Vec<Io> {
    let it = Io(it);
    std::iter::from_fn(|| match unsafe { IOIteratorNext(it.0) } {
        0 => None,
        e => Some(Io(e)),
    })
    .collect()
}
fn number(d: &CFDictionary<CFString, CFType>, key: &str) -> Option<i64> {
    d.find(CFString::new(key))?.downcast::<CFNumber>()?.to_i64()
}

pub fn performance_cores(n: usize) -> Vec<bool> {
    let mut out = vec![true; n];
    let root = unsafe { IORegistryEntryFromPath(0, c"IODeviceTree:/cpus".as_ptr() as *mut _) };
    if root != 0 {
        for c in Io(root).children(c"IODeviceTree") {
            let kind = c.prop("cluster-type").and_then(|v| v.downcast::<CFData>()).and_then(|d| d.bytes().first().copied());
            let id = c.prop("logical-cpu-id").and_then(|v| v.downcast::<CFNumber>()).and_then(|n| n.to_i64());
            if let (Some(kind), Some(id)) = (kind, id) {
                if let Some(slot) = out.get_mut(id as usize) {
                    *slot = kind != b'E';
                }
            }
        }
    }
    out
}

/// Same definition as Activity Monitor: app memory + wired + compressed.
#[allow(deprecated)]
pub fn memory_used() -> Option<u64> {
    unsafe {
        let mut vm: libc::vm_statistics64 = zeroed();
        let mut n = (size_of::<libc::vm_statistics64>() / size_of::<i32>()) as u32;
        if libc::host_statistics64(libc::mach_host_self(), libc::HOST_VM_INFO64, &mut vm as *mut _ as *mut i32, &mut n) != 0 {
            return None;
        }
        let app = (vm.internal_page_count as u64).saturating_sub(vm.purgeable_count as u64);
        let pages = app + vm.wire_count as u64 + vm.compressor_page_count as u64;
        Some(pages * libc::sysconf(libc::_SC_PAGESIZE) as u64)
    }
}

pub fn pressure(_used: f64) -> u8 {
    let (mut level, mut size) = (1i32, size_of::<i32>());
    unsafe {
        libc::sysctlbyname(
            c"kern.memorystatus_vm_pressure_level".as_ptr(),
            &mut level as *mut _ as *mut c_void,
            &mut size,
            std::ptr::null_mut(),
            0,
        );
    }
    level as u8
}

/// Physical footprint, the "Memory" column in Activity Monitor.
pub fn footprint(pid: u32) -> Option<u64> {
    unsafe {
        let mut r: libc::rusage_info_v4 = zeroed();
        (libc::proc_pid_rusage(pid as i32, libc::RUSAGE_INFO_V4, &mut r as *mut _ as *mut _) == 0)
            .then_some(r.ri_phys_footprint)
    }
}

/// WindowServer and the daemons are readable only through `ps`, which is setuid root.
pub fn foreign() -> Foreign {
    let me = unsafe { libc::getuid() };
    let Ok(o) = Command::new("/bin/ps").args(["-Axo", "pid=,uid=,pcpu=,rss="]).env("LC_ALL", "C").output() else {
        return Foreign::new();
    };
    String::from_utf8_lossy(&o.stdout)
        .lines()
        .filter_map(|l| {
            let mut f = l.split_whitespace();
            let pid = f.next()?.parse().ok()?;
            let uid: u32 = f.next()?.parse().ok()?;
            let cpu: f64 = f.next()?.parse().ok()?;
            let rss: u64 = f.next()?.parse().ok()?;
            (uid != me).then_some((pid, (cpu / 100.0, rss * 1024)))
        })
        .collect()
}

/// The app a WebKit helper works for. Private symbol, so looked up at run time.
pub fn owner(pid: u32) -> Option<u32> {
    unsafe {
        let f = libc::dlsym(libc::RTLD_DEFAULT, c"responsibility_get_pid_responsible_for_pid".as_ptr());
        if f.is_null() {
            return None;
        }
        let f: extern "C" fn(i32) -> i32 = std::mem::transmute(f);
        u32::try_from(f(pid as i32)).ok().filter(|p| *p > 0)
    }
}

pub struct Gpu {
    last: HashMap<u32, i64>,
    at: Option<Instant>,
}

impl Gpu {
    pub fn new() -> Self {
        Gpu { last: HashMap::new(), at: None }
    }

    pub fn read(&mut self) -> GpuUse {
        let mut it = 0;
        unsafe {
            if IOServiceGetMatchingServices(0, IOServiceMatching(c"IOAccelerator".as_ptr()) as CFDictionaryRef, &mut it) != 0 {
                return GpuUse::default();
            }
        }
        let (mut total, mut time) = (None::<f64>, HashMap::<u32, i64>::new());
        for gpu in drain(it) {
            if let Some(p) = gpu.prop("PerformanceStatistics") {
                let d: CFDictionary<CFString, CFType> =
                    unsafe { CFDictionary::wrap_under_get_rule(p.as_CFTypeRef() as CFDictionaryRef) };
                // Intel Macs with AMD graphics use the second name.
                if let Some(u) = number(&d, "Device Utilization %").or_else(|| number(&d, "GPU Activity(%)")) {
                    total = Some(total.unwrap_or(0.0).max(u as f64 / 100.0));
                }
            }
            for c in gpu.children(c"IOService") {
                // "pid 410, WindowServer"
                let Some(pid) = c
                    .prop("IOUserClientCreator")
                    .and_then(|v| v.downcast::<CFString>())
                    .and_then(|s| s.to_string().strip_prefix("pid ")?.split(',').next()?.parse::<u32>().ok())
                else {
                    continue;
                };
                let Some(use_) = c.prop("AppUsage") else { continue };
                let list: CFArray<CFType> = unsafe { CFArray::wrap_under_get_rule(use_.as_CFTypeRef() as CFArrayRef) };
                for e in list.iter() {
                    let d: CFDictionary<CFString, CFType> =
                        unsafe { CFDictionary::wrap_under_get_rule(e.as_CFTypeRef() as CFDictionaryRef) };
                    *time.entry(pid).or_default() += number(&d, "accumulatedGPUTime").unwrap_or(0);
                }
            }
        }
        let now = Instant::now();
        let dt = self.at.map(|t| (now - t).as_nanos() as f64).unwrap_or(f64::INFINITY);
        // Intel drivers do not report per-process time at all.
        let by_pid = (!time.is_empty()).then(|| {
            time.iter()
                .filter_map(|(p, t)| {
                    let d = t - self.last.get(p)?;
                    (d > 0).then(|| (*p, (d as f64 / dt).min(1.0)))
                })
                .collect()
        });
        self.last = time;
        self.at = Some(now);
        GpuUse { total, by_pid }
    }
}

/// Background policy keeps a process on efficiency cores at low priority. Reversible.
pub fn set_yielding(pid: u32, on: bool) -> bool {
    let v = if on { libc::PRIO_DARWIN_BG } else { 0 };
    pid > 1 && unsafe { libc::setpriority(libc::PRIO_DARWIN_PROCESS, pid, v) == 0 }
}

fn bsd_info(pid: u32) -> Option<libc::proc_bsdinfo> {
    unsafe {
        let mut i: libc::proc_bsdinfo = zeroed();
        let n = size_of::<libc::proc_bsdinfo>() as i32;
        (libc::proc_pidinfo(pid as i32, libc::PROC_PIDTBSDINFO, 0, &mut i as *mut _ as *mut c_void, n) == n).then_some(i)
    }
}

pub fn is_yielding(pid: u32) -> bool {
    const DARWINBG: u32 = 0x8000;
    const EXT_DARWINBG: u32 = 0x10000;
    bsd_info(pid).is_some_and(|i| i.pbi_flags & (DARWINBG | EXT_DARWINBG) != 0)
}

pub fn is_paused(pid: u32) -> bool {
    const SSTOP: u32 = 4;
    bsd_info(pid).is_some_and(|i| i.pbi_status == SSTOP)
}

/// The normal Quit command, so apps can still offer to save.
pub fn quit_app(pid: u32) -> bool {
    objc2_app_kit::NSRunningApplication::runningApplicationWithProcessIdentifier(pid as i32).is_some_and(|a| a.terminate())
}
