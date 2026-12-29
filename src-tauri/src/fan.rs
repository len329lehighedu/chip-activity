//! Fan speed and temperature on Macs, through the System Management Controller (SMC).
//!
//! Reading needs no rights. Writing needs root, so a mode change starts this same program again as a small
//! helper through the macOS password prompt. The helper accepts three words (auto, cool, max), and hands the
//! fans back to macOS as soon as Coropolis quits or crashes. Nothing is installed.
//!
//! Every mode Coropolis offers cools at least as hard as it safely can; there is deliberately no way to slow fans down.

use io_kit_sys::*;
use serde::Serialize;
use std::ffi::c_void;
use std::mem::{size_of, zeroed};
use std::path::PathBuf;
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

#[repr(C)]
#[derive(Clone, Copy)]
struct KeyInfo {
    size: u32,
    kind: u32,
    attributes: u8,
}
#[repr(C)]
#[derive(Clone, Copy)]
struct Param {
    key: u32,
    version: [u8; 8],
    limits: [u8; 16],
    info: KeyInfo,
    result: u8,
    status: u8,
    command: u8,
    index: u32,
    bytes: [u8; 32],
}
const _: () = assert!(size_of::<Param>() == 80);

const READ: u8 = 5;
const WRITE: u8 = 6;
const KEY_AT: u8 = 8;
const INFO: u8 = 9;

const fn code(s: &[u8; 4]) -> u32 {
    u32::from_be_bytes(*s)
}
fn key(s: &str) -> u32 {
    let mut b = [b' '; 4];
    b.iter_mut().zip(s.bytes()).for_each(|(d, c)| *d = c);
    u32::from_be_bytes(b)
}

/// Apple silicon stores little-endian floats, Intel Macs fixed-point numbers.
fn decode(kind: u32, size: u32, b: &[u8; 32]) -> Option<f64> {
    let be = i16::from_be_bytes([b[0], b[1]]);
    Some(match kind {
        k if k == code(b"flt ") => f32::from_le_bytes([b[0], b[1], b[2], b[3]]) as f64,
        k if k == code(b"fpe2") => be as u16 as f64 / 4.0,
        k if k == code(b"sp78") => be as f64 / 256.0,
        k if k == code(b"ui32") => u32::from_be_bytes([b[0], b[1], b[2], b[3]]) as f64,
        _ if size == 1 => b[0] as f64,
        _ => return None,
    })
}
fn encode(kind: u32, size: u32, v: f64) -> Option<[u8; 32]> {
    let mut b = [0; 32];
    match kind {
        k if k == code(b"flt ") => b[..4].copy_from_slice(&(v as f32).to_le_bytes()),
        k if k == code(b"fpe2") => b[..2].copy_from_slice(&((v * 4.0) as u16).to_be_bytes()),
        _ if size == 1 => b[0] = v as u8,
        _ => return None,
    }
    Some(b)
}

struct Smc(u32);

impl Smc {
    #[allow(deprecated)]
    fn open() -> Option<Self> {
        unsafe {
            let service = IOServiceGetMatchingService(0, IOServiceMatching(c"AppleSMC".as_ptr()));
            if service == 0 {
                return None;
            }
            let mut c = 0;
            let ok = IOServiceOpen(service, libc::mach_task_self(), 0, &mut c) == 0;
            IOObjectRelease(service);
            ok.then_some(Smc(c))
        }
    }

    fn call(&self, p: &Param) -> Option<Param> {
        unsafe {
            let mut out: Param = zeroed();
            let mut n = size_of::<Param>();
            let rc = IOConnectCallStructMethod(
                self.0,
                2,
                p as *const _ as *const c_void,
                size_of::<Param>(),
                &mut out as *mut _ as *mut c_void,
                &mut n,
            );
            (rc == 0 && out.result == 0).then_some(out)
        }
    }

    fn info(&self, key: u32) -> Option<KeyInfo> {
        let p = Param { key, command: INFO, ..unsafe { zeroed() } };
        Some(self.call(&p)?.info)
    }

    fn read(&self, k: u32) -> Option<f64> {
        let info = self.info(k)?;
        let p = Param { key: k, info, command: READ, ..unsafe { zeroed() } };
        decode(info.kind, info.size, &self.call(&p)?.bytes)
    }

    fn write(&self, k: u32, v: f64) -> bool {
        let Some(info) = self.info(k) else { return false };
        let Some(bytes) = encode(info.kind, info.size, v) else { return false };
        self.call(&Param { key: k, info, command: WRITE, bytes, ..unsafe { zeroed() } }).is_some()
    }

    /// CPU temperature sensors. Their names differ between chips, so they are found by prefix.
    fn cpu_sensors(&self) -> Vec<u32> {
        let n = self.read(key("#KEY")).unwrap_or(0.0) as u32;
        (0..n)
            .filter_map(|index| self.call(&Param { index, command: KEY_AT, ..unsafe { zeroed() } }).map(|p| p.key))
            .filter(|k| {
                let b = k.to_be_bytes();
                b[0] == b'T' && matches!(b[1], b'p' | b'e' | b'C')
            })
            .filter(|k| self.read(*k).is_some_and(|t| (10.0..130.0).contains(&t)))
            .collect()
    }

    fn temperatures(&self, sensors: &[u32]) -> Vec<f64> {
        sensors.iter().filter_map(|k| self.read(*k)).filter(|t| (10.0..130.0).contains(t)).collect()
    }

    fn fans(&self) -> u32 {
        self.read(key("FNum")).unwrap_or(0.0) as u32
    }

    /// The key that switches a fan to manual. It is lower case on the newest chips.
    fn mode_key(&self, fan: u32) -> Option<u32> {
        [format!("F{fan}Md"), format!("F{fan}md")].iter().map(|k| key(k)).find(|k| self.info(*k).is_some())
    }
}
impl Drop for Smc {
    fn drop(&mut self) {
        unsafe { IOServiceClose(self.0) };
    }
}

#[derive(Serialize, Clone)]
pub struct Reading {
    rpm: Vec<f64>,
    rpm_max: f64,
    /// Hottest CPU sensor, in Celsius.
    hot: Option<f64>,
    /// True while something other than macOS sets the speed.
    manual: bool,
}

pub struct Monitor {
    smc: Smc,
    sensors: Vec<u32>,
}

impl Monitor {
    /// None on Macs without fans.
    pub fn new() -> Option<Self> {
        let smc = Smc::open()?;
        (smc.fans() > 0 && smc.mode_key(0).is_some()).then(|| Monitor { sensors: smc.cpu_sensors(), smc })
    }

    pub fn read(&self) -> Reading {
        let n = self.smc.fans();
        let all = |suffix: &str| (0..n).filter_map(|i| self.smc.read(key(&format!("F{i}{suffix}")))).collect::<Vec<_>>();
        Reading {
            rpm: all("Ac"),
            rpm_max: all("Mx").into_iter().fold(0.0, f64::max),
            hot: self.smc.temperatures(&self.sensors).into_iter().reduce(f64::max),
            manual: (0..n).any(|i| self.smc.mode_key(i).and_then(|k| self.smc.read(k)) == Some(1.0)),
        }
    }
}

// MARK: asking for a mode, from the app

#[derive(Clone, Copy, PartialEq, Debug)]
enum Mode {
    Auto,
    Cool,
    Max,
}
impl Mode {
    fn parse(s: &str) -> Option<Self> {
        match s.trim() {
            "auto" => Some(Mode::Auto),
            "cool" => Some(Mode::Cool),
            "max" => Some(Mode::Max),
            _ => None,
        }
    }
}

pub struct Control {
    helper: Option<i32>,
}

fn request_file(app: u32) -> PathBuf {
    // On macOS this directory belongs to the user alone.
    std::env::temp_dir().join(format!("coropolis-fan-{app}"))
}

impl Control {
    pub const fn new() -> Self {
        Control { helper: None }
    }

    pub fn set(&mut self, mode: &str) -> Result<(), String> {
        let wanted = Mode::parse(mode).ok_or("unknown mode")?;
        let file = request_file(std::process::id());
        if self.running() {
            return std::fs::write(&file, mode).map_err(|e| e.to_string());
        }
        if wanted == Mode::Auto {
            return Ok(());
        }
        std::fs::write(&file, mode).map_err(|e| e.to_string())?;
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        // Values go in as arguments and are quoted by AppleScript, never pasted into the script.
        let script = "on run a\n\
            set c to quoted form of (item 1 of a) & \" --fan-helper \" & quoted form of (item 2 of a) & \" \" & quoted form of (item 3 of a)\n\
            do shell script c & \" >/dev/null 2>&1 & echo $!\" with prompt (item 4 of a) with administrator privileges\n\
            end run";
        let prompt = if sys_locale::get_locale().unwrap_or_default().starts_with("vi") {
            "Coropolis cần quyền quản trị để chỉnh quạt. Quạt trở về tự động khi thoát Coropolis."
        } else {
            "Coropolis needs administrator rights to control the fans. They return to automatic when Coropolis quits."
        };
        let out = Command::new("/usr/bin/osascript")
            .args(["-e", script])
            .arg(exe)
            .arg(std::process::id().to_string())
            .arg(&file)
            .arg(prompt)
            .output()
            .map_err(|e| e.to_string())?;
        if !out.status.success() {
            let _ = std::fs::remove_file(&file);
            let err = String::from_utf8_lossy(&out.stderr);
            return Err(if err.contains("-128") { "cancelled".into() } else { err.trim().to_string() });
        }
        self.helper = String::from_utf8_lossy(&out.stdout).trim().parse().ok();
        Ok(())
    }

    fn running(&self) -> bool {
        self.helper.is_some_and(alive)
    }
}

/// True for processes of other users too, which answer "not permitted" instead of "no such process".
fn alive(pid: i32) -> bool {
    pid > 1 && unsafe { libc::kill(pid, 0) == 0 || *libc::__error() == libc::EPERM }
}

// MARK: the helper, running as root

static STOP: AtomicBool = AtomicBool::new(false);
extern "C" fn stop(_: i32) {
    STOP.store(true, Ordering::Relaxed);
}

/// Entry point for `coropolis --fan-helper <app pid> <request file>`.
pub fn helper(args: &[String]) -> i32 {
    let (Some(app), Some(file)) = (args.first().and_then(|a| a.parse::<i32>().ok()), args.get(1)) else { return 2 };
    if unsafe { libc::geteuid() } != 0 {
        return 1;
    }
    let Some(smc) = Smc::open() else { return 3 };
    for s in [libc::SIGTERM, libc::SIGINT, libc::SIGHUP] {
        unsafe { libc::signal(s, stop as extern "C" fn(i32) as libc::sighandler_t) };
    }
    let sensors = smc.cpu_sensors();
    let (mut held, mut full) = (false, false);
    while alive(app) && !STOP.load(Ordering::Relaxed) {
        // A missing or odd file means automatic, the safe answer.
        let mode = std::fs::read_to_string(file).ok().and_then(|s| Mode::parse(&s)).unwrap_or(Mode::Auto);
        if mode == Mode::Auto {
            if held {
                release(&smc);
                held = false;
            }
        } else {
            let t = smc.temperatures(&sensors);
            let mean = if t.is_empty() { 200.0 } else { t.iter().sum::<f64>() / t.len() as f64 };
            full = mode == Mode::Max || needs_full(mean, full);
            held = true;
            if !hold(&smc, if full { 1.0 } else { 0.75 }) {
                release(&smc);
                return 4;
            }
        }
        std::thread::sleep(Duration::from_secs(1));
    }
    if held {
        release(&smc);
    }
    0
}

/// "Cool" runs the fans at 75%, and goes to full speed when that is not enough.
fn needs_full(mean: f64, already: bool) -> bool {
    mean >= if already { 92.0 } else { 98.0 }
}

/// Sets every fan to a share of its top speed. Repeated each second, since waking from sleep resets it.
fn hold(smc: &Smc, share: f64) -> bool {
    (0..smc.fans()).all(|i| {
        let Some(mode) = smc.mode_key(i) else { return false };
        if smc.read(mode) != Some(1.0) && !take(smc, mode) {
            return false;
        }
        let Some(max) = smc.read(key(&format!("F{i}Mx"))).filter(|m| *m > 0.0) else { return false };
        smc.write(key(&format!("F{i}Tg")), max * share)
    })
}

/// M3 and later refuse manual mode until the Ftst key is set, and then take a few seconds to let go.
fn take(smc: &Smc, mode: u32) -> bool {
    if smc.write(mode, 1.0) {
        return true;
    }
    smc.write(key("Ftst"), 1.0);
    (0..20).any(|_| {
        std::thread::sleep(Duration::from_millis(500));
        smc.write(mode, 1.0)
    })
}

fn release(smc: &Smc) {
    for i in 0..smc.fans() {
        if let Some(k) = smc.mode_key(i) {
            // Tried more than once: leaving a fan in manual mode is the one thing that must not happen.
            for _ in 0..5 {
                if smc.write(k, 0.0) {
                    break;
                }
                std::thread::sleep(Duration::from_millis(200));
            }
        }
    }
    if smc.info(key("Ftst")).is_some() {
        smc.write(key("Ftst"), 0.0);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_survive_both_formats() {
        for (kind, size) in [(code(b"flt "), 4), (code(b"fpe2"), 2)] {
            let b = encode(kind, size, 5869.5).unwrap();
            assert_eq!(decode(kind, size, &b), Some(5869.5));
        }
        assert_eq!(decode(code(b"sp78"), 2, &encode(code(b"fpe2"), 2, 64.0 * 72.5).unwrap()), Some(72.5));
        assert_eq!(encode(code(b"abcd"), 6, 1.0), None);
    }

    #[test]
    fn only_known_modes() {
        assert_eq!(Mode::parse("max\n"), Some(Mode::Max));
        for s in ["", "off", "0", "max; rm"] {
            assert_eq!(Mode::parse(s), None);
        }
    }

    #[test]
    fn cool_does_not_flap() {
        assert!(!needs_full(95.0, false));
        assert!(needs_full(98.0, false) && needs_full(95.0, true));
        assert!(!needs_full(91.0, true));
    }

    #[test]
    fn helper_refuses_without_root() {
        if unsafe { libc::geteuid() } != 0 {
            assert_eq!(helper(&["1".into(), "/dev/null".into()]), 1);
        }
    }
}
