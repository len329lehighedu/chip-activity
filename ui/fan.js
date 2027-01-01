"use strict";
/* Temperature, fan speed, the mode switch, the speed slider, and the timer. */
const SPEEDS = ["max", "90%", "cool", "60%", "50%", "40%"], modeName = m => T.fanModes[m] ?? m;
class Fan {
  constructor(box, say) {
    this.box = box; this.say = say; this.busy = false; this.now = null; this.service = null;
    this.modes = el("div", "modes"); this.modes.setAttribute("role", "group");
    for (const m of ["auto", "cool", "max"]) { const b = el("button"); b.dataset.mode = m; b.onclick = () => this.change({ do: "set", mode: m, minutes: null, keep: true }, m); this.modes.append(b); }
    this.slide = el("input"); this.slide.type = "range"; this.slide.max = 100; this.picked = el("output"); this.drag = false;
    this.slide.oninput = () => { this.drag = true; this.label(); };
    this.slide.onchange = async () => { const m = `${this.slide.value}%`; await this.change({ do: "set", mode: m, minutes: null, keep: true }, m); };
    this.slide.onpointerup = () => setTimeout(() => { this.drag = false; }); // released where it started: no change event
    this.speed = el("div", "speed"); this.speed.append(this.slide, this.picked);
    this.text = el("p"); this.plan = el("button", "plan"); this.plan.setAttribute("aria-expanded", false); this.plan.onclick = () => this.toggle();
    this.sheet = this.build(); this.sheet.hidden = true;
    box.append(this.text, this.modes, this.speed, this.plan, this.sheet);
    addEventListener("keydown", e => { if (e.key === "Escape") this.toggle(false); });
    addEventListener("pointerdown", e => { if (!this.box.contains(e.target)) this.toggle(false); });
  }

  build() {
    const s = el("div", "sheet"), pick = (list, cls) => { const e = el("select", cls); for (const v of list) { const o = el("option"); o.value = v; e.append(o); } return e; }, time = v => { const i = el("input"); i.type = "time"; i.value = v; return i; };
    this.f = { onceTitle: el("h4"), onceMode: pick(SPEEDS), onceFor: el("span"), once: pick([15, 30, 60, 120, 240, 480]), go: el("button", "go"), daily: el("input"), dailyTitle: el("span"), from: time("22:00"), to: time("07:00"), sep: el("span"), dailyMode: pick(SPEEDS), note: el("p", "note"), remove: el("button", "link") };
    const f = this.f; f.once.value = 60; f.dailyMode.value = "cool"; f.daily.type = "checkbox";
    f.go.onclick = async () => { if (await this.change({ do: "set", mode: f.onceMode.value, minutes: +f.once.value }, f.onceMode.value)) this.toggle(false); };
    for (const e of [f.daily, f.from, f.to, f.dailyMode]) e.onchange = () => this.saveDaily();
    f.remove.onclick = async () => { try { await invoke("fan_remove"); this.service = null; this.toggle(false); } catch (e) { if (e !== "cancelled") this.say(T.fanNo); } this.poll(); };
    const row = (...x) => { const r = el("div", "line"); r.append(...x); return r; }, title = el("label", "check"); title.append(f.daily, f.dailyTitle);
    s.append(f.onceTitle, row(f.onceMode, f.onceFor, f.once, f.go), title, row(f.from, f.sep, f.to, f.dailyMode), f.note, f.remove);
    return s;
  }

  toggle(open = this.sheet.hidden) {
    this.sheet.hidden = !open; this.plan.setAttribute("aria-expanded", open);
    if (open) this.fill();
  }

  fill() {
    const p = this.service?.schedule, f = this.f, hm = m => `${String(m / 60 | 0).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`; if (!p) { f.daily.checked = false; return; }
    f.daily.checked = p.on; f.from.value = hm(p.from); f.to.value = hm(p.to); f.dailyMode.value = p.mode;
  }

  async saveDaily() {
    const f = this.f, min = v => { const [h, m] = v.split(":").map(Number); return h * 60 + m; };
    if (!f.from.value || !f.to.value || !f.daily.checked && !this.service?.schedule) return;
    if (f.from.value === f.to.value) { this.say(T.sameTime); return; }
    await this.change({ do: "schedule", schedule: { on: f.daily.checked, from: min(f.from.value), to: min(f.to.value), mode: f.dailyMode.value } });
    this.fill();
  }

  async poll() {
    if (this.busy) return;
    try { this.now = await invoke("fan_read"); this.service = this.now ? await invoke("fan_ask", { request: { do: "status" } }) : null; } catch { this.now = null; }
    this.draw();
  }

  /* What the hardware is really doing: another app may be in control. */
  get mode() { return this.service && this.service.mode !== "auto" && !this.service.failed ? this.service.mode : this.now?.manual ? "other" : "auto"; }

  status() {
    const s = this.service; if (this.busy) return T.fanWait; if (this.mode === "other") return T.fanOther; if (s?.failed) return T.fanNo;
    if (this.mode !== "auto") {
      if (s.hot) return T.fanHot;
      if (s.by === "schedule") return T.fanDaily(this.clock(s.until));
      return s.until ? T.fanUntil(this.clock(s.until)) : s.by === "base" ? T.fanKept : T.fanOpen;
    }
    return s?.schedule?.on ? T.fanNext(this.clock(null, s.schedule.from)) : T.fanTimer;
  }
  clock(t, minutes) { const d = t ? new Date(t * 1000) : new Date(2000, 0, 1, minutes / 60 | 0, minutes % 60); return d.toLocaleTimeString(lang, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }); }

  /* The slider follows the chosen speed, or the real one while macOS decides. */
  label() {
    const v = this.slide.value, rpm = Math.round(this.now.rpm_max * v / 1000) * 10;
    this.picked.textContent = `${v}%`; this.slide.style.setProperty("--at", `${(v - this.slide.min) / (100 - this.slide.min) * 100}%`);
    this.slide.setAttribute("aria-valuetext", `${v}%, ${rpm.toLocaleString(lang)} rpm`);
  }

  draw() {
    const f = this.now, q = this.f; this.box.hidden = !f; if (!f) return;
    this.modes.setAttribute("aria-label", T.fan);
    const rpm = f.rpm.length ? Math.round(f.rpm.reduce((a, b) => a + b, 0) / f.rpm.length / 10) * 10 : 0;
    this.text.className = f.hot >= 95 ? "hot" : "";
    this.text.replaceChildren(el("b", "", f.hot == null ? T.fan : `${Math.round(f.hot)}°C`), el("span", "", `${rpm.toLocaleString(lang)} rpm`));
    for (const b of this.modes.children) {
      b.textContent = T.fanModes[b.dataset.mode]; b.title = T.fanTips[b.dataset.mode]; b.disabled = this.busy;
      b.setAttribute("aria-pressed", b.dataset.mode === (this.want ?? this.mode));
    }
    const m = this.want ?? this.mode, real = f.rpm_max ? rpm / f.rpm_max * 100 : 0;
    this.slide.min = Math.ceil(f.least * 100); this.slide.disabled = this.busy; this.slide.setAttribute("aria-label", T.fanSpeed); this.speed.title = T.fanSpeedTip;
    this.speed.hidden = f.least > .95; // a fan with a single speed has nothing to drag
    if (!this.drag) this.slide.value = m === "max" ? 100 : m === "cool" ? 75 : m.endsWith("%") ? parseInt(m) : Math.round(real);
    this.speed.classList.toggle("on", this.drag || m.endsWith("%")); this.label();
    this.plan.textContent = this.status(); this.plan.title = T.fanTimer;
    q.onceTitle.textContent = T.onceTitle; q.onceFor.textContent = T.onceFor; q.go.textContent = T.start; q.dailyTitle.textContent = T.dailyTitle; q.sep.textContent = T.to;
    for (const e of [q.onceMode, q.dailyMode]) for (const o of e.options) o.textContent = modeName(o.value);
    for (const o of q.once.options) o.textContent = o.value < 60 ? T.minutes(o.value) : T.hours(o.value / 60);
    q.note.textContent = this.service ? T.fanNote : T.fanFirst; q.remove.textContent = T.fanRemove; q.remove.hidden = !this.service; q.go.disabled = this.busy;
  }

  async change(request, mode) {
    if (this.busy) return false;
    this.busy = true; this.want = mode; this.drag = false; this.draw(); let error = null;
    try {
      this.service = await invoke("fan_ask", { request });
      // Newer chips take several seconds to hand the fans over, so wait for the hardware to agree.
      for (let i = 0; i < 30 && !error; i++) {
        this.now = await invoke("fan_read"); this.service = await invoke("fan_ask", { request: { do: "status" } });
        if (this.service?.failed) error = "failed"; else if (this.now?.manual === (this.service?.mode !== "auto")) break;
        await new Promise(r => setTimeout(r, 500));
      }
    } catch (e) { error = e; }
    this.busy = false; this.want = null; this.draw();
    if (error && error !== "cancelled") { console.error(error); this.say(T.fanNo); }
    return !error;
  }
}
