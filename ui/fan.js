"use strict";
/* Temperature, fan speed and the mode switch. */
class Fan {
  constructor(box, say) {
    this.box = box; this.say = say; this.busy = false; this.now = null;
    this.text = el("p"); this.modes = el("div", "modes"); this.modes.setAttribute("role", "group");
    for (const m of ["auto", "cool", "max"]) { const b = el("button"); b.dataset.mode = m; b.onclick = () => this.set(m); this.modes.append(b); }
    box.append(this.text, this.modes);
  }

  async poll() {
    if (this.busy) return;
    try { this.now = await invoke("fan_read"); } catch { this.now = null; }
    this.draw();
  }

  /* The chosen mode is remembered, but only counts while the hardware agrees with it. */
  get mode() { return this.now?.manual ? localStorage.fan ?? "other" : "auto"; }

  draw() {
    const f = this.now; this.box.hidden = !f; if (!f) return;
    this.modes.setAttribute("aria-label", T.fan);
    const rpm = f.rpm.length ? Math.round(f.rpm.reduce((a, b) => a + b, 0) / f.rpm.length / 10) * 10 : 0;
    this.text.className = f.hot >= 95 ? "hot" : "";
    this.text.replaceChildren(el("b", "", f.hot == null ? T.fan : `${Math.round(f.hot)}°C`), el("span", "", this.busy ? T.fanWait : this.mode === "other" ? T.fanOther : `${rpm.toLocaleString(lang)} rpm`));
    for (const b of this.modes.children) {
      b.textContent = T.fanModes[b.dataset.mode]; b.title = T.fanTips[b.dataset.mode]; b.disabled = this.busy;
      b.setAttribute("aria-pressed", b.dataset.mode === (this.want ?? this.mode));
    }
  }

  async set(mode) {
    if (this.busy || mode === this.mode) return;
    this.busy = true; this.want = mode; this.draw();
    let error = null;
    try {
      await invoke("fan_set", { mode });
      // Newer chips take several seconds to hand the fans over, so wait for the hardware to confirm.
      for (let i = 0; i < 28; i++) {
        this.now = await invoke("fan_read");
        if (this.now?.manual === (mode !== "auto")) break;
        await new Promise(r => setTimeout(r, 500));
      }
      if (this.now?.manual === (mode !== "auto")) localStorage.fan = mode; else error = "timeout";
    } catch (e) { error = e; }
    this.busy = false; this.want = null; this.draw();
    if (error && error !== "cancelled") { console.error(error); this.say(T.fanNo); }
  }
}
