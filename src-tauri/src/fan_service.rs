//! Fan control that asks for a password once.
//!
//! The first time a mode is chosen, macOS asks for an administrator password and a copy of this program is
//! installed as a system service, owned by root. From then on the app talks to it over a local socket.
//! The service only answers the user who installed it, and understands nothing but fan modes and times.
//! A speed picked by hand can be slower than what macOS would choose, so the service watches the temperature
//! and goes to full speed when the chip gets too hot. It gives the fans back whenever nothing asks for them.

use crate::fan::{alive, Mode, Smc};
use serde::{Deserialize, Serialize};
use std::io::{BufRead, BufReader, Read, Write};
use std::os::fd::AsRawFd;
use std::os::unix::fs::{chown, PermissionsExt};
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

// The app used to be called Coropolis. These names stay, so an installed service keeps working without another password.
const LABEL: &str = "dev.coropolis.fan";
const PROGRAM: &str = "/Library/PrivilegedHelperTools/dev.coropolis.fan";
const PLIST: &str = "/Library/LaunchDaemons/dev.coropolis.fan.plist";
const FOLDER: &str = "/Library/Application Support/Coropolis";
const SOCKET: &str = "/var/run/dev.coropolis.fan.sock";
/// 1: automatic, cool and max. 2: also a speed in percent. 3: also a mode that stays when the app quits.
/// Older services keep working for what they know, because replacing one means another password.
const PROTOCOL: u32 = 3;

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Debug)]
pub struct Schedule {
    on: bool,
    /// Minutes after midnight. The window may cross midnight.
    from: u16,
    to: u16,
    mode: Mode,
}

impl Schedule {
    fn valid(&self) -> bool {
        self.from < 1440 && self.to < 1440 && self.from != self.to && self.mode != Mode::Auto
    }
    fn covers(&self, minute: u16) -> bool {
        self.on && if self.from < self.to { (self.from..self.to).contains(&minute) } else { minute >= self.from || minute < self.to }
    }
    fn minutes_left(&self, minute: u16) -> u16 {
        (self.to + 1440 - minute) % 1440
    }
}

/// A mode the user picked by hand. It ends at a time, or when the app that asked for it quits.
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Debug)]
struct Hold {
    mode: Mode,
    until: Option<i64>,
    app: Option<i32>,
}

#[derive(Serialize, Deserialize, Default, Clone, PartialEq, Debug)]
struct Plan {
    schedule: Option<Schedule>,
    hold: Option<Hold>,
    /// The mode for the whole computer. It stays when the app quits and after a restart, until it is changed.
    /// A timer and the daily window go first.
    #[serde(default)]
    base: Option<Mode>,
    /// Set while the fans are in manual mode, so a restarted service knows to give them back.
    #[serde(default)]
    holding: bool,
}

#[derive(Clone, Copy)]
struct Clock {
    now: i64,
    minute: u16,
}

impl Clock {
    fn read() -> Self {
        let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0);
        let tm = unsafe {
            let mut tm: libc::tm = std::mem::zeroed();
            libc::localtime_r(&now, &mut tm);
            tm
        };
        Clock { now, minute: (tm.tm_hour * 60 + tm.tm_min) as u16 }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Status {
    version: u32,
    mode: Mode,
    /// "hand", "schedule", "base" or "none".
    by: String,
    until: Option<i64>,
    schedule: Option<Schedule>,
    failed: bool,
    /// The chip is too hot for the chosen speed, so the fans run at full speed.
    #[serde(default)]
    hot: bool,
}

#[derive(Serialize, Deserialize)]
#[serde(tag = "do", rename_all = "lowercase")]
pub enum Request {
    Status,
    Set {
        mode: Mode,
        minutes: Option<u32>,
        #[serde(default)]
        keep: bool,
    },
    Schedule { schedule: Schedule },
}

impl Request {
    /// The oldest service that understands this.
    fn needs(&self) -> u32 {
        match self {
            Request::Set { keep: true, .. } => 3,
            Request::Set { mode: Mode::Speed(_), .. } | Request::Schedule { schedule: Schedule { mode: Mode::Speed(_), .. } } => 2,
            _ => 1,
        }
    }
}

impl Plan {
    /// Drops a finished hold and says what should run now.
    fn settle(&mut self, t: Clock, alive: impl Fn(i32) -> bool) -> (Mode, &'static str, Option<i64>) {
        if self.hold.is_some_and(|h| h.until.is_some_and(|u| t.now >= u) || h.app.is_some_and(|a| !alive(a))) {
            self.hold = None;
        }
        if let Some(h) = self.hold {
            return (h.mode, "hand", h.until);
        }
        match self.schedule.filter(|s| s.covers(t.minute)) {
            Some(s) => (s.mode, "schedule", Some(t.now - t.now.rem_euclid(60) + s.minutes_left(t.minute) as i64 * 60)),
            None => self.base.map_or((Mode::Auto, "none", None), |m| (m, "base", None)),
        }
    }

    /// When the daily window ends, if it is open now.
    fn rest_of_window(&self, t: Clock) -> Option<i64> {
        self.schedule.filter(|s| s.covers(t.minute)).map(|s| t.now + s.minutes_left(t.minute) as i64 * 60)
    }

    fn apply(&mut self, r: Request, app: i32, t: Clock) -> bool {
        match r {
            Request::Status => {}
            Request::Set { mode, minutes: None, keep: true } if mode != Mode::Auto => {
                self.base = Some(mode);
                // Picked during the daily window, it also replaces the rest of that window.
                self.hold = self.rest_of_window(t).map(|until| Hold { mode, until: Some(until), app: None });
            }
            Request::Set { mode: Mode::Auto, .. } => {
                self.base = None;
                // Choosing automatic during the daily window skips the rest of that window only.
                self.hold = self.rest_of_window(t).map(|until| Hold { mode: Mode::Auto, until: Some(until), app: None });
            }
            Request::Set { mode, minutes: Some(m), .. } => {
                if m == 0 || m > 24 * 60 {
                    return false;
                }
                self.hold = Some(Hold { mode, until: Some(t.now + m as i64 * 60), app: None });
            }
            Request::Set { mode, minutes: None, .. } => self.hold = Some(Hold { mode, until: None, app: Some(app) }),
            Request::Schedule { schedule } => {
                if !schedule.valid() {
                    return false;
                }
                self.schedule = Some(schedule);
                if self.hold.is_some_and(|h| h.mode == Mode::Auto) {
                    self.hold = None;
                }
            }
        }
        true
    }
}

/// What the service does to the hardware. Tests use a stand-in.
trait Fans {
    fn mean_temperature(&self) -> f64;
    fn hold(&self, share: f64) -> bool;
    fn release(&self);
}

struct RealFans {
    smc: Smc,
    sensors: Vec<u32>,
}
impl Fans for RealFans {
    fn mean_temperature(&self) -> f64 {
        let t = self.smc.temperatures(&self.sensors);
        // No reading means no idea how hot it is, so assume the worst.
        if t.is_empty() { 200.0 } else { t.iter().sum::<f64>() / t.len() as f64 }
    }
    fn hold(&self, share: f64) -> bool {
        crate::fan::hold(&self.smc, share)
    }
    fn release(&self) {
        crate::fan::release(&self.smc)
    }
}

#[derive(Default)]
struct Shared {
    plan: Mutex<(Plan, bool)>, // the plan, and whether the hardware refused it
    hot: AtomicBool,
    wake: Condvar,
}

static STOP: AtomicBool = AtomicBool::new(false);
extern "C" fn stop(_: i32) {
    STOP.store(true, Ordering::Relaxed);
}

/// Entry point for the installed service: `--fan-service <uid>`.
pub fn run(args: &[String]) -> i32 {
    let Some(owner) = args.first().and_then(|a| a.parse::<u32>().ok()) else { return 2 };
    if unsafe { libc::geteuid() } != 0 {
        return 1;
    }
    let Some(smc) = Smc::open() else { return 3 };
    for s in [libc::SIGTERM, libc::SIGINT, libc::SIGHUP] {
        unsafe { libc::signal(s, stop as extern "C" fn(i32) as libc::sighandler_t) };
    }
    let fans = RealFans { sensors: smc.cpu_sensors(), smc };
    serve(Path::new(SOCKET), &Path::new(FOLDER).join("fan.json"), owner, &fans, &STOP)
}

fn serve(socket: &Path, file: &Path, owner: u32, fans: &dyn Fans, stop: &'static AtomicBool) -> i32 {
    let mut plan: Plan = std::fs::read(file).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    if std::mem::take(&mut plan.holding) {
        fans.release();
    }
    let _ = std::fs::remove_file(socket);
    let Ok(listener) = UnixListener::bind(socket) else { return 4 };
    // Anyone may knock; `answer` checks who is there.
    let _ = std::fs::set_permissions(socket, std::fs::Permissions::from_mode(0o666));
    let shared = Arc::new(Shared { plan: Mutex::new((plan.clone(), false)), ..Default::default() });
    {
        let shared = shared.clone();
        std::thread::spawn(move || {
            for c in listener.incoming().flatten() {
                answer(c, owner, &shared);
            }
        });
    }

    let mut saved = plan;
    let (mut hot, mut refused_at) = (false, None::<i64>);
    while !stop.load(Ordering::Relaxed) {
        let t = Clock::read();
        let mode = {
            let mut g = shared.plan.lock().unwrap_or_else(|e| e.into_inner());
            if refused_at.is_some() && !g.1 {
                refused_at = None; // a new request clears the failure
            }
            g.0.settle(t, alive).0
        };
        let waiting = refused_at.is_some_and(|at| t.now - at < 60);
        let mut holding = saved.holding;
        if mode == Mode::Auto {
            hot = false;
            if holding {
                fans.release();
                holding = false;
            }
        } else if !waiting {
            if !holding {
                // Written before touching the fans, so a crash in between is cleaned up on restart.
                let mut p = shared.plan.lock().unwrap_or_else(|e| e.into_inner()).0.clone();
                p.holding = true;
                save(file, &p);
            }
            hot = mode.share() < 1.0 && needs_full(fans.mean_temperature(), hot);
            holding = fans.hold(if hot { 1.0 } else { mode.share() });
            shared.plan.lock().unwrap_or_else(|e| e.into_inner()).1 = !holding;
            if !holding {
                fans.release();
                refused_at = Some(t.now);
            }
        }
        shared.hot.store(hot, Ordering::Relaxed);
        let g = shared.plan.lock().unwrap_or_else(|e| e.into_inner());
        let now = Plan { holding, ..g.0.clone() };
        if now != saved {
            save(file, &now);
            saved = now;
        }
        let _ = shared.wake.wait_timeout(g, Duration::from_millis(if holding { 1000 } else { 4000 }));
    }
    if saved.holding {
        fans.release();
        save(file, &Plan { holding: false, ..saved });
    }
    let _ = std::fs::remove_file(socket);
    0
}

/// Any speed below the top gives way to full speed when it is not enough.
fn needs_full(mean: f64, already: bool) -> bool {
    mean >= if already { 92.0 } else { 98.0 }
}

fn save(file: &Path, plan: &Plan) {
    let tmp = file.with_extension("new");
    if serde_json::to_vec(plan).is_ok_and(|b| std::fs::write(&tmp, b).is_ok()) {
        let _ = std::fs::rename(&tmp, file);
    }
}

fn answer(mut c: UnixStream, owner: u32, shared: &Shared) {
    let (mut uid, mut gid) = (u32::MAX, 0);
    if unsafe { libc::getpeereid(c.as_raw_fd(), &mut uid, &mut gid) } != 0 || (uid != owner && uid != 0) {
        return;
    }
    let mut app: libc::pid_t = 0;
    let mut n = std::mem::size_of::<libc::pid_t>() as libc::socklen_t;
    if unsafe { libc::getsockopt(c.as_raw_fd(), libc::SOL_LOCAL, libc::LOCAL_PEERPID, &mut app as *mut _ as *mut _, &mut n) } != 0 {
        return;
    }
    let _ = c.set_read_timeout(Some(Duration::from_secs(2)));
    let _ = c.set_write_timeout(Some(Duration::from_secs(2)));
    let mut line = String::new();
    if BufReader::new((&c).take(4096)).read_line(&mut line).is_err() {
        return;
    }
    let Ok(r) = serde_json::from_str::<Request>(&line) else { return };
    let changes = !matches!(r, Request::Status);
    let t = Clock::read();
    let status = {
        let mut g = shared.plan.lock().unwrap_or_else(|e| e.into_inner());
        if !g.0.apply(r, app, t) {
            return;
        }
        if changes {
            g.1 = false;
        }
        let (mode, by, until) = g.0.settle(t, alive);
        Status { version: PROTOCOL, mode, by: by.into(), until, schedule: g.0.schedule, failed: g.1, hot: mode != Mode::Auto && mode.share() < 1.0 && shared.hot.load(Ordering::Relaxed) }
    };
    if changes {
        shared.wake.notify_all();
    }
    if let Ok(mut b) = serde_json::to_vec(&status) {
        b.push(b'\n');
        let _ = c.write_all(&b);
    }
}

// MARK: the app's side

fn ask_at(socket: &Path, r: &Request) -> Option<Status> {
    let mut c = UnixStream::connect(socket).ok()?;
    c.set_read_timeout(Some(Duration::from_secs(3))).ok()?;
    let mut b = serde_json::to_vec(r).ok()?;
    b.push(b'\n');
    c.write_all(&b).ok()?;
    let mut line = String::new();
    BufReader::new(c).read_line(&mut line).ok()?;
    serde_json::from_str(&line).ok()
}

/// None while the service is not installed, or is from a version this app does not know.
pub fn ask(r: &Request) -> Option<Status> {
    ask_at(Path::new(SOCKET), r).filter(|s| (1..=PROTOCOL).contains(&s.version))
}

/// Sends a request, first installing the service if it is missing or too old for this request.
pub fn request(r: Request) -> Result<Status, String> {
    let ready = || ask(&Request::Status).is_some_and(|s| s.version >= r.needs());
    if !ready() {
        as_admin(
            "--fan-install",
            "Chip Activity cần mật khẩu để cài hoặc cập nhật trợ lý chỉnh quạt. Những lần đổi quạt sau sẽ không hỏi nữa.",
            "Chip Activity needs your password to install or update its fan helper. It will not ask each time you change the fans.",
        )?;
        for _ in 0..25 {
            if ready() {
                break;
            }
            std::thread::sleep(Duration::from_millis(200));
        }
    }
    ask(&r).ok_or_else(|| "no answer".into())
}

pub fn remove() -> Result<(), String> {
    as_admin(
        "--fan-uninstall",
        "Chip Activity sẽ gỡ trợ lý chỉnh quạt và trả quạt về cho macOS.",
        "Chip Activity will remove its fan helper and return the fans to macOS.",
    )
}

/// Runs this program with one flag as root, through the macOS password prompt.
fn as_admin(flag: &str, vi: &str, en: &str) -> Result<(), String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    // Values go in as arguments and are quoted by AppleScript, never pasted into the script.
    let script = "on run a\n\
        do shell script quoted form of (item 1 of a) & \" \" & quoted form of (item 2 of a) & \" \" & quoted form of (item 3 of a) with prompt (item 4 of a) with administrator privileges\n\
        end run";
    let vietnamese = sys_locale::get_locale().unwrap_or_default().starts_with("vi");
    let out = Command::new("/usr/bin/osascript")
        .args(["-e", script])
        .arg(exe)
        .arg(flag)
        .arg(unsafe { libc::getuid() }.to_string())
        .arg(if vietnamese { vi } else { en })
        .output()
        .map_err(|e| e.to_string())?;
    if out.status.success() {
        return Ok(());
    }
    let err = String::from_utf8_lossy(&out.stderr);
    Err(if err.contains("-128") { "cancelled".into() } else { err.trim().to_string() })
}

// MARK: installing, as root

fn plist(owner: u32) -> String {
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>{LABEL}</string>
  <key>ProgramArguments</key><array><string>{PROGRAM}</string><string>--fan-service</string><string>{owner}</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ExitTimeOut</key><integer>15</integer>
</dict></plist>
"#
    )
}

fn launchctl(args: &[&str]) -> bool {
    Command::new("/bin/launchctl").args(args).output().is_ok_and(|o| o.status.success())
}

fn unload() {
    if launchctl(&["bootout", &format!("system/{LABEL}")]) {
        // Leaves time for the old service to give the fans back.
        std::thread::sleep(Duration::from_secs(2));
    }
}

/// `--fan-install <uid>`
pub fn install(args: &[String]) -> i32 {
    let Some(owner) = args.first().and_then(|a| a.parse::<u32>().ok()) else { return 2 };
    if unsafe { libc::geteuid() } != 0 {
        return 1;
    }
    let work = || -> std::io::Result<()> {
        let own = |p: &Path, mode| chown(p, Some(0), Some(0)).and_then(|_| std::fs::set_permissions(p, std::fs::Permissions::from_mode(mode)));
        let folder = Path::new(PROGRAM).parent().unwrap();
        for d in [folder, Path::new(FOLDER)] {
            if !d.exists() {
                std::fs::create_dir_all(d)?;
                own(d, 0o755)?;
            }
        }
        let new = PathBuf::from(format!("{PROGRAM}.new"));
        std::fs::copy(std::env::current_exe()?, &new)?;
        own(&new, 0o755)?;
        unload();
        std::fs::rename(&new, PROGRAM)?;
        std::fs::write(PLIST, plist(owner))?;
        own(Path::new(PLIST), 0o644)
    };
    match work() {
        Ok(()) if launchctl(&["bootstrap", "system", PLIST]) => 0,
        Ok(()) => {
            eprintln!("launchd refused the fan service");
            5
        }
        Err(e) => {
            eprintln!("{e}");
            6
        }
    }
}

/// `--fan-uninstall`
pub fn uninstall() -> i32 {
    if unsafe { libc::geteuid() } != 0 {
        return 1;
    }
    unload();
    for f in [PLIST, PROGRAM, SOCKET] {
        let _ = std::fs::remove_file(f);
    }
    let _ = std::fs::remove_file(Path::new(FOLDER).join("fan.json"));
    let _ = std::fs::remove_dir(FOLDER);
    0
}

#[cfg(test)]
mod tests {
    use super::*;

    const NIGHT: Schedule = Schedule { on: true, from: 22 * 60, to: 7 * 60, mode: Mode::Max };
    fn at(now: i64, h: u16, m: u16) -> Clock {
        Clock { now, minute: h * 60 + m }
    }

    #[test]
    fn schedule_crosses_midnight() {
        let mut p = Plan { schedule: Some(NIGHT), ..Default::default() };
        assert_eq!(p.settle(at(6000, 21, 59), |_| true).0, Mode::Auto);
        assert_eq!(p.settle(at(6000, 22, 0), |_| true), (Mode::Max, "schedule", Some(6000 + 9 * 3600)));
        assert_eq!(p.settle(at(6000, 6, 59), |_| true).0, Mode::Max);
        assert_eq!(p.settle(at(6000, 7, 0), |_| true).0, Mode::Auto);
        p.schedule = Some(Schedule { on: false, ..NIGHT });
        assert_eq!(p.settle(at(6000, 23, 0), |_| true).0, Mode::Auto);
    }

    #[test]
    fn timer_runs_out() {
        let mut p = Plan::default();
        assert!(p.apply(Request::Set { mode: Mode::Max, minutes: Some(30), keep: false }, 9, at(0, 12, 0)));
        // It outlives the app that asked for it.
        assert_eq!(p.settle(at(1799, 12, 29), |_| false), (Mode::Max, "hand", Some(1800)));
        assert_eq!(p.settle(at(1800, 12, 30), |_| false).0, Mode::Auto);
        assert!(!p.apply(Request::Set { mode: Mode::Max, minutes: Some(0), keep: false }, 9, at(0, 12, 0)));
    }

    #[test]
    fn open_ended_mode_ends_with_the_app() {
        let mut p = Plan::default();
        p.apply(Request::Set { mode: Mode::Cool, minutes: None, keep: false }, 9, at(0, 12, 0));
        assert_eq!(p.settle(at(99999, 12, 0), |a| a == 9).0, Mode::Cool);
        assert_eq!(p.settle(at(99999, 12, 0), |_| false).0, Mode::Auto);
    }

    #[test]
    fn a_kept_mode_outlives_the_app_and_gives_way_to_the_daily_window() {
        let keep = |mode| Request::Set { mode, minutes: None, keep: true };
        let mut p = Plan { schedule: Some(NIGHT), ..Default::default() };
        assert_eq!(keep(Mode::Speed(80)).needs(), 3);
        p.apply(keep(Mode::Speed(80)), 9, at(0, 12, 0));
        // The app is gone, and the service has started again from its file.
        let mut p: Plan = serde_json::from_str(&serde_json::to_string(&p).unwrap()).unwrap();
        assert_eq!(p.settle(at(9_000_000, 12, 0), |_| false), (Mode::Speed(80), "base", None));
        assert_eq!(p.settle(at(9_000_000, 23, 0), |_| false).0, Mode::Max);
        // Picked during the window, it replaces that window, and the next one runs as planned.
        p.apply(keep(Mode::Speed(50)), 9, at(0, 23, 0));
        assert_eq!(p.settle(at(3600, 0, 0), |_| false).0, Mode::Speed(50));
        assert_eq!(p.settle(at(9 * 3600, 8, 0), |_| false), (Mode::Speed(50), "base", None));
        assert_eq!(p.settle(at(23 * 3600, 22, 0), |_| false).0, Mode::Max);
        // A timer runs first, then the kept mode returns. Automatic clears it.
        p.apply(Request::Set { mode: Mode::Max, minutes: Some(30), keep: false }, 9, at(0, 12, 0));
        assert_eq!(p.settle(at(60, 12, 1), |_| false).0, Mode::Max);
        assert_eq!(p.settle(at(1800, 12, 30), |_| false).0, Mode::Speed(50));
        p.apply(keep(Mode::Auto), 9, at(0, 12, 0));
        assert_eq!(p.settle(at(60, 12, 1), |_| true).0, Mode::Auto);
        // A plan saved by an older service has no kept mode.
        let old: Plan = serde_json::from_str(r#"{"schedule":null,"hold":null,"holding":false}"#).unwrap();
        assert_eq!(old.base, None);
    }

    #[test]
    fn automatic_skips_only_this_window() {
        let mut p = Plan { schedule: Some(NIGHT), ..Default::default() };
        p.apply(Request::Set { mode: Mode::Auto, minutes: None, keep: false }, 9, at(0, 23, 0));
        assert_eq!(p.settle(at(3600, 0, 0), |_| true).0, Mode::Auto);
        assert_eq!(p.settle(at(23 * 3600, 22, 0), |_| true).0, Mode::Max);
    }

    #[test]
    fn bad_schedules_are_refused() {
        for s in [Schedule { from: 1440, ..NIGHT }, Schedule { to: NIGHT.from, ..NIGHT }, Schedule { mode: Mode::Auto, ..NIGHT }] {
            assert!(!Plan::default().apply(Request::Schedule { schedule: s }, 1, at(0, 0, 0)));
        }
    }

    #[test]
    fn cool_does_not_flap() {
        assert!(!needs_full(95.0, false));
        assert!(needs_full(98.0, false) && needs_full(95.0, true));
        assert!(!needs_full(91.0, true));
    }

    #[test]
    fn only_a_picked_speed_needs_the_newer_service() {
        let set = |mode| Request::Set { mode, minutes: None, keep: false }.needs();
        assert_eq!((set(Mode::Max), set(Mode::Speed(60))), (1, 2));
        assert_eq!(Request::Schedule { schedule: Schedule { mode: Mode::Speed(60), ..NIGHT } }.needs(), 2);
        // What a version 1 service answers.
        let old: Status = serde_json::from_str(r#"{"version":1,"mode":"max","by":"hand","until":null,"schedule":null,"failed":false}"#).unwrap();
        assert!(!old.hot && old.mode == Mode::Max);
    }

    #[test]
    fn root_only() {
        if unsafe { libc::geteuid() } != 0 {
            assert_eq!((run(&["501".into()]), install(&["501".into()]), uninstall()), (1, 1, 1));
        }
    }

    #[derive(Default)]
    struct FakeFans(Mutex<Vec<String>>, AtomicBool);
    impl Fans for FakeFans {
        fn mean_temperature(&self) -> f64 {
            if self.1.load(Ordering::Relaxed) { 99.0 } else { 80.0 }
        }
        fn hold(&self, share: f64) -> bool {
            let mut l = self.0.lock().unwrap();
            let s = format!("hold {share}");
            if l.last() != Some(&s) {
                l.push(s);
            }
            true
        }
        fn release(&self) {
            self.0.lock().unwrap().push("release".into());
        }
    }

    /// The whole service over a real socket, with pretend fans.
    #[test]
    fn service_answers_and_cleans_up() {
        static END: AtomicBool = AtomicBool::new(false);
        let dir = std::env::temp_dir().join(format!("coro{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let (sock, file) = (dir.join("s"), dir.join("fan.json"));
        std::fs::write(&file, r#"{"schedule":null,"hold":null,"holding":true}"#).unwrap();
        let fans = Arc::new(FakeFans::default());
        let me = unsafe { libc::getuid() };
        let t = { let (f, s, p) = (fans.clone(), sock.clone(), file.clone()); std::thread::spawn(move || serve(&s, &p, me, &*f, &END)) };
        let wait = |want: &[&str]| {
            for _ in 0..60 {
                if *fans.0.lock().unwrap() == want { return; }
                std::thread::sleep(Duration::from_millis(100));
            }
            panic!("{:?} is not {want:?}", fans.0.lock().unwrap());
        };
        wait(&["release"]); // left over from a crash
        let s = ask_at(&sock, &Request::Set { mode: Mode::Cool, minutes: None, keep: false }).unwrap();
        assert_eq!((s.mode, s.by.as_str()), (Mode::Cool, "hand"));
        wait(&["release", "hold 0.75"]);
        ask_at(&sock, &Request::Set { mode: Mode::Max, minutes: Some(5), keep: false }).unwrap();
        wait(&["release", "hold 0.75", "hold 1"]);
        assert!(ask_at(&sock, &Request::Status).unwrap().until.is_some());
        // Nonsense gets no answer and changes nothing.
        let mut c = UnixStream::connect(&sock).unwrap();
        c.write_all(b"{\"do\":\"set\",\"mode\":\"off\"}\n").unwrap();
        let mut left = String::new();
        c.read_to_string(&mut left).ok();
        assert_eq!(left, "");
        assert_eq!(ask_at(&sock, &Request::Status).unwrap().mode, Mode::Max);
        // A slow speed is kept while cool, and gives way to full speed when hot.
        ask_at(&sock, &Request::Set { mode: Mode::Speed(40), minutes: None, keep: false }).unwrap();
        wait(&["release", "hold 0.75", "hold 1", "hold 0.4"]);
        assert!(!ask_at(&sock, &Request::Status).unwrap().hot);
        fans.1.store(true, Ordering::Relaxed);
        wait(&["release", "hold 0.75", "hold 1", "hold 0.4", "hold 1"]);
        std::thread::sleep(Duration::from_millis(200));
        let s = ask_at(&sock, &Request::Status).unwrap();
        assert!(s.hot && s.mode == Mode::Speed(40));
        END.store(true, Ordering::Relaxed);
        assert_eq!(t.join().unwrap(), 0);
        wait(&["release", "hold 0.75", "hold 1", "hold 0.4", "hold 1", "release"]);
        std::fs::remove_dir_all(dir).ok();
    }
}
