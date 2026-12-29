"use strict";
/* The aquarium. Every moving thing is a reading:
   water level = RAM, tubes and bubbles = CPU cores, light = GPU,
   creature size = memory, creature speed = CPU, halo = GPU use. */
class Tank {
  constructor(canvas, onPick) {
    this.c = canvas; this.x = canvas.getContext("2d");
    this.fish = new Map(); this.bubbles = []; this.cores = []; this.level = .5; this.levelTo = .5;
    this.gpu = 0; this.gpuTo = 0; this.metric = "cpu"; this.picked = null; this.hover = null; this.mouse = null;
    this.icons = new Map(); this.t = 0; this.last = 0;
    this.calm = matchMedia("(prefers-reduced-motion:reduce)");
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
    canvas.addEventListener("pointermove", e => { this.mouse = [e.offsetX, e.offsetY]; });
    canvas.addEventListener("pointerleave", () => { this.mouse = this.hover = null; });
    canvas.addEventListener("click", e => { this.mouse = [e.offsetX, e.offsetY]; onPick(this.at(this.mouse)?.id ?? null); });
    this.resize();
    // Drawing is most of what Reef costs, so it slows down when you are working in another window.
    const loop = now => {
      this.frame(now);
      const wait = this.calm.matches ? 1000 : document.hasFocus() || this.mouse ? 50 : 125;
      setTimeout(() => requestAnimationFrame(loop), wait - 8);
    };
    requestAnimationFrame(loop);
  }

  resize() {
    const r = this.c.parentElement.getBoundingClientRect(), d = Math.min(devicePixelRatio || 1, 1.5);
    this.w = Math.max(1, r.width); this.h = Math.max(1, r.height);
    this.c.width = this.w * d; this.c.height = this.h * d; this.d = d;
    this.sand = Math.min(64, this.h * .14);
    const g = this.x.createLinearGradient(0, 0, 0, this.h);
    g.addColorStop(0, "#3FA39C"); g.addColorStop(.5, "#217479"); g.addColorStop(1, "#12454D");
    this.water = g;
  }

  surface() { return 26 + (1 - this.level) * (this.h - this.sand - 26); }

  update(s, all, metric, picked, label) {
    const groups = all.filter(g => g.count);
    this.levelTo = s.mem_used / s.mem_total; this.gpuTo = s.gpu ?? 0; this.memTotal = s.mem_total;
    this.metric = metric; this.picked = picked; this.label = label;
    this.cores = s.cores.map((c, i) => ({ ...c, now: this.cores[i]?.now ?? 0 }));
    // The busiest creatures by each metric swim, so switching metric does not reshuffle the tank.
    const show = new Map();
    for (const [k, n] of [["cpu", 6], ["mem", 9], ["gpu", 3]])
      [...groups].sort((a, b) => b[k] - a[k]).slice(0, n).forEach(g => g[k] > 0 && show.set(g.id, g));
    for (const g of groups) if (g.id === picked || g.kind === "training") show.set(g.id, g);
    for (const [id, f] of this.fish) if (!show.has(id)) f.leaving = true;
    for (const [id, g] of show) {
      let f = this.fish.get(id);
      if (!f) {
        const left = Math.random() < .5;
        f = { id, x: left ? -60 : this.w + 60, y: this.h * (.4 + Math.random() * .4), vx: left ? 20 : -20, vy: 0, r: 0, face: left ? 1 : -1, phase: Math.random() * 9, seed: Math.random() * 100, until: 0 };
        this.fish.set(id, f);
      }
      f.leaving = false; f.g = g; f.color = colorOf(g, this.icons.get(g.icon));
      f.rTo = Math.min(Math.min(this.w, this.h) * .13, 15 + 17 * Math.sqrt(g.mem / 2 ** 30));
      if (g.kind === "training") f.rTo = 30 + 11 * Math.sqrt(Math.max(1, g.workers.length));
    }
    const top = [...show.values()].sort((a, b) => b[metric] - a[metric]).slice(0, 5).map(g => g.id);
    this.top = new Set(top);
  }

  at(p) {
    let best = null, bd = 1e9;
    for (const f of this.fish.values()) {
      const d = Math.hypot(f.x - p[0], f.y - p[1]);
      if (d < Math.max(24, f.r * 1.4) && d < bd) { bd = d; best = f; }
    }
    return best;
  }

  frame(now) {
    if (document.hidden) return;
    const dt = Math.min(.1, (now - this.last) / 1000); this.last = now; this.t += dt;
    const ease = 1 - Math.exp(-dt * 1.6);
    this.level += (this.levelTo - this.level) * ease; this.gpu += (this.gpuTo - this.gpu) * ease;
    this.move(dt, ease); this.draw();
    if (this.mouse) { this.hover = this.at(this.mouse); this.c.style.cursor = this.hover ? "pointer" : ""; }
  }

  move(dt, ease) {
    const all = [...this.fish.values()], top = this.surface(), floor = this.h - this.sand;
    for (const f of all) {
      const g = f.g, r = f.r;
      f.r += ((f.leaving ? 0 : f.rTo) - f.r) * ease;
      if (f.leaving && f.r < 2) { this.fish.delete(f.id); continue; }
      if (g.paused) { f.vx *= .9; f.vy = Math.sin(this.t + f.seed) * 2; f.y += f.vy * dt; continue; }
      const jelly = g.kind === "browser";
      const speed = (jelly ? 7 : 13) + 30 * Math.sqrt(Math.min(6, g.kind === "training" ? g.cpu / Math.max(1, g.workers.length) * 2 : g.cpu));
      if (this.t > f.until || Math.hypot(f.tx - f.x, f.ty - f.y) < 30) {
        const lo = top + r + 26, hi = Math.max(lo + 1, floor - r - (jelly ? r * 1.5 : 22));
        f.tx = r * 1.6 + Math.random() * Math.max(1, this.w - r * 3.2); f.ty = lo + Math.random() * (hi - lo);
        f.until = this.t + 6 + Math.random() * 12;
      }
      const a = Math.atan2(f.ty - f.y, f.tx - f.x);
      let ax = Math.cos(a) * speed, ay = Math.sin(a) * speed * .55;
      for (const o of all) {
        if (o === f) continue;
        const dx = f.x - o.x, dy = (f.y - o.y) * 1.2, d = Math.hypot(dx, dy) || 1, near = (r + o.r) * 1.35 + 14;
        if (d < near) { const p = (1 - d / near) * 70; ax += dx / d * p; ay += dy / d * p; }
      }
      f.vx += (ax - f.vx) * dt * 1.4; f.vy += (ay - f.vy) * dt * 1.4;
      f.x += f.vx * dt; f.y += f.vy * dt;
      const lo = top + r * .9 + 14, hi = Math.max(lo, floor - r * (jelly ? 1.7 : .9));
      f.y = Math.min(hi, Math.max(lo, f.y));
      if (Math.abs(f.vx) > 3) f.face += ((f.vx > 0 ? 1 : -1) - f.face) * Math.min(1, dt * 5);
      f.phase += dt * (2 + speed * .11);
    }
    this.cores.forEach((c, i) => {
      c.now += (c.load - c.now) * ease;
      if (!this.calm.matches && Math.random() < c.now * dt * .9) {
        const p = this.tube(i);
        this.bubbles.push({ x: p.x + p.w / 2, y: p.y, r: 1.5 + Math.random() * 3.2, s: Math.random() * 6 });
      }
    });
    this.bubbles = this.bubbles.filter(b => { b.y -= (28 + b.r * 9) * dt; return b.y > top + 4; });
  }

  tube(i) {
    const n = this.cores.length, perf = this.cores.filter(c => c.performance).length;
    const split = perf < n ? 26 : 0, room = Math.min(this.w - 40, n * 52 + split), step = (room - split) / n;
    const w = Math.max(2, Math.min(20, step * .62)), x0 = (this.w - room) / 2;
    const full = Math.min(110, this.h * .18);
    const x = x0 + i * step + (i >= perf ? split : 0) + (step - w) / 2;
    const h = 7 + this.cores[i].now * full;
    return { x, w, y: this.h - this.sand + 6 - h, full, step };
  }

  draw() {
    const x = this.x, { w, h, t } = this, top = this.surface();
    x.setTransform(this.d, 0, 0, this.d, 0, 0);
    x.fillStyle = "#F3EAD8"; x.fillRect(0, 0, w, h);
    const wave = (off, amp, y) => {
      x.beginPath(); x.moveTo(0, h);
      for (let i = 0; i <= w + 16; i += 16) x.lineTo(i, y + Math.sin(i * .021 + t * .8 + off) * amp + Math.sin(i * .009 - t * .5 + off) * amp);
      x.lineTo(w, h); x.closePath();
    };
    x.fillStyle = "#9CCBC0"; wave(2, 3.2, top - 5); x.fill();
    x.save(); wave(0, 2.6, top); x.clip();
    x.fillStyle = this.water; x.fillRect(0, 0, w, h);

    if (this.gpu > .01) {
      x.globalAlpha = Math.min(.55, .08 + this.gpu * .5);
      const g = x.createLinearGradient(0, top, 0, h); g.addColorStop(0, "#FFF0B8"); g.addColorStop(1, "#FFF0B800"); x.fillStyle = g;
      for (let i = 0; i < 5; i++) {
        const a = w * (.08 + i * .2) + Math.sin(t * .22 + i * 2) * 26, b = 26 + 18 * Math.sin(i * 3.1);
        x.beginPath(); x.moveTo(a, top - 8); x.lineTo(a + b + 16, top - 8); x.lineTo(a + b + 130, h); x.lineTo(a + 20, h); x.fill();
      }
      x.globalAlpha = 1;
    }
    // Distant ridges give the water some depth.
    x.fillStyle = "#1A5D64"; this.ridge(this.h - this.sand - 26, 30, 0);
    x.fillStyle = "#164F57"; this.ridge(this.h - this.sand - 4, 22, 3);

    this.cores.forEach((c, i) => {
      const p = this.tube(i);
      x.fillStyle = "#0E3A42"; pill(x, p.x, h - this.sand - p.full, p.w, p.full + 20); x.globalAlpha = .45; x.fill(); x.globalAlpha = 1;
      x.fillStyle = c.performance ? "#E8603C" : "#E9A820"; pill(x, p.x, p.y, p.w, h - p.y); x.fill();
      x.fillStyle = "#17282B55"; x.beginPath(); x.ellipse(p.x + p.w / 2, p.y + p.w * .32, p.w * .3, p.w * .15, 0, 0, 7); x.fill();
    });
    x.strokeStyle = "#D8F0E6"; x.lineWidth = 1.2; x.globalAlpha = .75;
    for (const b of this.bubbles) { x.beginPath(); x.arc(b.x + Math.sin(b.y * .05 + b.s) * 4, b.y, b.r, 0, 7); x.stroke(); }
    x.globalAlpha = 1;

    const order = [...this.fish.values()].sort((a, b) => a.r - b.r);
    for (const f of order) this.creature(f);
    x.restore();

    x.fillStyle = "#DDBD86"; x.beginPath(); x.moveTo(0, h); const s = h - this.sand + 12;
    for (let i = 0; i <= w + 20; i += 20) x.lineTo(i, s + Math.sin(i * .012 + 1) * 5); x.lineTo(w, h); x.fill();
    this.legend();
    for (const f of order) if (this.top?.has(f.id) || f === this.hover || f.id === this.picked) this.tag(f);
    this.scale(top);
  }

  ridge(y, a, o) {
    const x = this.x; x.beginPath(); x.moveTo(0, this.h);
    for (let i = 0; i <= this.w + 24; i += 24) x.lineTo(i, y - Math.sin(i * .008 + o) * a - Math.sin(i * .021 + o * 2) * a * .4);
    x.lineTo(this.w, this.h); x.fill();
  }

  legend() {
    const x = this.x, n = this.cores.length; if (!n) return;
    const perf = this.cores.filter(c => c.performance).length;
    x.font = "600 12px system-ui"; x.fillStyle = "#4A3A1C"; x.textAlign = "center"; x.textBaseline = "alphabetic";
    const mid = (a, b) => { const p = this.tube(a), q = this.tube(b); return (p.x + q.x + q.w) / 2; };
    const y = this.h - 14;
    if (perf < n && perf > 0) {
      const e = mid(perf, n - 1);
      x.fillText(`${perf} ${this.label.p}`, Math.min(mid(0, perf - 1), e - 90), y); x.fillText(`${n - perf} ${this.label.e}`, e, y);
    } else x.fillText(`${n} ${this.label.c}`, mid(0, n - 1), y);
  }

  scale(top) {
    // Ruler on the glass: how much RAM the water level stands for.
    const x = this.x, base = this.h - this.sand, gb = this.memTotal / 2 ** 30, y = v => 26 + (1 - v) * (base - 26);
    x.font = "600 12px system-ui"; x.textAlign = "right"; x.textBaseline = "middle"; x.lineWidth = 1.5;
    for (const v of [.25, .5, .75, 1]) {
      const under = y(v) > top + 6; x.strokeStyle = x.fillStyle = under ? "#E8F4EC" : "#56625F";
      x.beginPath(); x.moveTo(this.w - 10, y(v)); x.lineTo(this.w, y(v)); x.stroke();
      x.fillText(`${Math.round(gb * v)} GB`, this.w - 15, y(v));
    }
  }

  tag(f) {
    const x = this.x, on = f === this.hover || f.id === this.picked, name = this.label.name(f.g), val = this.label.value(f.g);
    const y = Math.min(this.h - 24, f.y + f.r * (f.g.kind === "browser" ? .42 : f.g.kind === "training" ? 1.25 : .95) + 9);
    x.textBaseline = "middle"; x.textAlign = "left";
    x.font = "600 12.5px system-ui"; const short = name.length > 26 ? name.slice(0, 25) + "…" : name;
    const a = x.measureText(short).width, b = x.measureText(val).width, W = a + b + 24;
    const X = Math.max(6, Math.min(this.w - W - 6, f.x - W / 2));
    x.fillStyle = on ? "#17282B" : "#FBF6EBEE"; x.beginPath(); x.roundRect(X, y, W, 21, 6); x.fill();
    x.fillStyle = on ? "#FBF6EB" : "#17282B"; x.fillText(short, X + 8, y + 11);
    x.fillStyle = on ? "#F2C66A" : "#1B656B"; x.fillText(val, X + 16 + a, y + 11);
  }

  creature(f) {
    const x = this.x, { g, r } = f;
    x.save(); x.translate(f.x, f.y);
    if (g.gpu > .02) {
      const R = r * 2.1, a = Math.min(.75, .2 + g.gpu * .6), h = x.createRadialGradient(0, 0, r * .5, 0, 0, R);
      h.addColorStop(0, `rgba(255,226,130,${a})`); h.addColorStop(1, "rgba(255,226,130,0)");
      x.fillStyle = h; x.fillRect(-R, -R, R * 2, R * 2);
    }
    if (g.paused) x.globalAlpha = .5; else if (g.yielding) x.globalAlpha = .75;
    if (g.kind === "training") this.school(f);
    else if (g.kind === "browser") this.jelly(f);
    else {
      x.save(); x.scale(turn(f.face), 1); x.rotate(Math.max(-.3, Math.min(.3, f.vy / 90)));
      fishBody(x, r, f.color, Math.sin(f.phase)); x.restore();
      this.badge(f, r * .05 * f.face, 0, r * .86);
    }
    if (f.id === this.picked) { x.globalAlpha = 1; x.strokeStyle = "#FBF6EB"; x.lineWidth = 2; x.setLineDash([5, 5]); x.beginPath(); x.arc(0, 0, r * 1.5, 0, 7); x.stroke(); }
    x.restore();
  }

  badge(f, cx, cy, s) {
    const img = this.icons.get(f.g.icon), x = this.x;
    if (img?.width) x.drawImage(img, cx - s / 2, cy - s / 2, s, s);
    else if (s > 13) {
      x.fillStyle = "#17282B"; x.font = `800 ${s * .62}px system-ui`; x.textAlign = "center"; x.textBaseline = "middle";
      x.fillText(this.label.name(f.g)[0].toUpperCase(), cx, cy + 1);
    }
  }

  /* One small fish per busy worker; each beats its tail at its own CPU rate. */
  school(f) {
    const x = this.x, ws = f.g.workers.length ? f.g.workers.slice(0, 40) : [0], n = ws.length;
    f.tails ??= [];
    ws.forEach((c, i) => {
      f.tails[i] = (f.tails[i] ?? i) + (f.g.paused ? 0 : .06 + c * .34);
      const a = i * 2.39996, d = Math.sqrt((i + .5) / n) * f.r * 1.25, k = this.t * .5 + i;
      x.save();
      x.translate(Math.cos(a) * d * 1.5 + Math.sin(k) * 4, Math.sin(a) * d * .85 + Math.cos(k * 1.3) * 4);
      x.scale(turn(f.face), 1); x.rotate(Math.max(-.3, Math.min(.3, f.vy / 90)));
      fishBody(x, 11 + Math.min(1, c) * 7, i % 3 ? "#E8603C" : "#F0A03A", Math.sin(f.tails[i])); x.restore();
    });
  }

  /* One tentacle per tab process. */
  jelly(f) {
    const x = this.x, r = f.r, n = Math.min(40, Math.max(4, f.g.tabs)), beat = Math.sin(f.phase * .55), W = r * (1.05 + beat * .05), H = r * (.98 - beat * .06);
    x.lineCap = "round"; x.lineWidth = Math.max(1.3, Math.min(3, r * .9 / n)); x.strokeStyle = "#F6CFC6"; x.beginPath();
    for (let i = 0; i < n; i++) {
      const p = n === 1 ? .5 : i / (n - 1), a = (p - .5) * W * 1.6, L = r * (1 + .55 * Math.abs(Math.sin(i * 2.7))), s = Math.sin(f.phase * .5 + i * .6) * r * .13;
      x.moveTo(a, r * .1); x.bezierCurveTo(a + s, L * .4, a - s, L * .7, a * 1.05 + s, L * 1.05);
    }
    x.stroke();
    x.fillStyle = "#E98F86"; x.beginPath(); x.moveTo(-W, r * .16); x.bezierCurveTo(-W, -H * 1.25, W, -H * 1.25, W, r * .16);
    for (let i = 5; i > 0; i--) { const a = -W + (i - 1) * W * .4; x.quadraticCurveTo(a + W * .2, r * .36, a, r * .16); }
    x.fill();
    x.fillStyle = "#F7C9BD"; x.beginPath(); x.ellipse(-W * .42, -H * .42, W * .13, H * .22, .6, 0, 7); x.fill();
    this.badge(f, 0, -r * .3, r * .74);
  }
}

// Mid-turn a flat fish would vanish edge-on, so keep some width.
function turn(v) { return (v < 0 ? -1 : 1) * Math.max(.4, Math.abs(v)); }

function pill(x, a, b, w, h) { x.beginPath(); x.roundRect(a, b, w, h, [w / 2, w / 2, 0, 0]); }

function fishBody(x, r, color, wag) {
  const dark = shade(color, .74);
  x.fillStyle = dark; x.beginPath(); x.moveTo(-r * .8, 0);
  const k = 1 - .3 * Math.abs(wag);
  x.quadraticCurveTo(-r * 1.2, -r * .2, -r * (1.1 + .6 * k), -r * .62 + wag * r * .12);
  x.quadraticCurveTo(-r * 1.35, wag * r * .12, -r * (1.1 + .6 * k), r * .62 + wag * r * .12);
  x.quadraticCurveTo(-r * 1.2, r * .2, -r * .8, 0); x.fill();
  x.beginPath(); x.moveTo(-r * .45, -r * .6); x.quadraticCurveTo(-r * .1, -r * 1.12, r * .4, -r * .6); x.fill();
  x.fillStyle = color; x.beginPath(); x.moveTo(-r * 1.05, 0);
  x.bezierCurveTo(-r * .55, -r * .98, r * .75, -r * 1.02, r * 1.12, 0); x.bezierCurveTo(r * .75, r * 1.02, -r * .55, r * .98, -r * 1.05, 0); x.fill();
  x.fillStyle = "#FBF6EB"; x.beginPath(); x.arc(r * .74, -r * .16, r * .15, 0, 7); x.fill();
  x.fillStyle = "#17282B"; x.beginPath(); x.arc(r * .78, -r * .16, r * .085, 0, 7); x.fill();
}

const PALETTE = ["#E9A820", "#E98F86", "#8FC3A3", "#D9C7A0", "#7FB4C9", "#D98A4B"];
const shades = new Map();
function shade(hex, k) {
  const key = hex + k; let v = shades.get(key);
  if (!v) { const n = parseInt(hex.slice(1), 16); v = `rgb(${(n >> 16) * k | 0},${(n >> 8 & 255) * k | 0},${(n & 255) * k | 0})`; shades.set(key, v); }
  return v;
}
/* A fish takes its hue from its app icon, or a steady palette colour when the icon is grey. */
function colorOf(g, img) {
  if (g.kind === "system") return "#A9B8B0";
  if (img?.width) {
    if (img.hue === undefined) {
      const c = document.createElement("canvas"); c.width = c.height = 16;
      const x = c.getContext("2d"); x.drawImage(img, 0, 0, 16, 16);
      const d = x.getImageData(0, 0, 16, 16).data; let sx = 0, sy = 0, sum = 0;
      for (let i = 0; i < d.length; i += 4) {
        const [r, gg, b, a] = d.subarray(i, i + 4), M = Math.max(r, gg, b), m = Math.min(r, gg, b), k = M - m;
        if (a < 128 || k < 40) continue;
        const H = (M === r ? (gg - b) / k : M === gg ? 2 + (b - r) / k : 4 + (r - gg) / k) * Math.PI / 3;
        sx += Math.cos(H) * k; sy += Math.sin(H) * k; sum += k;
      }
      img.hue = sum > 2500 ? toHex((Math.atan2(sy, sx) * 180 / Math.PI + 360) % 360, .55, .68) : null;
    }
    if (img.hue) return img.hue;
  }
  let h = 0; for (const c of g.id) h = h * 31 + c.charCodeAt(0) >>> 0;
  return PALETTE[h % PALETTE.length];
}
function toHex(h, s, l) {
  const a = s * Math.min(l, 1 - l), f = n => { const k = (n + h / 30) % 12; return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, "0"); };
  return "#" + f(0) + f(8) + f(4);
}
