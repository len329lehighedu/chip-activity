"use strict";
/* The language to start in: the user's own choice, then the system language, then where the computer is.
   Location comes from the region and time zone settings, so nothing has to be looked up online. */
function pickLang(choice, locale, zone) {
  if (choice === "en" || choice === "vi") return choice;
  const l = (locale || "").toLowerCase().replace("_", "-");
  return /^vi\b/.test(l) || /-vn\b/.test(l) || ["Asia/Ho_Chi_Minh", "Asia/Saigon"].includes(zone) ? "vi" : "en";
}

const STRINGS = {
  en: {
    language: "Language", list: "Show list", hideList: "Hide list", background: "Background", themes: { day: "Day", night: "Night" },
    legend: "Taller buildings use more CPU\nBuilt land is RAM in use, parks are free\nA glow means GPU use", rest: n => n === 1 ? "1 other app" : `${n} other apps`, free: m => `${m} of RAM free`,
    pcores: n => `${n} performance cores`, ecores: n => `${n} efficiency cores`, allCores: n => `${n} CPU cores`, oneCore: (i, p, v) => `Core ${i}, ${p ? "performance" : "efficiency"}: ${v}`,
    fan: "Fans", fanModes: { auto: "Auto", cool: "Cool", max: "Max" }, fanTips: { auto: "macOS decides", cool: "75%, and full speed when that is not enough", max: "Full speed, loud" }, fanSpeed: "Fan speed", fanSpeedTip: "Drag to choose a speed. When the chip gets too hot, the fans go to full speed.", fanHot: "Too hot, running at full speed", fanWait: "Taking control of the fans…", fanNo: "Could not change the fan mode.", fanOther: "Set by another app", fanTimer: "Set a timer", fanKept: "Stays on when you quit the app", fanOpen: "Until you quit the app", fanUntil: t => `Until ${t}`, fanDaily: t => `Daily plan, until ${t}`, fanNext: t => `Starts daily at ${t}`,
    onceTitle: "Run once", onceFor: "for", start: "Start", dailyTitle: "Every day", to: "to", minutes: n => `${n} minutes`, hours: n => n === 1 ? "1 hour" : `${n} hours`, sameTime: "The start and end times are the same.",
    fanNote: "Timers keep running after you quit the app.", fanFirst: "The first time, macOS asks for your password to install the fan helper. After that it does not ask each time.", fanRemove: "Remove the fan helper", noTraining: "No training running", trainingNow: (n, c) => `${n}, ${c} cores`, auto: "Automatic", find: "Find an app", systemShort: "System", kernelShort: "Kernel", system: "System and background services", kernel: "Kernel and short-lived processes", unlisted: "Too brief to list",
    busy: (a, b) => `${a} of ${b} cores busy`, of: t => `of ${t}`, swap: s => `${s} swapped to disk`, noswap: "No swap in use",
    pressure: { 2: "Memory is getting tight", 4: "Memory is critically low" },
    gpuTop: (n, p) => `${n} uses ${p}`, gpuIdle: "Resting", gpuNone: "Not readable on this machine", gpuTotal: "Per-app use not available here",
    core: "cores", procs: n => n === 1 ? "1 process" : `${n} processes`, tabs: n => n === 1 ? "1 tab process" : `${n} tab processes`,
    workers: n => n === 1 ? "1 worker" : `${n} workers`, paused: "Paused", yielding: "Low priority", waiting: "Launching, no busy workers yet",
    ran: t => `running for ${t}`, d: "d", h: "h", m: "min", s: "s",
    each: "Each worker's share of one core", 
    full: "Workers are running at close to full speed.",
    starved: p => `Workers get ${p} of a core each because every core is taken.`,
    rival: (n, c) => `${n} is the biggest competitor at ${c} cores.`,
    slack: p => `Workers use ${p} of a core each while other cores are free, so the CPU is not what limits them.`,
    pausedTraining: "Training is paused and uses no CPU. It stays in memory and continues exactly where it stopped. Until then, do not restart the computer or close its terminal.", pauseTraining: "Pause training", resumeTraining: "Continue training", pauseTip: "Stops using CPU at once and loses nothing. It continues where it stopped.",
    giveWay: n => `Make ${n} give way`,
    yield: "Lower priority", restore: "Restore priority", pause: "Pause", resume: "Resume", quit: "Quit",
    yieldTip: "Slows this down so everything else runs faster",
    askQuit: n => `Quit ${n}?`, askQuitBody: n => `This ends ${n === 1 ? "1 process" : n + " processes"}. Unsaved work may be lost.`,
    askTraining: (n, t) => `This training has been running for ${t}. Quitting ends ${n} processes, and anything after the last checkpoint is lost.`,
    askYield: n => `Lower the priority of ${n}?`, askYieldBody: "Linux does not let a normal user raise it again. It resets when the app restarts.",
    cancel: "Cancel", failed: n => `The system did not allow that for ${n}.`, gone: n => `${n} has already quit.`,
    none: "Nothing matches.", noGpu: "This machine does not report GPU use by app.", noRead: "Could not read system usage. Trying again.",
    pcore: "Performance", ecore: "Efficiency", cores: "Cores",
  },
  vi: {
    language: "Ngôn ngữ", list: "Hiện danh sách", hideList: "Ẩn danh sách", background: "Nền", themes: { day: "Ban ngày", night: "Ban đêm" },
    legend: "Nhà càng cao càng tốn CPU\nĐất đã xây là RAM đang dùng, công viên là còn trống\nQuầng sáng là đang dùng GPU", rest: n => `${n} app khác`, free: m => `Còn trống ${m} RAM`,
    pcores: n => `${n} core hiệu năng`, ecores: n => `${n} core tiết kiệm`, allCores: n => `${n} core CPU`, oneCore: (i, p, v) => `Core ${i}, ${p ? "hiệu năng" : "tiết kiệm"}: ${v}`,
    fan: "Quạt", fanModes: { auto: "Tự động", cool: "Mát", max: "Tối đa" }, fanTips: { auto: "macOS tự quyết định", cool: "Chạy 75%, tự lên hết cỡ khi vẫn quá nóng", max: "Chạy hết cỡ, khá ồn" }, fanSpeed: "Tốc độ quạt", fanSpeedTip: "Kéo để chọn tốc độ. Khi chip quá nóng, quạt tự chạy hết cỡ.", fanHot: "Quá nóng, đang chạy hết cỡ", fanWait: "Đang giành quyền điều khiển quạt…", fanNo: "Không đổi được chế độ quạt.", fanOther: "App khác đang chỉnh", fanTimer: "Hẹn giờ", fanKept: "Giữ nguyên cả khi tắt app", fanOpen: "Tới khi thoát app", fanUntil: t => `Chạy tới ${t}`, fanDaily: t => `Theo lịch, tới ${t}`, fanNext: t => `Lịch hằng ngày từ ${t}`,
    onceTitle: "Chạy một lần", onceFor: "trong", start: "Bắt đầu", dailyTitle: "Lặp lại mỗi ngày", to: "đến", minutes: n => `${n} phút`, hours: n => `${n} giờ`, sameTime: "Giờ bắt đầu và kết thúc đang trùng nhau.",
    fanNote: "Thoát app rồi hẹn giờ vẫn chạy.", fanFirst: "Lần đầu, macOS sẽ hỏi mật khẩu để cài trợ lý chỉnh quạt. Sau đó không hỏi lại mỗi lần đổi nữa.", fanRemove: "Gỡ trợ lý chỉnh quạt", noTraining: "Không có training nào đang chạy", trainingNow: (n, c) => `${n}, ${c} core`, auto: "Tự động", find: "Tìm app", systemShort: "Hệ thống", kernelShort: "Kernel", system: "Hệ thống và dịch vụ nền", kernel: "Kernel và tiến trình chớp nhoáng", unlisted: "Chạy quá ngắn để liệt kê",
    busy: (a, b) => `${a} trên ${b} core đang bận`, of: t => `trên ${t}`, swap: s => `${s} phải đẩy ra ổ đĩa`, noswap: "Chưa phải dùng swap",
    pressure: { 2: "RAM sắp chật", 4: "RAM gần cạn" },
    gpuTop: (n, p) => `${n} dùng ${p}`, gpuIdle: "Đang nghỉ", gpuNone: "Máy này không cho đọc GPU", gpuTotal: "Không tách được theo từng app",
    core: "core", procs: n => `${n} tiến trình`, tabs: n => `${n} tiến trình tab`,
    workers: n => `${n} worker`, paused: "Đang tạm dừng", yielding: "Ưu tiên thấp", waiting: "Đang khởi động, chưa có worker nào bận",
    ran: t => `đã chạy ${t}`, d: " ngày", h: " giờ", m: " phút", s: " giây",
    each: "Mỗi worker dùng bao nhiêu của một core",
    full: "Các worker đang chạy gần hết tốc lực.",
    starved: p => `Mỗi worker chỉ được ${p} của một core vì CPU đã kín.`,
    rival: (n, c) => `${n} đang giành nhiều nhất, ${c} core.`,
    slack: p => `Mỗi worker dùng ${p} của một core dù vẫn còn core trống, nên CPU không phải chỗ nghẽn.`,
    pausedTraining: "Training đang tạm dừng, không tốn CPU. Mọi thứ vẫn nằm trong RAM và sẽ chạy tiếp từ đúng chỗ đó. Trong lúc này đừng khởi động lại máy hay đóng Terminal đang chạy nó.", pauseTraining: "Tạm dừng training", resumeTraining: "Chạy tiếp training", pauseTip: "Ngừng dùng CPU ngay và không mất gì. Bấm chạy tiếp là tiếp tục từ đúng chỗ đó.",
    giveWay: n => `Cho ${n} nhường CPU`,
    yield: "Giảm ưu tiên", restore: "Trả lại ưu tiên", pause: "Tạm dừng", resume: "Chạy tiếp", quit: "Thoát",
    yieldTip: "Cho app này chậm lại để phần còn lại chạy nhanh hơn",
    askQuit: n => `Thoát ${n}?`, askQuitBody: n => `Việc này kết thúc ${n} tiến trình. Phần chưa lưu có thể mất.`,
    askTraining: (n, t) => `Training này đã chạy ${t}. Thoát sẽ kết thúc ${n} tiến trình và mất mọi thứ sau checkpoint gần nhất.`,
    askYield: n => `Giảm ưu tiên của ${n}?`, askYieldBody: "Linux không cho người dùng thường nâng lại. Mức ưu tiên trở về bình thường khi app khởi động lại.",
    cancel: "Hủy", failed: n => `Hệ thống không cho làm việc đó với ${n}.`, gone: n => `${n} đã thoát rồi.`,
    none: "Không có app nào khớp.", noGpu: "Máy này không báo GPU theo từng app.", noRead: "Chưa đọc được số liệu hệ thống. Đang thử lại.",
    pcore: "Hiệu năng", ecore: "Tiết kiệm", cores: "Core",
  },
};
