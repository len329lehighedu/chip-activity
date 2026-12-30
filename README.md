<img src="icon.svg" width="112" alt="">

# Coropolis

An activity monitor that shows your computer as a small city. It runs on macOS (Apple silicon and Intel), Windows and Linux.

![Coropolis showing a training run, Chrome and other apps as city districts with their logos](docs/screenshot.jpg)

*The screenshot uses sample data.*

[Hướng dẫn tiếng Việt](docs/huong-dan.md)

## Install

Download the file for your computer from [Releases](https://github.com/len329lehighedu/coropolis/releases/latest):

| Computer | File |
|---|---|
| Mac, Apple silicon or Intel | `universal.dmg` |
| Windows | `x64-setup.exe` |
| Windows on ARM | `arm64-setup.exe` |
| Linux | `.deb`, `.rpm` or `.AppImage` |

The builds are not signed with a paid certificate, so your system warns you the first time. On macOS, try to open the app once, then allow it in System Settings > Privacy & Security. On Windows, choose More info > Run anyway.

## How to use it

1. Open the app. Each district is a running app. The table below explains what you see.
2. Click a district to see its numbers, lower its priority, pause it or quit it. Pausing is not available on Windows.
3. Choose **Show list** to see and search every app.
4. Change the background (day, night or blueprint) and the language in the bottom left corner.
5. On a Mac with fans, pick a fan mode when it gets hot. See [Fans](#fans).

## Reading the city

| You see | It means |
|---|---|
| A district | An app, with its logo on the roofs |
| Built land | RAM in use. The parks are free RAM |
| Taller buildings, more lit windows | More CPU. Heights are compressed so small apps stay visible |
| A glow on the streets | GPU use |
| Chimneys | Busy workers of a Python training run |
| Tanks on the quay, traffic | CPU cores: fuller is busier. Orange is performance, green is efficiency |
| Wind turbines, clouds | Fan speed, on Macs with fans |

## For long training runs

Coropolis groups all the worker processes of a Python script into one entry. It shows how much of a core each worker gets. If the workers are short of CPU because every core is taken, it names the app competing hardest and offers to make it give way.

A script counts as training when its path contains a word such as `train`, `rl`, `ppo`, `sac`, `dqn` or `gym`. The pattern is in [`sampler.rs`](src-tauri/src/sampler.rs).

## Fans

On Macs with fans, Coropolis shows the hottest CPU sensor and the fan speed, and offers three modes and a slider:

- **Auto**: macOS decides.
- **Cool**: 75% of top speed, rising to full speed when that is not enough.
- **Max**: full speed.
- **Slider**: any speed between the lowest and the highest the Mac allows. It is hidden if the fans have only one speed.

A mode or speed you pick lasts until you quit the app. The timer can run a mode once for a set time, or every day between two times, and both keep working after you quit.

Coropolis reads the lowest and highest speed that the Mac reports for each fan and stays between them. The slider can make the fans slower than macOS would. When the CPU sensors average 98°C, the fans go to full speed until the average drops below 92°C.

On a Mac without fans, such as a MacBook Air, the fan controls stay hidden and everything else works. They are also hidden on Windows and Linux, where fan control is not supported, even if the computer has fans.

The first time you change the mode, macOS asks for an administrator password and Coropolis installs a small system service. It does not ask each time. An update that changes the service asks once more. The service runs as root, so it is deliberately narrow: it answers only the user who installed it, understands only these modes, speeds and times, and gives the fans back to macOS when nothing asks for more or when it stops. **Remove the fan helper** in the timer panel uninstalls it.

What gets installed:

- `/Library/PrivilegedHelperTools/dev.coropolis.fan`
- `/Library/LaunchDaemons/dev.coropolis.fan.plist`
- `/Library/Application Support/Coropolis/fan.json`

The method relies on undocumented hardware keys, so a macOS update could break it.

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

Browsers do not tell other apps which tab belongs to which process, so Coropolis counts tab processes but cannot name them. The browser's own task manager can.

## Build it yourself

You need [Rust](https://rustup.rs), Node.js and the [Tauri prerequisites](https://tauri.app/start/prerequisites/) for your system.

```bash
npx @tauri-apps/cli@2 build
```

Use `dev` instead of `build` to run it without packaging. `coropolis --dump` prints one reading as JSON.

## Language

Coropolis speaks English and Vietnamese. On Automatic it uses Vietnamese when the system language is Vietnamese, or when the region or time zone is set to Vietnam, and English otherwise. The language menu in the bottom left corner overrides that, and Coropolis remembers the choice.

## Privacy

Coropolis makes no network requests. Everything it reads stays on your computer.

## License

[MIT](LICENSE)

---

**Tiếng Việt:** Coropolis là app theo dõi CPU, RAM và GPU dưới dạng một thành phố thu nhỏ. App tự chọn tiếng Việt hoặc tiếng Anh theo ngôn ngữ và khu vực của máy. Muốn đổi thì dùng menu ở góc dưới bên trái. Xem [hướng dẫn đầy đủ](docs/huong-dan.md).
