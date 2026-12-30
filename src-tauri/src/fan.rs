//! Fan speed and temperature on Macs, through the System Management Controller (SMC).
//!
//! Reading needs no rights. Writing needs root, so only the service in `fan_service.rs` does that.

use io_kit_sys::*;
use serde::{Deserialize, Serialize};
use std::ffi::c_void;
use std::mem::{size_of, zeroed};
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

pub struct Smc(u32);

impl Smc {
    #[allow(deprecated)]
    pub fn open() -> Option<Self> {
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
    pub fn cpu_sensors(&self) -> Vec<u32> {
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

    pub fn temperatures(&self, sensors: &[u32]) -> Vec<f64> {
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
    /// Lowest speed the hardware allows, as a share of the top speed.
    least: f64,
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
            least: (0..n).filter_map(|i| limits(&self.smc, i)).map(|(min, max)| min / max).fold(LEAST as f64 / 100.0, f64::max),
            rpm_max: all("Mx").into_iter().fold(0.0, f64::max),
            hot: self.smc.temperatures(&self.sensors).into_iter().reduce(f64::max),
            manual: (0..n).any(|i| self.smc.mode_key(i).and_then(|k| self.smc.read(k)) == Some(1.0)),
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Debug)]
#[serde(try_from = "String", into = "String")]
pub enum Mode {
    Auto,
    Cool,
    Max,
    /// A speed picked by hand, in percent of the top speed. Written as "60%".
    Speed(u8),
}

/// The lowest percentage that is accepted. Most fans have a higher limit of their own, which also applies.
const LEAST: u8 = 20;

impl TryFrom<String> for Mode {
    type Error = String;
    fn try_from(s: String) -> Result<Self, String> {
        Ok(match s.as_str() {
            "auto" => Mode::Auto,
            "cool" => Mode::Cool,
            "max" => Mode::Max,
            _ => match s.strip_suffix('%').and_then(|n| n.parse().ok()) {
                Some(n @ LEAST..=100) => Mode::Speed(n),
                _ => return Err(format!("unknown fan mode {s}")),
            },
        })
    }
}
impl From<Mode> for String {
    fn from(m: Mode) -> String {
        match m {
            Mode::Auto => "auto".into(),
            Mode::Cool => "cool".into(),
            Mode::Max => "max".into(),
            Mode::Speed(n) => format!("{n}%"),
        }
    }
}
impl Mode {
    /// Share of the top speed, before any protection against heat.
    pub fn share(self) -> f64 {
        match self {
            Mode::Auto => 0.0,
            Mode::Cool => 0.75,
            Mode::Max => 1.0,
            Mode::Speed(n) => n as f64 / 100.0,
        }
    }
}

/// The lowest and highest speed the hardware reports for a fan.
fn limits(smc: &Smc, fan: u32) -> Option<(f64, f64)> {
    let max = smc.read(key(&format!("F{fan}Mx"))).filter(|m| *m > 0.0)?;
    Some((smc.read(key(&format!("F{fan}Mn"))).unwrap_or(0.0).clamp(0.0, max), max))
}

/// True for processes of other users too, which answer "not permitted" instead of "no such process".
pub fn alive(pid: i32) -> bool {
    pid > 1 && unsafe { libc::kill(pid, 0) == 0 || *libc::__error() == libc::EPERM }
}

/// Sets every fan to a share of its top speed, kept within the limits of the hardware. Repeated each second, since waking from sleep resets it.
pub fn hold(smc: &Smc, share: f64) -> bool {
    (0..smc.fans()).all(|i| {
        let Some(mode) = smc.mode_key(i) else { return false };
        if smc.read(mode) != Some(1.0) && !take(smc, mode) {
            return false;
        }
        let Some((min, max)) = limits(smc, i) else { return false };
        smc.write(key(&format!("F{i}Tg")), (max * share).clamp(min, max))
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

pub fn release(smc: &Smc) {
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
    fn modes_are_read_and_written() {
        for s in ["auto", "cool", "max", "20%", "60%", "100%"] {
            assert_eq!(String::from(Mode::try_from(s.to_string()).unwrap()), s);
        }
        for s in ["", "off", "60", "19%", "101%", "300%", "-5%", "%"] {
            assert!(Mode::try_from(s.to_string()).is_err(), "{s}");
        }
    }

    #[test]
    fn numbers_survive_both_formats() {
        for (kind, size) in [(code(b"flt "), 4), (code(b"fpe2"), 2)] {
            let b = encode(kind, size, 5869.5).unwrap();
            assert_eq!(decode(kind, size, &b), Some(5869.5));
        }
        assert_eq!(decode(code(b"sp78"), 2, &encode(code(b"fpe2"), 2, 64.0 * 72.5).unwrap()), Some(72.5));
        assert_eq!(encode(code(b"abcd"), 6, 1.0), None);
    }
}
