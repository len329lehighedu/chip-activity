# Reef

An activity monitor that shows your computer as an aquarium. It runs on macOS (Apple silicon and Intel), Windows and Linux.

![Reef showing a training run, Chrome and other apps as sea creatures](docs/screenshot.jpg)

*The screenshot uses sample data.*

## Reading the tank

| You see | It means |
|---|---|
| Water level | RAM in use, with a ruler on the glass |
| Tubes on the seabed | CPU cores: taller is busier. Orange is performance, yellow is efficiency |
| Light from the surface | GPU use |
| A fish | An app. Bigger means more memory, faster means more CPU, a glow means GPU |
| A jellyfish | A browser, with one tentacle per tab process |
| A school of fish | A Python training run, with one fish per busy worker |

Click a creature or a row to see its numbers, lower its priority, pause it or quit it.

## For long training runs

Reef groups all the worker processes of a Python script into one entry. It shows how much of a core each worker gets. If the workers are short of CPU because every core is taken, it names the app competing hardest and offers to make it give way.

A script counts as training when its path contains a word such as `train`, `rl`, `ppo`, `sac`, `dqn` or `gym`. The pattern is in [`sampler.rs`](src-tauri/src/sampler.rs).

## Fans

On Macs with fans, Reef shows the hottest CPU sensor and the fan speed, and offers three modes:

- **Auto**: macOS decides.
- **Cool**: 75% of top speed, rising to full speed when that is not enough.
- **Max**: full speed.

There is no way to slow the fans down. macOS asks for an administrator password the first time you change the mode after opening Reef. That starts a helper which only understands these three modes, installs nothing, and gives the fans back to macOS when Reef quits. The method relies on undocumented hardware keys, so a macOS update could break it.

## What each system supports

| | macOS | Windows | Linux |
|---|---|---|---|
| CPU, RAM, processes | Yes | Yes | Yes |
| Total GPU use | Yes | Yes | NVIDIA and AMD |
| GPU use by app | Apple silicon | Yes | NVIDIA, if the driver reports it |
| Performance and efficiency cores shown apart | Yes | No | Intel hybrid CPUs |
| Lower priority | Yes | Yes | Yes, but it cannot be raised again without root |
| Pause and resume | Yes | No | Yes |
| App icons | Yes | Yes | No |
| Temperature and fan modes | Macs with fans | No | No |

Browsers do not tell other apps which tab belongs to which process, so Reef counts tab processes but cannot name them. The browser's own task manager can.

## Install

Installers appear under Releases when a version is tagged. Every push also builds them: open the latest run under Actions and download the one for your system.

The builds are not signed with a paid certificate. On macOS, allow the app in System Settings > Privacy & Security after the first attempt to open it. On Windows, choose More info > Run anyway.

## Build it yourself

You need [Rust](https://rustup.rs), Node.js and the [Tauri prerequisites](https://tauri.app/start/prerequisites/) for your system.

```bash
npx @tauri-apps/cli@2 build
```

Use `dev` instead of `build` to run it without packaging. `reef --dump` prints one reading as JSON.

## Language

Reef speaks English and Vietnamese. On Automatic it uses Vietnamese when the system language is Vietnamese, or when the region or time zone is set to Vietnam, and English otherwise. The menu in the bottom left corner overrides that, and Reef remembers the choice.

## Privacy

Reef makes no network requests. Everything it reads stays on your computer.

---

**Tiếng Việt:** Reef là app theo dõi CPU, RAM và GPU dưới dạng một bể cá. App tự chọn tiếng Việt hoặc tiếng Anh theo ngôn ngữ và khu vực của máy. Muốn đổi thì dùng menu ở góc dưới bên trái.
