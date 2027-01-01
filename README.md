<img src="icon.svg" width="112" alt="">

# Chip Activity

An activity monitor that takes you inside the chip. Your cores, memory, graphics and apps are a city at night, and every light is a reading. It runs on macOS (Apple silicon and Intel), Windows and Linux.

![Chip Activity showing CPU cores, RAM and GPU as lit blocks around city districts for a training run, Chrome and other apps](docs/screenshot.jpg)

*The screenshot uses sample data.*

[Hướng dẫn tiếng Việt](docs/huong-dan.md)

## Install

Download the file for your computer from [Releases](https://github.com/len329lehighedu/chip-activity/releases/latest):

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
4. Change the background (night or day) and the language in the bottom left corner.
5. On a Mac with fans, click the fans to change their speed. See [Fans](#fans).

## Reading the chip

| You see | It means |
|---|---|
| Left: orange and green blocks | CPU cores. Orange is performance, green is efficiency. More lit cells means a busier core |
| Back: blue blocks | RAM. Lit is in use, dark is free |
| Right: yellow blocks | GPU use |
| A district with a logo | An app. More buildings means more RAM. Taller and brighter means more CPU. A yellow edge means it uses the GPU |
| The orange towers | A Python training run, with one tower for each worker |
| Fans | On Macs with fans. They turn with the real ones, and the ring goes from green to red as the chip heats up |
| Traffic | Overall CPU use |

The map is built for your computer: it has as many cores as your CPU, and the RAM blocks add up to your memory.

Drag to look around, scroll to move closer, and double-click to go back. Click a district to fly to it. If the computer has no working 3D graphics, a flat city is shown instead.

## For long training runs

Chip Activity groups all the worker processes of a Python script into one entry. It shows how much of a core each worker gets. If the workers are short of CPU because every core is taken, it names the app competing hardest and offers to make it give way.

**Pause training** (in the list, or by clicking its towers) stops every worker at once and frees the CPU. The run stays in memory and **Continue training** picks up exactly where it stopped. It does not survive a restart, and closing the terminal that started the run may end it. For those cases your script needs its own checkpoints. Pausing is not available on Windows.

A script counts as training when its path contains a word such as `train`, `rl`, `ppo`, `sac`, `dqn` or `gym`. The pattern is in [`sampler.rs`](src-tauri/src/sampler.rs).

## Fans

On Macs with fans, the label under the fans shows their speed and the hottest CPU sensor. Click the fans for three modes and a slider:

- **Auto**: macOS decides.
- **Cool**: 75% of top speed, rising to full speed when that is not enough.
- **Max**: full speed.
- **Slider**: any speed between the lowest and the highest the Mac allows. It is hidden if the fans have only one speed.

A mode or speed you pick applies to the whole computer. It stays when you quit the app and after a restart, until you choose **Auto**. The timer can run a mode once for a set time, or every day between two times, and both keep working after you quit.

Chip Activity reads the lowest and highest speed that the Mac reports for each fan and stays between them. The slider can make the fans slower than macOS would. When the CPU sensors average 98°C, the fans go to full speed until the average drops below 92°C.

On a Mac without fans, such as a MacBook Air, the fan controls stay hidden and everything else works. They are also hidden on Windows and Linux, where fan control is not supported, even if the computer has fans.

The first time you change the mode, macOS asks for an administrator password and Chip Activity installs a small system service. It does not ask each time. An update that changes the service asks once more. The service runs as root, so it is deliberately narrow: it answers only the user who installed it, understands only these modes, speeds and times, and gives the fans back to macOS when nothing asks for more or when it stops. **Remove the fan helper** in the timer panel uninstalls it.

What gets installed (the names are from when the app was called Coropolis):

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

Browsers do not tell other apps which tab belongs to which process, so Chip Activity counts tab processes but cannot name them. The browser's own task manager can.

## Build it yourself

You need [Rust](https://rustup.rs), Node.js and the [Tauri prerequisites](https://tauri.app/start/prerequisites/) for your system.

```bash
npx @tauri-apps/cli@2 build
```

Use `dev` instead of `build` to run it without packaging. `chip-activity --dump` prints one reading as JSON.

## Language

Chip Activity speaks English and Vietnamese. On Automatic it uses Vietnamese when the system language is Vietnamese, or when the region or time zone is set to Vietnam, and English otherwise. The language menu in the bottom left corner overrides that, and Chip Activity remembers the choice.

## Privacy

Chip Activity makes no network requests. Everything it reads stays on your computer.

## License

[MIT](LICENSE)

---

**Tiếng Việt:** Chip Activity là app theo dõi máy, đưa bạn vào bên trong con chip: core, RAM, GPU và các app là một thành phố ban đêm. App tự chọn tiếng Việt hoặc tiếng Anh theo ngôn ngữ và khu vực của máy. Muốn đổi thì dùng menu ở góc dưới bên trái. Xem [hướng dẫn đầy đủ](docs/huong-dan.md).
