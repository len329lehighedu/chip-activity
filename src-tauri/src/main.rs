#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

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

#[cfg(any(windows, target_os = "macos"))]
fn platform_icon(path: &str) -> Option<String> {
    use base64::Engine;
    let i = file_icon_provider::get_file_icon(path, 64).ok()?;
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
    // `reef --dump` prints one sample as JSON, for checking numbers without the window.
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
        .invoke_handler(tauri::generate_handler![info, snapshot, act, icon])
        .run(tauri::generate_context!())
        .expect("failed to start Reef");
}
