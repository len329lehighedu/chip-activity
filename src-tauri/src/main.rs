#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(target_os = "macos")]
mod fan;
#[cfg(target_os = "macos")]
mod fan_service;
mod platform;
mod sampler;

use sampler::{Sampler, Snapshot};
use std::sync::Mutex;
use tauri::State;

type Shared = Mutex<Sampler>;

#[derive(serde::Serialize)]
struct Info {
    locale: String,
    os: &'static str,
    can_pause: bool,
    yield_reversible: bool,
}

#[tauri::command]
fn info() -> Info {
    Info {
        locale: sys_locale::get_locale().unwrap_or_else(|| "en".into()),
        os: std::env::consts::OS,
        can_pause: cfg!(unix),
        yield_reversible: !cfg!(target_os = "linux"),
    }
}

// Async so sampling never runs on the UI thread.
#[tauri::command(async)]
fn snapshot(sampler: State<Shared>) -> Snapshot {
    sampler.lock().unwrap_or_else(|e| e.into_inner()).sample()
}

#[tauri::command(async)]
fn act(sampler: State<Shared>, group: String, action: String) -> Result<(), String> {
    sampler.lock().unwrap_or_else(|e| e.into_inner()).act(&group, &action)
}

// Not async: the macOS icon API must run on the main thread.
#[tauri::command]
fn icon(path: String) -> Option<String> {
    platform_icon(&path)
}

/// Temperature and fan speed, or None where the app cannot read them.
#[tauri::command(async)]
fn fan_read() -> Option<serde_json::Value> {
    #[cfg(target_os = "macos")]
    {
        static MONITOR: std::sync::LazyLock<Mutex<Option<fan::Monitor>>> =
            std::sync::LazyLock::new(|| Mutex::new(fan::Monitor::new()));
        let m = MONITOR.lock().unwrap_or_else(|e| e.into_inner());
        serde_json::to_value(m.as_ref()?.read()).ok()
    }
    #[cfg(not(target_os = "macos"))]
    None
}

/// Talks to the fan service. The first change installs it, so this can wait minutes for a password.
#[tauri::command(async)]
fn fan_ask(request: serde_json::Value) -> Result<Option<serde_json::Value>, String> {
    #[cfg(target_os = "macos")]
    {
        use fan_service::Request;
        static ONE_AT_A_TIME: Mutex<()> = Mutex::new(());
        let r: Request = serde_json::from_value(request).map_err(|e| e.to_string())?;
        if matches!(r, Request::Status) {
            return Ok(fan_service::ask(&r).and_then(|s| serde_json::to_value(s).ok()));
        }
        let _guard = ONE_AT_A_TIME.try_lock().map_err(|_| "busy")?;
        fan_service::request(r).map(|s| serde_json::to_value(s).ok())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = request;
        Err("unsupported".into())
    }
}

#[tauri::command(async)]
fn fan_remove() -> Result<(), String> {
    #[cfg(target_os = "macos")]
    return fan_service::remove();
    #[cfg(not(target_os = "macos"))]
    Err("unsupported".into())
}

#[cfg(any(windows, target_os = "macos"))]
fn platform_icon(path: &str) -> Option<String> {
    use base64::Engine;
    let i = file_icon_provider::get_file_icon(path, 128).ok()?;
    let mut out = Vec::new();
    let mut e = png::Encoder::new(&mut out, i.width, i.height);
    e.set_color(png::ColorType::Rgba);
    e.set_depth(png::BitDepth::Eight);
    e.write_header().ok()?.write_image_data(&i.pixels).ok()?;
    Some(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(out)))
}

#[cfg(not(any(windows, target_os = "macos")))]
fn platform_icon(_path: &str) -> Option<String> {
    None
}

fn main() {
    #[cfg(target_os = "macos")]
    {
        let args: Vec<String> = std::env::args().collect();
        match args.get(1).map(String::as_str) {
            Some("--fan-service") => std::process::exit(fan_service::run(&args[2..])),
            Some("--fan-install") => std::process::exit(fan_service::install(&args[2..])),
            Some("--fan-uninstall") => std::process::exit(fan_service::uninstall()),
            _ => {}
        }
    }
    // `chip-activity --dump` prints one sample as JSON, for checking numbers without the window.
    if std::env::args().any(|a| a == "--dump") {
        let mut s = Sampler::new();
        s.sample();
        for _ in 0..3 {
            std::thread::sleep(std::time::Duration::from_secs(1));
            s.sample();
        }
        std::thread::sleep(std::time::Duration::from_secs(1));
        println!("{}", serde_json::to_string_pretty(&s.sample()).unwrap());
        return;
    }
    tauri::Builder::default()
        .manage(Mutex::new(Sampler::new()))
        .invoke_handler(tauri::generate_handler![info, snapshot, act, icon, fan_read, fan_ask, fan_remove])
        .run(tauri::generate_context!())
        .expect("failed to start Chip Activity");
}
