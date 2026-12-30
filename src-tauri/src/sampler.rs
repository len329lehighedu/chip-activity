use crate::platform::{self, Foreign, Gpu};
use regex::Regex;
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::path::Path;
use sysinfo::{Pid, Process, ProcessRefreshKind, ProcessStatus, ProcessesToUpdate, System, Uid, UpdateKind};

#[derive(Serialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    App,
    Browser,
    Script,
    Training,
    System,
}

#[derive(Serialize)]
pub struct Core {
    performance: bool,
    load: f64,
}

/// One district of the city: an app, or a script with all its workers.
#[derive(Serialize, Clone)]
pub struct Group {
    id: String,
    name: String,
    kind: Kind,
    icon: Option<String>,
    /// CPU in cores: 1.0 is one core fully busy.
    cpu: f64,
    mem: u64,
    /// Share of GPU time 0..1.
    gpu: f64,
    count: usize,
    tabs: usize,
    /// CPU of each process that is doing real work, busiest first.
    workers: Vec<f64>,
    started: u64,
    paused: bool,
    yielding: bool,
    controllable: bool,
    #[serde(skip)]
    procs: Vec<(Pid, u64)>,
}

#[derive(Serialize)]
pub struct Snapshot {
    cores: Vec<Core>,
    mem_used: u64,
    mem_total: u64,
    swap_used: u64,
    /// 1 normal, 2 warning, 4 critical.
    pressure: u8,
    gpu: Option<f64>,
    gpu_by_process: bool,
    groups: Vec<Group>,
}

#[derive(Clone)]
struct Identity {
    group: String,
    name: String,
    kind: Kind,
    icon: Option<String>,
    tab: bool,
}

pub struct Sampler {
    sys: System,
    me: Option<Uid>,
    my_pid: Pid,
    performance: Vec<bool>,
    gpu: Gpu,
    gpu_total: Option<f64>,
    foreign: Foreign,
    tick: u32,
    other: f64,
    identities: HashMap<(Pid, u64), Identity>,
    smooth: HashMap<String, (f64, f64)>,
    groups: Vec<Group>,
    training: Regex,
}

const BROWSERS: &[&str] = &[
    "google chrome", "chrome", "chromium", "chromium-browser", "safari", "arc", "brave browser", "brave", "microsoft edge",
    "msedge", "firefox", "firefox-bin", "vivaldi", "vivaldi-bin", "opera",
];

/// Desktop plumbing that runs as the user. Quitting it would end the session.
const SESSION: &[&str] = &[
    "systemd", "gnome-shell", "plasmashell", "kwin_wayland", "kwin_x11", "xorg", "xwayland", "sway", "hyprland", "dbus-daemon",
    "dbus-broker", "pipewire", "wireplumber", "pulseaudio", "gdm-wayland-session", "gnome-session-binary", "xfce4-session", "xfwm4",
];

impl Sampler {
    pub fn new() -> Self {
        let mut sys = System::new().expect("supported platform");
        sys.refresh_cpu_usage();
        let my_pid = sysinfo::get_current_pid().expect("supported platform");
        Sampler {
            performance: platform::performance_cores(sys.cpus().len()),
            sys,
            me: None,
            my_pid,
            gpu: Gpu::new(),
            gpu_total: None,
            foreign: Foreign::new(),
            tick: 0,
            other: 0.0,
            identities: HashMap::new(),
            smooth: HashMap::new(),
            groups: vec![],
            training: Regex::new(
                r"(?i)(^|[^a-z])(train|training|trainer|rl|ppo|sac|dqn|a2c|a3c|td3|ddpg|gym|rllib|es|reinforcement)([^a-z]|$)",
            )
            .unwrap(),
        }
    }

    fn refresh_processes(&mut self) {
        self.sys.refresh_processes_specifics(
            ProcessesToUpdate::All,
            true,
            ProcessRefreshKind::nothing()
                .with_cpu()
                .with_memory()
                .with_exe(UpdateKind::OnlyIfNotSet)
                .with_cmd(UpdateKind::OnlyIfNotSet)
                .with_user(UpdateKind::OnlyIfNotSet),
        );
        if self.me.is_none() {
            self.me = self.sys.process(self.my_pid).and_then(|p| p.user_id().cloned());
        }
    }

    pub fn sample(&mut self) -> Snapshot {
        self.sys.refresh_cpu_usage();
        self.sys.refresh_memory();
        self.refresh_processes();

        let gpu = self.gpu.read();
        self.gpu_total = gpu.total.map(|t| self.gpu_total.map_or(t, |p| p + (t - p) * 0.5));
        // Costs a process launch on macOS, so not on every sample.
        if self.tick % 3 == 0 {
            self.foreign = platform::foreign();
        }
        self.tick += 1;

        let mut seen = HashMap::new();
        let mut groups: HashMap<String, Group> = HashMap::new();
        for (pid, p) in self.sys.processes() {
            if matches!(p.status(), ProcessStatus::Zombie | ProcessStatus::Dead) || p.thread_kind().is_some() {
                continue;
            }
            let key = (*pid, p.start_time());
            let ident = self.identities.get(&key).cloned().unwrap_or_else(|| self.identify(*pid, p));
            let owned = self.owned(p);
            let (cpu, mem) = match self.foreign.get(&pid.as_u32()) {
                Some(f) if !owned => *f,
                _ => (p.cpu_usage() as f64 / 100.0, platform::footprint(pid.as_u32()).unwrap_or(p.memory())),
            };
            let g = groups.entry(ident.group.clone()).or_insert_with(|| Group {
                id: ident.group.clone(),
                name: ident.name.clone(),
                kind: ident.kind,
                icon: ident.icon.clone(),
                cpu: 0.0,
                mem: 0,
                gpu: 0.0,
                count: 0,
                tabs: 0,
                workers: vec![],
                started: u64::MAX,
                paused: true,
                yielding: true,
                controllable: ident.kind != Kind::System,
                procs: vec![],
            });
            g.cpu += cpu;
            g.mem += mem;
            g.gpu += gpu.by_pid.as_ref().and_then(|m| m.get(&pid.as_u32())).copied().unwrap_or(0.0);
            g.count += 1;
            g.tabs += ident.tab as usize;
            if cpu > 0.05 {
                g.workers.push(cpu);
            }
            g.started = g.started.min(p.start_time());
            g.paused = g.paused && owned && platform::is_paused(pid.as_u32());
            g.controllable &= owned && *pid != self.my_pid;
            g.procs.push(key);
            seen.insert(key, ident);
        }
        self.identities = seen;

        let mut smooth = HashMap::new();
        self.groups = groups
            .into_values()
            .map(|mut g| {
                g.gpu = g.gpu.min(1.0);
                let (c, u) = self.smooth.get(&g.id).copied().unwrap_or((g.cpu, g.gpu));
                g.cpu = c + (g.cpu - c) * 0.5;
                g.gpu = u + (g.gpu - u) * 0.5;
                smooth.insert(g.id.clone(), (g.cpu, g.gpu));
                g.yielding = g.controllable && g.procs.iter().all(|(p, _)| platform::is_yielding(p.as_u32()));
                g.workers.sort_by(|a, b| b.total_cmp(a));
                g
            })
            .collect();
        self.smooth = smooth;

        // Kernel work and processes that came and went between samples belong to no listed process.
        // Showing the gap keeps the list adding up to the CPU gauge.
        let busy: f64 = self.sys.cpus().iter().map(|c| c.usage() as f64 / 100.0).sum();
        let gap = busy - self.groups.iter().map(|g| g.cpu).sum::<f64>();
        self.other += (gap.max(0.0) - self.other) * 0.5;
        if self.other > 0.2 {
            self.groups.push(Group {
                id: "sys:other".into(),
                name: "Kernel and short-lived processes".into(),
                kind: Kind::System,
                icon: None,
                cpu: self.other,
                mem: 0,
                gpu: 0.0,
                count: 0,
                tabs: 0,
                workers: vec![],
                started: 0,
                paused: false,
                yielding: false,
                controllable: false,
                procs: vec![],
            });
        }

        let mut cores: Vec<Core> = self
            .sys
            .cpus()
            .iter()
            .enumerate()
            .map(|(i, c)| Core {
                performance: self.performance.get(i).copied().unwrap_or(true),
                load: (c.usage() as f64 / 100.0).clamp(0.0, 1.0),
            })
            .collect();
        cores.sort_by_key(|c| !c.performance);

        let mem_total = self.sys.total_memory();
        let mem_used = platform::memory_used().unwrap_or(self.sys.used_memory());
        Snapshot {
            cores,
            mem_used,
            mem_total,
            swap_used: self.sys.used_swap(),
            pressure: platform::pressure(mem_used as f64 / mem_total.max(1) as f64),
            gpu: self.gpu_total,
            gpu_by_process: gpu.by_pid.is_some(),
            groups: self.groups.clone(),
        }
    }

    fn owned(&self, p: &Process) -> bool {
        self.me.is_some() && p.user_id() == self.me.as_ref()
    }

    /// Applies an action to a group from the latest sample.
    pub fn act(&mut self, id: &str, action: &str) -> Result<(), String> {
        let g = self.groups.iter().find(|g| g.id == id).cloned().ok_or("gone")?;
        if !g.controllable {
            return Err("protected".into());
        }
        self.refresh_processes();
        // A pid may have been reused since the sample, so its start time has to match too.
        let live: Vec<Pid> = g
            .procs
            .iter()
            .filter(|(pid, start)| self.sys.process(*pid).is_some_and(|p| p.start_time() == *start && self.owned(p)))
            .map(|(pid, _)| *pid)
            .collect();
        if live.is_empty() {
            return Err("gone".into());
        }
        let each = |f: fn(u32) -> bool| live.iter().filter(|p| f(p.as_u32())).count() > 0;
        let ok = match action {
            "yield" => each(|p| platform::set_yielding(p, true)),
            "restore" => each(|p| platform::set_yielding(p, false)),
            "pause" => each(platform::pause),
            "resume" => each(platform::resume),
            "quit" => {
                let ids: HashSet<Pid> = live.iter().copied().collect();
                let roots: Vec<u32> = live
                    .iter()
                    .filter(|p| !self.sys.process(**p).and_then(|x| x.parent()).is_some_and(|q| ids.contains(&q)))
                    .map(|p| p.as_u32())
                    .collect();
                let asked = matches!(g.kind, Kind::App | Kind::Browser)
                    && roots.iter().filter(|p| platform::quit_app(**p)).count() > 0;
                let ok = asked || each(platform::terminate);
                if g.paused {
                    each(platform::resume); // a stopped process handles the request only once resumed
                }
                ok
            }
            _ => return Err("unknown action".into()),
        };
        if ok { Ok(()) } else { Err("refused".into()) }
    }

    fn identify(&self, pid: Pid, p: &Process) -> Identity {
        let name = p.name().to_string_lossy();
        if is_python(&name) {
            // Workers belong to the nearest Python ancestor that names a script.
            let mut cur = Some(p);
            for _ in 0..12 {
                let Some(c) = cur.filter(|c| is_python(&c.name().to_string_lossy())) else { break };
                let args: Vec<_> = c.cmd().iter().map(|a| a.to_string_lossy().into_owned()).collect();
                if let Some(s) = python_script(&args) {
                    return Identity {
                        group: format!("py:{s}"),
                        name: file_name(s),
                        kind: if self.training.is_match(s) { Kind::Training } else { Kind::Script },
                        icon: python_icon(c),
                        tab: false,
                    };
                }
                cur = c.parent().and_then(|q| self.sys.process(q));
            }
            return simple("py:", "Python", Kind::Script);
        }

        let exe = |p: &Process| p.exe().map(|e| e.to_string_lossy().into_owned()).unwrap_or_default();
        let mut path = exe(p);
        let web_content = path.contains("com.apple.WebKit.WebContent");
        if path.contains("com.apple.WebKit") {
            if let Some(o) = platform::owner(pid.as_u32()).and_then(|o| self.sys.process(Pid::from_u32(o))) {
                path = exe(o);
            }
        }
        let tab = || {
            web_content
                || name.contains("Renderer")
                || p.cmd().iter().any(|a| a == "--type=renderer")
                || (p.cmd().iter().any(|a| a == "-contentproc") && p.cmd().last().is_some_and(|a| a == "tab"))
        };

        if cfg!(target_os = "macos") {
            if let Some(end) = path.find(".app/").filter(|_| !path.starts_with("/System/Library/")) {
                let bundle = &path[..end + 4];
                let name = file_name(&path[..end]);
                let browser = BROWSERS.contains(&name.to_lowercase().as_str());
                return Identity {
                    group: format!("app:{bundle}"),
                    kind: if browser { Kind::Browser } else { Kind::App },
                    icon: Some(bundle.into()),
                    tab: browser && tab(),
                    name,
                };
            }
        }
        let short = name.strip_suffix(".exe").unwrap_or(&name).to_string();
        let lower = short.to_lowercase();
        if name == "WindowServer" || lower == "dwm" {
            return simple("sys:display", &short, Kind::System);
        }
        if !self.owned(p) || path.is_empty() || is_system_path(&path) || SESSION.contains(&lower.as_str()) {
            let icon = cfg!(target_os = "macos").then(|| "/System/Applications/System Settings.app".to_string());
            return Identity { icon, ..simple("sys:", "System", Kind::System) };
        }
        if BROWSERS.contains(&lower.as_str()) || (cfg!(target_os = "linux") && BROWSERS.contains(&file_name(&path).to_lowercase().as_str())) {
            return Identity { group: format!("app:{path}"), name: pretty(&path), kind: Kind::Browser, icon: Some(path), tab: tab() };
        }
        if cfg!(windows) {
            return Identity { group: format!("app:{path}"), name: pretty(&path), kind: Kind::App, icon: Some(path), tab: false };
        }
        simple(&format!("cmd:{short}"), &short, Kind::Script)
    }
}

/// Python's own icon: from its app bundle on macOS, from the executable on Windows.
fn python_icon(p: &Process) -> Option<String> {
    let exe = p.exe()?.to_string_lossy().into_owned();
    if cfg!(windows) {
        return Some(exe);
    }
    exe.find(".app/").map(|end| exe[..end + 4].to_string())
}

fn simple(group: &str, name: &str, kind: Kind) -> Identity {
    Identity { group: group.into(), name: name.into(), kind, icon: None, tab: false }
}

fn is_python(name: &str) -> bool {
    name.to_lowercase().starts_with("python")
}

fn file_name(p: &str) -> String {
    p.rsplit(['/', '\\']).next().unwrap_or(p).to_string()
}

fn pretty(path: &str) -> String {
    let stem = Path::new(&file_name(path)).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    match stem.to_lowercase().as_str() {
        "chrome" => "Google Chrome".into(),
        "msedge" => "Microsoft Edge".into(),
        "firefox" | "firefox-bin" => "Firefox".into(),
        "code" => "VS Code".into(),
        _ => stem,
    }
}

fn is_system_path(p: &str) -> bool {
    let l = p.to_lowercase();
    if cfg!(windows) {
        return l.starts_with("c:\\windows\\");
    }
    ["/system/", "/usr/libexec/", "/usr/sbin/", "/usr/lib/systemd/", "/library/apple/"].iter().any(|s| l.starts_with(s))
}

/// The script or module a Python command line runs. None for `-c` and multiprocessing helpers.
fn python_script(args: &[String]) -> Option<&str> {
    let mut i = 1;
    while let Some(a) = args.get(i) {
        match a.as_str() {
            "-m" => return args.get(i + 1).map(String::as_str),
            "-c" => return None,
            "-W" | "-X" => i += 2,
            s if s.starts_with('-') => i += 1,
            s => return Some(s),
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn script(s: &str) -> Option<String> {
        let a: Vec<String> = s.split(' ').map(String::from).collect();
        python_script(&a).map(String::from)
    }

    #[test]
    fn finds_the_script() {
        assert_eq!(script("python -B rl/train.py --seed 1").as_deref(), Some("rl/train.py"));
        assert_eq!(script("python -X dev -m pytest tests").as_deref(), Some("pytest"));
        assert_eq!(script("python -B -c from_multiprocessing"), None);
        assert_eq!(script("python"), None);
    }

    #[test]
    fn recognises_training() {
        let t = Sampler::new().training;
        for s in ["reinforcement_learning/run.py", "ppo_cartpole.py", "train.py", "C:\\work\\rl\\main.py"] {
            assert!(t.is_match(s), "{s}");
        }
        for s in ["constraint.py", "flask_app.py", "url_tools.py", "unittest"] {
            assert!(!t.is_match(s), "{s}");
        }
    }

    #[test]
    fn a_sample_is_sane() {
        let mut s = Sampler::new();
        s.sample();
        std::thread::sleep(std::time::Duration::from_millis(400));
        let r = s.sample();
        assert!(!r.cores.is_empty() && !r.groups.is_empty());
        assert!(r.mem_used > 0 && r.mem_used <= r.mem_total);
        assert!(s.act("sys:", "quit").is_err());
    }

    /// Drives every action against a throwaway Python process.
    #[test]
    fn actions_reach_the_right_process() {
        let file = std::env::temp_dir().join(format!("chip_activity_probe_{}.py", std::process::id()));
        std::fs::write(&file, "while True: pass").unwrap();
        let python = if cfg!(windows) { "python" } else { "python3" };
        // Killed on drop, so a failed assertion leaves nothing running.
        struct Probe(std::process::Child);
        impl Drop for Probe {
            fn drop(&mut self) {
                let _ = self.0.kill();
                let _ = self.0.wait();
            }
        }
        let mut child = Probe(std::process::Command::new(python).arg(&file).spawn().unwrap());
        let id = format!("py:{}", file.to_string_lossy());
        let mut s = Sampler::new();
        let look = |s: &mut Sampler| {
            std::thread::sleep(std::time::Duration::from_millis(700));
            s.sample().groups.into_iter().find(|g| g.id == id)
        };
        // CPU needs two readings to compare, and on Windows sysinfo needs a third for a new process.
        let mut g = None;
        for _ in 0..6 {
            g = look(&mut s);
            if g.as_ref().is_some_and(|g| g.cpu > 0.05) {
                break;
            }
        }
        let g = g.expect("probe is listed");
        assert_eq!((g.count, g.controllable, g.paused, g.yielding), (1, true, false, false));
        assert!(g.cpu > 0.05, "cpu {}", g.cpu);

        s.act(&id, "yield").unwrap();
        assert!(look(&mut s).unwrap().yielding);
        if !cfg!(target_os = "linux") {
            s.act(&id, "restore").unwrap();
            assert!(!look(&mut s).unwrap().yielding);
        }
        if cfg!(unix) {
            s.act(&id, "pause").unwrap();
            assert!(look(&mut s).unwrap().paused);
            s.act(&id, "resume").unwrap();
            assert!(!look(&mut s).unwrap().paused);
        }
        s.act(&id, "quit").unwrap();
        assert!(!child.0.wait().unwrap().success());
        assert!(look(&mut s).is_none());
        std::fs::remove_file(file).ok();
    }

    /// Pauses a training run with a pool of workers. It has to stand still, then finish with every result.
    #[cfg(unix)]
    #[test]
    fn a_paused_pool_loses_nothing() {
        let stem = std::env::temp_dir().join(format!("chip_activity_pool_{}", std::process::id()));
        let (file, out) = (stem.with_extension("py"), stem.with_extension("txt"));
        let code = r#"
import sys, multiprocessing as mp
def job(a):
    for i in range(1500000): a = (a * 31 + i) % 1000003
    return a
if __name__ == "__main__":
    out, last = open(sys.argv[1], "w"), 1
    with mp.get_context("spawn").Pool(2) as p:
        for k in range(60):
            last = sum(p.map(job, [last, last + 1]))
            print(last, file=out, flush=True)
"#;
        std::fs::write(&file, code).unwrap();
        let mut child = std::process::Command::new("python3").arg(&file).arg(&out).spawn().unwrap();
        let rows = || std::fs::read_to_string(&out).unwrap_or_default().lines().count();
        let wait = |ms| std::thread::sleep(std::time::Duration::from_millis(ms));
        let (id, mut s) = (format!("py:{}", file.to_string_lossy()), Sampler::new());
        for _ in 0..200 {
            if rows() > 2 {
                break;
            }
            wait(100);
        }
        s.sample();
        let paused = s.act(&id, "pause");
        wait(300);
        let before = rows();
        wait(1500);
        let state = s.sample().groups.into_iter().find(|g| g.id == id).map(|g| (g.paused, g.count));
        let after = rows();
        let resumed = s.act(&id, "resume"); // before any assertion, so that nothing is left stopped
        let done = child.wait().unwrap().success();
        assert_eq!((paused, resumed), (Ok(()), Ok(())));
        assert!(before > 2 && before < 60 && before == after, "{before} {after}");
        assert!(state.is_some_and(|(paused, n)| paused && n >= 3), "{state:?}");
        let job = |a: u64| (0..1_500_000).fold(a, |x, i| (x * 31 + i) % 1_000_003);
        let mut last = 1;
        let want: String = (0..60).map(|_| { last = job(last) + job(last + 1); format!("{last}\n") }).collect();
        assert!(done && std::fs::read_to_string(&out).unwrap() == want);
        for f in [file, out] {
            std::fs::remove_file(f).ok();
        }
    }
}
