"use strict";
/* The city. Everything that is built or moves is a reading:
   built land = RAM in use, parks = free RAM, height and lit windows = CPU, glow = GPU,
   chimneys = training workers, tanks on the quay and traffic = CPU cores, wind turbines = fans. */

const TAU = Math.PI * 2, COLS = 8, ROWS = 6, LAND = COLS * ROWS, BACK = .3, QUAY = 1, SHOWN = 10;
const clamp = (v, a = 0, b = 1) => v < a ? a : v > b ? b : v, lerp = (a, b, k) => a + (b - a) * k;
const hex = h => { const n = parseInt(h.slice(1), 16); return [n >> 16, n >> 8 & 255, n & 255]; };
const mix = (a, b, k) => a.map((v, i) => lerp(v, b[i], k));
const css = (a, o) => o == null ? `rgb(${a.map(v => v | 0)})` : `rgba(${a.map(v => v | 0)},${o})`;
const seeded = seed => () => (seed = seed * 16807 % 2147483647) / 2147483647;
const HASH = Float32Array.from({ length: 4096 }, seeded(7));
const hashOf = s => { let h = 7; for (const c of s) h = h * 31 + c.charCodeAt(0) >>> 0; return h; };

/* left, right, top: light on the three visible faces, as [ambient colour, share of the app's own colour] */
const THEMES = {
  day: {
    sky: ["#7DBBE0", "#A9D5EA", "#DDEFF1"], cloud: [255, 255, 255], cloudShade: [168, 200, 216], stars: 0,
    left: [[52, 72, 92], .62], right: [[150, 158, 160], .72], top: [[255, 255, 250], .52], edge: [255, 255, 255], window: [255, 246, 196], far: [190, 216, 226], pale: [250, 248, 240], deep: [66, 78, 98],
    quay: "#C9D3D2", quayIn: "#B7C3C3", wallL: "#7F9094", wallR: "#A3B1B1", earthL: "#6B5744", earthR: "#8B7258", road: "#59656B", line: "rgba(255,255,255,.5)", rim: "#F4F8F6",
    grass: ["#5FA85F", "#6CB469", "#A7CF8B"], water: "#6FB7D6", path: "#E3D5B4", trees: [["#3E8B52", "#6DBB69"], ["#2F7A5B", "#55A377"], ["#D98A9A", "#F6B9C1"], ["#7FA63C", "#B4D25D"]],
    glow: [0, 214, 214], add: false, lamp: 0, glass: "#8CA0A6", ink: "#12303A", mast: "#F7FAF9", smoke: [250, 250, 250], sign: .5, shadow: .24,
  },
  night: {
    sky: ["#0A1014", "#101B20", "#1B2C31"], cloud: [58, 80, 86], cloudShade: [20, 31, 36], stars: 90,
    left: [[8, 16, 20], .42], right: [[20, 32, 38], .66], top: [[70, 92, 98], .74], edge: [214, 232, 228], window: [255, 216, 128], far: [18, 28, 33], pale: [226, 236, 232], deep: [20, 32, 38],
    quay: "#33454B", quayIn: "#2A3A40", wallL: "#1C292E", wallR: "#26363C", earthL: "#151E22", earthR: "#1D292D", road: "#1A2529", line: "rgba(230,240,230,.2)", rim: "#7F989B",
    grass: ["#274B3A", "#2D5541", "#3F6B50"], water: "#2F5364", path: "#5B6A5D", trees: [["#1F4A3A", "#347050"], ["#1B4038", "#2D6350"], ["#5B3A48", "#8C5868"], ["#38552F", "#5C7E44"]],
    glow: [70, 240, 220], add: true, lamp: .6, glass: "#3F545A", ink: "#E9F1EE", mast: "#C9D8D6", smoke: [150, 170, 172], sign: .35, shadow: .5,
  },
  plan: {
    sky: ["#1F5D91", "#1F5D91", "#1F5D91"], cloud: null, stars: 0, grid: "rgba(255,255,255,.13)",
    left: [[20, 62, 100], .5], right: [[70, 120, 160], .62], top: [[240, 248, 252], .5], edge: [255, 255, 255], window: [255, 255, 255], far: [31, 93, 145], pale: [240, 248, 252], deep: [24, 66, 106],
    quay: "#2C6EA5", quayIn: "#28679C", wallL: "#174A76", wallR: "#1C5484", earthL: "#174A76", earthR: "#1C5484", road: "#1A4F7E", line: "rgba(255,255,255,.42)", rim: "#FFFFFF",
    grass: ["#3A7FB5", "#4288BE", "#9CC9E6"], water: "#8CC4E8", path: "#BFE0F3", trees: [["#5B9CCB", "#A9D3EC"], ["#4B8FC1", "#93C5E4"], ["#5B9CCB", "#C4E2F3"], ["#4B8FC1", "#A9D3EC"]],
    glow: [120, 255, 240], add: true, lamp: 0, glass: "#6BA3CC", ink: "#FFFFFF", mast: "#FFFFFF", smoke: [230, 243, 251], sign: .4, shadow: .3,
  },
};

const CUTS = [
  [[.14, .14, .5, .86], [.56, .14, .86, .48], [.56, .54, .86, .86]],
  [[.14, .14, .48, .48], [.54, .14, .86, .48], [.14, .54, .48, .86], [.54, .54, .86, .86]],
  [[.14, .14, .86, .46], [.14, .54, .46, .86], [.54, .54, .86, .86]],
];
const STYLES = [["step", "tower", "slab"], ["crate"], ["dome", "slab", "slab"], ["green"], ["slab", "step", "slab"], ["gable", "slab"]];
const CHIMNEYS = [[.78, .2], [.24, .8], [.7, .8], [.8, .5], [.48, .82], [.87, .84]];

class City {
  constructor(root, onPick) {
    this.root = root; this.cv = $("canvas", root); this.x = this.cv.getContext("2d");
    this.bg = document.createElement("canvas"); this.mid = document.createElement("canvas");
    this.icons = new Map(); this.apps = []; this.known = new Map(); this.plots = []; this.at = {}; this.signs = []; this.tanks = []; this.cars = [];
    this.W = this.H = 0; this.rpm = 0; this.rpmNow = 0; this.spin = 0; this.t = 0; this.last = 0; this.midAt = 0; this.planAt = -1e9; this.serial = 0;
    this.picked = null; this.hover = null; this.onPick = onPick; this.pals = new Map(); this.drift = 0;
    this.calm = matchMedia("(prefers-reduced-motion:reduce)").matches;
    this.theme("day");
    const at = e => { const r = this.cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    this.cv.addEventListener("pointermove", e => { this.mouse = at(e); });
    this.cv.addEventListener("pointerleave", () => { this.mouse = null; this.setHover(null); });
    this.cv.addEventListener("click", e => { const o = this.pick(...at(e)); onPick(o?.id && o.id !== this.picked ? o.id : null); });
    new ResizeObserver(() => this.layout()).observe(root);
    // Drawing is most of what Coropolis costs, so it slows down when you are working in another window.
    const loop = now => { setTimeout(() => requestAnimationFrame(loop), this.calm ? 400 : document.hasFocus() ? 42 : 117); this.frame(now); };
    requestAnimationFrame(loop);
  }

  theme(name) { this.th = THEMES[name] ?? THEMES.day; this.pals.clear(); if (this.W) this.layout(); }

  // MARK: data

  update(s, label) {
    this.label = label;
    this.share = s.mem_used / s.mem_total;
    const n = s.cores.length;
    this.cores = s.cores.map((c, i) => ({ ...c, now: this.cores?.[i]?.now ?? 0 }));
    if (this.tanks.length !== n) this.placeTanks();
    if (!this.W) this.layout();
    const live = new Map(s.groups.filter(g => g.count).map(g => [g.id, g]));
    for (const g of live.values()) { const a = this.known.get(g.id); if (a) a.g = g; }
    for (const id of this.known.keys()) if (!live.has(id)) this.known.delete(id);
    if (this.stale(live)) this.replan(live);
    const rest = this.apps.find(a => a.id === "rest");
    if (rest) rest.g = this.sumRest(live);
    for (const a of this.apps) { a.cpu = a.g.paused ? 0 : a.g.cpu; a.paused = a.g.paused; this.colour(a); }
    if (label.text !== this.labelText) { this.labelText = label.text; if (this.W) { this.signLayout(); this.backdrop(); } }
    // Signs stay put unless a district has outgrown them.
    if (this.signs.some(g => Math.abs(this.tall(g.a.cpu) - this.tall(g.cpu)) > 70 * this.s) && performance.now() - this.signsAt > 5000) this.signLayout();
    if (!this.t && this.W) this.frame(performance.now()); // do not wait for the first animation frame
  }

  sumRest(live) {
    const inCity = new Set(this.apps.map(a => a.id)), g = { id: "rest", kind: "rest", cpu: 0, mem: 0, gpu: 0, count: 0, apps: 0, workers: [], controllable: false };
    for (const o of live.values()) if (!inCity.has(o.id)) { g.cpu += o.cpu; g.mem += o.mem; g.gpu += o.gpu; g.count += o.count; g.apps++; }
    return g;
  }

  /* Biggest by memory, plus whatever is busy, so both kinds of heavy app get land. */
  chosen(live) {
    const all = [...live.values()], score = g => g.mem / 2 ** 30 + g.cpu * 1.5 + (this.known.has(g.id) ? .35 : 0);
    const must = all.filter(g => g.kind === "training" || g.id === this.picked), rest = all.filter(g => !must.includes(g)).sort((a, b) => score(b) - score(a));
    return [...must, ...rest].slice(0, SHOWN);
  }

  /* Land in proportion to memory. Everyone gets at least one plot, and the total matches RAM in use. */
  share48(list, live) {
    const mem = list.map(g => g.mem), ids = new Set(list.map(g => g.id)), others = [...live.values()].reduce((a, g) => a + (ids.has(g.id) ? 0 : g.mem), 0);
    if (others) mem.push(others);
    const built = clamp(Math.round(this.share * LAND), mem.length, LAND), sum = mem.reduce((a, b) => a + b, 0) || 1;
    const want = mem.map(m => m / sum * built), lots = want.map(w => Math.max(1, Math.floor(w)));
    let left = built - lots.reduce((a, b) => a + b, 0);
    while (left) { let k = 0, best = -1e9; want.forEach((w, i) => { const d = left > 0 ? w - lots[i] : lots[i] > 1 ? lots[i] - w : -1e8; if (d > best) { best = d; k = i; } }); lots[k] += Math.sign(left); left -= Math.sign(left); }
    return { lots, others };
  }

  stale(live) {
    if (!this.apps.length) return true;
    if (this.apps.some(a => a.id !== "rest" && !live.has(a.id))) return true;
    const list = this.chosen(live), now = new Set(this.apps.map(a => a.id));
    if (this.picked && live.has(this.picked) && !now.has(this.picked)) return true;
    const age = performance.now() - this.planAt;
    // The first reading has no CPU figures yet, so workers show up a moment later.
    if (age > 3000 && this.apps.some(a => a.g.kind === "training" && !a.g.paused && Math.abs(a.g.workers.length - a.workerCount) > 1)) return true;
    if (age < 20000) return false;
    // Rebuilding is distracting, so small shifts in memory are left alone.
    if (list.some(g => !now.has(g.id))) return true;
    const { lots } = this.share48(list, live);
    return list.reduce((d, g, i) => d + Math.abs(lots[i] - this.known.get(g.id).lots), 0) >= 5;
  }

  replan(live) {
    this.planAt = performance.now();
    const list = this.chosen(live), old = new Map(this.apps.map((a, i) => [a.id, i])), { lots, others } = this.share48(list, live);
    const rank = g => g.kind === "training" ? -1 : g.kind === "system" ? 98 : old.get(g.id) ?? 50;
    const apps = list.map((g, i) => {
      const a = this.known.get(g.id) ?? { id: g.id, uid: this.serial++, off: 0, dim: 0, c: 0, z: 0 };
      this.known.set(g.id, a); return Object.assign(a, { g, lots: lots[i] });
    }).sort((a, b) => rank(a.g) - rank(b.g) || b.g.mem - a.g.mem);
    if (others) apps.push({ id: "rest", uid: this.serial++, off: 0, dim: 0, c: 0, z: 0, lots: lots.at(-1) });
    this.apps = apps;
    if (others) apps.at(-1).g = this.sumRest(live);
    for (const id of [...this.known.keys()]) if (!apps.some(a => a.id === id)) this.known.delete(id);
    apps.forEach(a => { this.colour(a); a.plots = []; });

    const owners = apps.flatMap(a => Array(a.lots).fill(a)); this.plots = []; let n = 0;
    for (let b = 0; b < ROWS / 2; b++) for (let i = 0; i < COLS; i++) for (let j = 0; j < 2; j++) {
      const p = { c: b % 2 ? COLS - 1 - i : i, r: b * 2 + ((i + b) % 2 ? 1 - j : j), a: owners[n++] ?? null, b: [] };
      if (p.a) { p.n = p.a.plots.length; p.a.plots.push(p); } this.plots.push(p);
    }
    this.at = Object.fromEntries(this.plots.map(p => [p.c + "," + p.r, p]));
    apps.forEach(a => this.build(a));
    let k = 0;
    for (const p of this.plots) if (!p.a) {
      const rnd = seeded(p.c * 97 + p.r * 31 + 5); p.pond = k++ % 5 === 2; p.trees = [];
      for (let i = 0; i < (p.pond ? 4 : 7); i++) {
        const e = p.pond ? [[.16, .2], [.84, .18], [.15, .84], [.86, .8]][i] : [.14 + rnd() * .72, .14 + rnd() * .72];
        p.trees.push({ c: p.c + e[0], r: p.r + e[1], k: rnd() * 4 | 0, z: .75 + rnd() * .5 });
      }
      p.trees.sort((a, b) => a.c + a.r - b.c - b.r);
    }
    this.plots.sort((p, q) => p.c + p.r - q.c - q.r);
    this.pals.clear();
    if (this.W) { this.signLayout(); this.backdrop(); }
  }

  colour(a) {
    const k = a.id === "rest" ? "#A7AFAA" : a.g.kind === "training" ? "#F2703D" : colorOf(a.g, this.icons.get(a.g.icon));
    if (a.key !== k) { a.key = k; a.rgb = hex(k); this.pals.clear(); this.midAt = 0; if (this.W && this.signs.length) this.backdrop(); }
  }

  /* Puts buildings on an app's plots. The same app always gets the same street. */
  build(a) {
    const rnd = seeded(hashOf(a.id) % 99991 + 3), kind = a.g.kind, h = hashOf(a.id);
    const style = kind === "browser" ? ["slab", "slab", "step"] : kind === "system" ? ["gable", "slab", "gable", "clock"] : a.id === "rest" ? ["slab", "gable", "slab"] : STYLES[h % STYLES.length];
    const smoking = kind === "training" ? Math.min(a.plots.length * CHIMNEYS.length, a.workerCount = Math.max(1, a.g.workers.length)) : 0, per = Math.ceil(smoking / a.plots.length); let worker = 0;
    for (const p of a.plots) {
      const add = (k, type, q, o = {}) => p.b.push({ c0: p.c + q[0], r0: p.r + q[1], c1: p.c + q[2], r1: p.r + q[3], k, type, p, v: rnd() * 3 | 0, seed: rnd() * 4000 | 0, z: 0, ...o });
      if (kind === "training") {
        add([1, .72, .84, .62][p.n % 4], "tower", [.12, .12, .62, .62], { v: p.n % 2, crane: p.n === 1 || a.plots.length === 1 });
        for (let i = 0; i < per && worker < smoking; i++) { const [u, v] = CHIMNEYS[i]; add(.46, "chimney", [u - .08, v - .08, u + .08, v + .08], { w: worker++ }); }
      } else if (style[0] === "green") {
        add(p.n ? .8 : 1, "green", [.14, .14, .6, .6]); add(.6, "green", [.66, .14, .88, .88]); add(.4, "green", [.14, .66, .6, .88]);
      } else {
        const cut = style[0] === "crate" ? CUTS[1] : CUTS[rnd() * 3 | 0];
        cut.forEach((q, j) => add(.36 + rnd() * .42, style[(p.n * 2 + j) % style.length], q));
      }
      p.b.sort((m, n) => m.c0 + m.c1 + m.r0 + m.r1 - n.c0 - n.c1 - n.r0 - n.r1);
    }
    const all = a.plots.flatMap(p => p.b).filter(b => b.type !== "chimney");
    a.mark = all.find(b => b.k === 1) ?? a.plots[a.plots.length >> 1].b[0]; a.mark.k = 1;
    // One roof per plot carries the app's logo.
    for (const p of a.plots) { const roof = p.b.filter(b => b.type !== "chimney" && b.type !== "crate" && b.type !== "gable" && b.type !== "clock" && b.type !== "dome" && b !== a.mark).sort((m, n) => (n.c1 - n.c0) - (m.c1 - m.c0))[0]; if (roof && (p.n % 2 === 0 || kind === "browser")) roof.logo = true; }
  }

  placeTanks() {
    const n = this.cores.length, perf = this.cores.filter(c => c.performance).length, front = perf < n ? perf : n > 12 ? Math.ceil(n * .58) : n, side = n - front;
    this.front = front;
    const fs = COLS / front, ss = side ? 4.6 / side : 1;
    this.tanks = this.cores.map((c, i) => i < front
      ? { i, c: (i + .5) * fs, r: ROWS + .5, R: Math.min(.21, fs * .36), h: 50, perf: c.performance }
      : { i, c: COLS + .5, r: 5.3 - (i - front + .5) * ss, R: Math.min(perf < n ? .16 : .21, ss * .36), h: perf < n ? 36 : 50, perf: c.performance });
    const rnd = seeded(77); this.cars = [];
    for (let i = 0; i < 56; i++) {
      const down = rnd() >= .5;
      this.cars.push({ core: i % n, n: i / n | 0, down, l: rnd() < .4 ? (down ? COLS : ROWS) : 1 + (rnd() * ((down ? COLS : ROWS) - 1) | 0), p: rnd(), v: .035 + rnd() * .05, d: rnd() < .5 ? 1 : -1 });
    }
  }

  // MARK: projection and layout

  X(c, r) { return this.ox + (c - r) * this.tw / 2; }
  Y(c, r, z = 0) { return this.oy + (c + r) * this.thh / 2 - z; }
  poly(g, fill, ...p) { g.fillStyle = fill; g.beginPath(); g.moveTo(p[0], p[1]); for (let i = 2; i < p.length; i += 2) g.lineTo(p[i], p[i + 1]); g.closePath(); g.fill(); }
  tile(g, fill, c0, r0, c1, r1) { this.poly(g, fill, this.X(c0, r0), this.Y(c0, r0), this.X(c1, r0), this.Y(c1, r0), this.X(c1, r1), this.Y(c1, r1), this.X(c0, r1), this.Y(c0, r1)); }
  sprite(w, h, f) { const c = document.createElement("canvas"), g = c.getContext("2d"); c.width = Math.ceil(w * this.D); c.height = Math.ceil(h * this.D); g.scale(this.D, this.D); f(g, w, h); c.w = w; c.h = h; return c; }
  soft(rgb, p = .5) { return this.sprite(64, 64, g => { const q = g.createRadialGradient(32, 32, 0, 32, 32, 32); q.addColorStop(0, css(rgb, 1)); q.addColorStop(p, css(rgb, .35)); q.addColorStop(1, css(rgb, 0)); g.fillStyle = q; g.fillRect(0, 0, 64, 64); }); }

  layout() {
    const r = this.root.getBoundingClientRect(); if (r.width < 50 || r.height < 50) return;
    this.D = Math.min(2, devicePixelRatio || 1); this.W = r.width; this.H = r.height;
    for (const c of [this.cv, this.bg, this.mid]) { c.width = this.W * this.D | 0; c.height = this.H * this.D | 0; }
    const { W, H, th } = this, n = COLS + ROWS + 2 * QUAY + 2 * BACK, tip = H * .25;
    this.tw = W * .95 * 2 / n; this.qh = 30 * Math.max(.7, this.tw / 140);
    this.thh = Math.min((H - tip - this.qh - 22) * 2 / n, this.tw * .6); if (this.thh < this.tw * .42) this.tw = this.thh / .42;
    const s = this.s = this.tw / 140; this.qh = 30 * Math.max(.7, s);
    this.ox = W / 2 - (COLS - ROWS) * this.tw / 4; this.oy = tip + BACK * this.thh;
    this.peak = Math.max(40, this.Y(1.4, .4) - 44 * Math.max(.75, s) - 8);
    this.puff = this.soft(th.smoke); this.halo = this.soft(th.glow); this.lamp = this.soft([255, 196, 120], .3);
    this.trees = th.trees.map(([d, l], i) => this.sprite(26 * s, 34 * s, (g, w, h) => {
      const dot = (c, list) => { g.fillStyle = c; for (const [a, b, z] of list) { g.beginPath(); g.arc(w / 2 + a * s, h - b * s, z * s, 0, TAU); g.fill(); } };
      g.fillStyle = "rgba(20,40,40,.25)"; g.beginPath(); g.ellipse(w / 2, h - 3 * s, 8 * s, 3.4 * s, 0, 0, TAU); g.fill();
      g.fillStyle = "#5A4636"; g.fillRect(w / 2 - 1.2 * s, h - 12 * s, 2.4 * s, 10 * s);
      if (i === 1) for (const [y, z] of [[8, 9], [13, 7], [18, 5]]) { this.poly(g, d, w / 2 - z * s, h - y * s, w / 2 + z * s, h - y * s, w / 2, h - (y + 11) * s); this.poly(g, l, w / 2, h - y * s, w / 2 + z * s, h - y * s, w / 2, h - (y + 11) * s); }
      else { dot(d, [[-4, 14, 6.5], [4, 14, 6.5], [0, 20, 7.5]]); dot(l, [[5, 15.5, 4.6], [2, 22, 5]]); }
    }));
    this.clouds = [];
    if (th.cloud) {
      const rnd = seeded(41), art = [0, 1, 2].map(() => this.sprite(260, 100, (g, w, h) => {
        const lobes = Array.from({ length: 7 }, (_, i) => [w * (.16 + i * .113), h * (.62 - Math.sin((i + .6) / 7 * Math.PI) * .2 - rnd() * .08), h * (.13 + Math.sin((i + .5) / 7 * Math.PI) * .17 + rnd() * .04)]);
        for (const [c, dy, k] of [[th.cloudShade, 5, 1], [th.cloud, -2, .95]]) { g.fillStyle = css(c); for (const [x, y, z] of lobes) { g.beginPath(); g.arc(x, y + dy, z * k, 0, TAU); g.fill(); } g.beginPath(); g.roundRect(w * .1, h * .58 + dy, w * .8, h * .2, h * .1); g.fill(); }
      }));
      // Placed around the island, never across the readings.
      for (const [u, v, k, a] of [[.02, .5, .8, .55], [.3, .13, .5, .5], [.62, .06, .42, .45], [.9, .42, .75, .55], [.08, .84, 1.35, .95], [.26, 1, 1.1, 1], [.95, .8, 1.3, .95], [.76, .99, 1.2, 1], [.5, 1.05, .9, 1]]) this.clouds.push({ img: art[this.clouds.length % 3], u, v, k: k * Math.max(.6, s), a, sp: .4 + rnd() * .5 });
    }
    this.signLayout(); this.backdrop();
  }

  // MARK: static scenery, drawn once

  backdrop() {
    const g = this.bg.getContext("2d", { alpha: false }), { W, H, th, s, qh } = this, rnd = seeded(99);
    g.setTransform(this.D, 0, 0, this.D, 0, 0);
    const q = g.createLinearGradient(0, 0, 0, H); th.sky.forEach((c, i) => q.addColorStop(i / 2, c)); g.fillStyle = q; g.fillRect(0, 0, W, H);
    if (th.grid) { g.strokeStyle = th.grid; g.lineWidth = 1; g.beginPath(); for (let i = 0; i < W; i += 28) { g.moveTo(i + .5, 0); g.lineTo(i + .5, H); } for (let i = 0; i < H; i += 28) { g.moveTo(0, i + .5); g.lineTo(W, i + .5); } g.stroke(); }
    for (let i = 0; i < th.stars; i++) { g.fillStyle = `rgba(235,245,240,${.15 + rnd() * .5})`; const z = rnd() < .15 ? 1.8 : 1.1; g.fillRect(rnd() * W, rnd() * H * .6, z, z); }
    this.sky = this.sky ?? document.createElement("canvas"); this.sky.width = this.bg.width; this.sky.height = this.bg.height; this.sky.getContext("2d").drawImage(this.bg, 0, 0);

    // The island is its own layer, so clouds can pass behind it.
    this.land = this.land ?? document.createElement("canvas"); this.land.width = this.bg.width; this.land.height = this.bg.height;
    const l = this.land.getContext("2d"); l.setTransform(this.D, 0, 0, this.D, 0, 0); this.island(l, W, H, th, s, qh);
  }

  island(g, W, H, th, s, qh) {
    const X = (c, r) => this.X(c, r), Y = (c, r) => this.Y(c, r), E = [-BACK, -BACK, COLS + QUAY, ROWS + QUAY];
    const L = [X(E[0], E[3]), Y(E[0], E[3])], F = [X(E[2], E[3]), Y(E[2], E[3])], R = [X(E[2], E[1]), Y(E[2], E[1])], k = qh * .56;
    this.poly(g, th.earthL, L[0] + 5 * s, L[1] + k, F[0], F[1] + k, F[0], F[1] + qh, L[0] + 16 * s, L[1] + qh * .84);
    this.poly(g, th.earthR, F[0], F[1] + k, R[0] - 5 * s, R[1] + k, R[0] - 16 * s, R[1] + qh * .84, F[0], F[1] + qh);
    this.poly(g, th.wallL, ...L, ...F, F[0], F[1] + k, L[0], L[1] + k); this.poly(g, th.wallR, ...F, ...R, R[0], R[1] + k, F[0], F[1] + k);
    this.tile(g, th.road, ...E);
    this.tile(g, th.quay, E[0], ROWS + .12, E[2], E[3]); this.tile(g, th.quay, COLS + .12, E[1], E[2], E[3]);
    this.tile(g, th.quayIn, E[0], ROWS + .2, E[2] - .08, E[3] - .08); this.tile(g, th.quayIn, COLS + .2, E[1], E[2] - .08, E[3] - .08);
    g.strokeStyle = th.rim; g.lineWidth = 1.4 * s; g.beginPath(); g.moveTo(...L); g.lineTo(...F); g.lineTo(...R); g.stroke();
    const wall = (text, cx, cy, dir) => { g.save(); g.transform(1, dir * this.thh / this.tw, 0, 1, cx, cy + k / 2 + .5); g.font = `600 ${Math.max(11, 12.5 * s)}px system-ui`; g.textAlign = "center"; g.textBaseline = "middle"; g.fillStyle = "#fff"; g.fillText(text, 0, 0); g.restore(); };
    if (this.label && this.cores) {
      const n = this.cores.length, perf = this.cores.filter(c => c.performance).length;
      wall(perf < n ? this.label.p(perf) : this.label.c(n), X(COLS / 2, E[3]), Y(COLS / 2, E[3]), 1);
      if (perf < n) wall(this.label.e(n - perf), X(E[2], 3), Y(E[2], 3), -1);
    }
    g.strokeStyle = th.line; g.lineWidth = 1; g.setLineDash([5 * s, 6 * s]); g.beginPath();
    for (let c = 1; c < COLS; c++) { g.moveTo(X(c, 0), Y(c, 0)); g.lineTo(X(c, ROWS), Y(c, ROWS)); }
    for (let r = 1; r < ROWS; r++) { g.moveTo(X(0, r), Y(0, r)); g.lineTo(X(COLS, r), Y(COLS, r)); }
    g.stroke(); g.setLineDash([]);
    const m = .09, road = hex(th.road);
    for (const { c, r, a, pond } of this.plots) {
      if (a) { this.tile(g, css(mix(road, a.rgb, .42)), c + m, r + m, c + 1 - m, r + 1 - m); this.tile(g, css(mix(road, a.rgb, .26)), c + m + .03, r + m + .03, c + 1 - m - .03, r + 1 - m - .03); continue; }
      this.tile(g, th.grass[2], c + m, r + m, c + 1 - m, r + 1 - m); this.tile(g, th.grass[(c + r) % 2], c + m + .025, r + m + .025, c + 1 - m - .025, r + 1 - m - .025);
      if (pond) for (const [f, z] of [[th.path, .27], [th.water, .243]]) { g.fillStyle = f; g.beginPath(); g.ellipse(X(c + .5, r + .5), Y(c + .5, r + .5), this.tw * z, this.thh * z, 0, 0, TAU); g.fill(); }
      else { g.strokeStyle = th.path; g.lineWidth = 3.4 * s; g.beginPath(); g.moveTo(X(c + .1, r + .5), Y(c + .1, r + .5)); g.quadraticCurveTo(X(c + .5, r + .3), Y(c + .5, r + .3), X(c + .9, r + .5), Y(c + .9, r + .5)); g.stroke(); }
    }
    if (th.lamp) { g.globalCompositeOperation = "lighter"; g.globalAlpha = th.lamp; const z = 20 * s; for (let c = 0; c <= COLS; c++) for (let r = 0; r <= ROWS; r++) g.drawImage(this.lamp, X(c, r) - z, Y(c, r) - z * .55, z * 2, z * 1.1); g.globalAlpha = 1; g.globalCompositeOperation = "source-over"; }
  }

  // MARK: signs

  tall(cores) { return this.peak * Math.pow(clamp(cores / (this.cores.length * .82)), .42); }
  fontSize() { return clamp(12.5 * this.s, 12, 15.5); }

  /* Signs keep fixed spots, so they never jitter or overlap. The pole reaches down to the live roof. */
  signLayout() {
    if (!this.apps.length || !this.label) return;
    this.signsAt = performance.now();
    const { x, W, H, s } = this, f = this.fontSize(), o = this.cv.getBoundingClientRect(), used = [];
    for (const e of this.root.querySelectorAll("[data-keep]")) { const b = e.getBoundingClientRect(); if (b.width) used.push({ x: b.left - o.left - 6, y: b.top - o.top - 6, w: b.width + 12, h: b.height + 12 }); }
    this.signs = this.apps.map(a => {
      const m = a.mark, c = (m.c0 + m.c1) / 2, r = (m.r0 + m.r1) / 2; let name = this.label.name(a.g);
      x.font = `700 ${f}px system-ui`; while (x.measureText(name).width > 150 * Math.max(1, s) && name.length > 6) name = name.replace(/…?$/, "").slice(0, -1).trimEnd() + "…";
      const w1 = x.measureText(name).width; x.font = `600 ${f}px system-ui`;
      const L = f * 2.1, w = L + w1 + x.measureText("00,0").width + f * 1.5;
      return { a, name, L, w, cpu: a.g.cpu, h: f * 2.3, ax: this.X(c, r), ay: this.Y(c, r, Math.max(14 * s, this.tall(a.g.cpu * 1.25))) - 14 * s };
    });
    for (const g of [...this.signs].sort((p, q) => p.ay - q.ay)) {
      let best = null;
      for (let dy = 0; dy <= 150; dy += 6) for (let dx = -170; dx <= 170; dx += 10) for (const k of [-1, 1]) {
        const px = clamp(g.ax - g.w / 2 + dx, 6, W - g.w - 6), py = clamp(g.ay - g.h - 8 * s + k * dy * (k > 0 ? .35 : 1), 6, H - g.h), cost = Math.abs(dx) * .8 + dy;
        if (best && cost >= best.cost || used.some(u => px < u.x + u.w + 5 && px + g.w + 5 > u.x && py < u.y + u.h + 5 && py + g.h + 5 > u.y)) continue;
        best = { cost, px, py };
      }
      g.hidden = !best; if (best) { g.x = best.px; g.y = best.py; used.push(g); }
    }
  }

  badge(g, a, x, y, z) {
    const img = this.icons.get(a.g.icon);
    if (img?.width) { g.drawImage(img, x, y, z, z); return; }
    g.fillStyle = css(mix(a.rgb, [20, 34, 40], .25)); g.beginPath(); g.roundRect(x, y, z, z, z * .24); g.fill();
    g.fillStyle = "#fff"; g.font = `800 ${z * .58}px system-ui`; g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText(a.id === "rest" ? "+" : this.label.name(a.g)[0].toUpperCase(), x + z / 2, y + z * .54);
  }

  // MARK: buildings

  pal(a, v, depth) {
    const o = Math.round(a.off * 5), d = Math.round(a.dim * 4), key = (((a.uid * 4 + v) * 14 + depth) * 6 + o) * 5 + d; let p = this.pals.get(key); if (p) return p;
    const th = this.th, grey = th.deep; let b = v === 1 ? mix(a.rgb, th.pale, .34) : v === 2 ? mix(a.rgb, th.deep, .28) : a.rgb; b = mix(b, grey, o / 5 * .8);
    const face = ([amb, k]) => css(mix(mix(mix(amb, b, k), th.far, (13 - depth) / 13 * .14), th.far, d / 4 * .36));
    p = { l: face(th.left), r: face(th.right), t: face(th.top), e: css(mix(mix(b, th.edge, .6), th.far, d / 4 * .6)), win: css(mix(th.window, th.far, d / 4 * .4)) };
    this.pals.set(key, p); return p;
  }

  box(g, c0, r0, c1, r1, z0, z1, p) {
    const ax = this.X(c0, r1), ay = this.Y(c0, r1), fx = this.X(c1, r1), fy = this.Y(c1, r1), rx = this.X(c1, r0), ry = this.Y(c1, r0);
    this.poly(g, p.l, ax, ay - z0, fx, fy - z0, fx, fy - z1, ax, ay - z1); this.poly(g, p.r, fx, fy - z0, rx, ry - z0, rx, ry - z1, fx, fy - z1);
    this.poly(g, p.t, ax, ay - z1, fx, fy - z1, rx, ry - z1, this.X(c0, r0), this.Y(c0, r0) - z1);
    g.strokeStyle = p.e; g.lineWidth = .9; g.beginPath(); g.moveTo(ax, ay - z1); g.lineTo(fx, fy - z1); g.lineTo(rx, ry - z1); g.stroke();
  }

  drum(g, c, r, R, z0, z1, p, top) {
    const cx = this.X(c, r), cy = this.Y(c, r), rx = R * this.tw * .707, ry = R * this.thh * .707;
    g.fillStyle = p.l; g.beginPath(); g.ellipse(cx, cy - z0, rx, ry, 0, 1.25, Math.PI); g.ellipse(cx, cy - z1, rx, ry, 0, Math.PI, 1.25, true); g.fill();
    g.fillStyle = p.r; g.beginPath(); g.ellipse(cx, cy - z0, rx, ry, 0, 0, 1.27); g.ellipse(cx, cy - z1, rx, ry, 0, 1.27, 0, true); g.fill();
    g.fillStyle = top || p.t; g.beginPath(); g.ellipse(cx, cy - z1, rx, ry, 0, 0, TAU); g.fill();
  }

  /* All lit windows of one block go into a single path. */
  windows(g, b, c0, r0, c1, r1, z0, z1, on, p, id) {
    const s = this.s, fh = 7.4 * s, rows = (z1 - z0 - 3 * s) / fh | 0; if (rows < 1 || on <= 0) return;
    g.fillStyle = p.win; g.beginPath(); const hh = fh * .52;
    for (let side = 0; side < 2; side++) {
      const len = side ? r1 - r0 : c1 - c0, n = Math.max(2, Math.round(len / .085)), st = len / n;
      for (let j = 0; j < n; j++) {
        const u0 = (j + .24) * st, u1 = (j + .78) * st, ax = side ? this.X(c1, r1 - u0) : this.X(c0 + u0, r1), ay = side ? this.Y(c1, r1 - u0) : this.Y(c0 + u0, r1), ex = side ? this.X(c1, r1 - u1) : this.X(c0 + u1, r1), ey = side ? this.Y(c1, r1 - u1) : this.Y(c0 + u1, r1);
        for (let y = 0; y < rows; y++) {
          const h = HASH[b.seed + id * 97 + side * 31 + j * 13 + y * 57 & 4095], k = HASH[b.seed + (this.t * .25 + h * 9 | 0) * 71 + j * 7 + y * 19 + side * 5 & 4095]; if (h * .75 + k * .25 > on) continue;
          const z = z0 + 4 * s + y * fh; g.moveTo(ax, ay - z); g.lineTo(ex, ey - z); g.lineTo(ex, ey - z - hh); g.lineTo(ax, ay - z - hh); g.closePath();
        }
      }
    }
    g.fill();
  }

  /* A rooftop board with the app's logo, drawn in the plane of the street. */
  board(g, b, z) {
    const a = b.p.a, s = this.s, c0 = b.c0 + .01, c1 = b.c1 - .01, r = (b.r0 + b.r1) / 2, mid = (c0 + c1) / 2, w = Math.min(34 * s, (c1 - c0) * this.tw / 2), cx = this.X(mid, r), cy = this.Y(mid, r) - z, k = this.thh / this.tw;
    g.save(); g.transform(1, k, 0, 1, cx, cy);
    g.strokeStyle = css(mix(this.th.deep, [0, 0, 0], .2)); g.lineWidth = 1.6 * s; g.beginPath(); g.moveTo(-w * .3, 0); g.lineTo(-w * .3, -6 * s); g.moveTo(w * .3, 0); g.lineTo(w * .3, -6 * s); g.stroke();
    g.globalAlpha = 1 - Math.max(a.off * .5, a.dim * .5);
    g.fillStyle = "#fff"; g.beginPath(); g.roundRect(-w / 2, -5 * s - w, w, w, w * .2); g.fill(); this.badge(g, a, -w * .43, -5 * s - w * .93, w * .86); g.restore();
  }

  building(g, b) {
    const { s } = this, p = b.p, a = p.a, depth = p.c + p.r, P = this.pal(a, b.v, depth), { c0, r0, c1, r1, z } = b, on = a.lit, mc = (c0 + c1) / 2, mr = (r0 + r1) / 2;
    switch (b.type) {
      case "tower": case "step": {
        let z0 = 0; (b.type === "tower" ? [.55, .84, 1] : [.62, 1]).forEach((k, i) => { const e = i * .05, z1 = z * k; this.box(g, c0 + e, r0 + e, c1 - e, r1 - e, z0, z1, P); this.windows(g, b, c0 + e, r0 + e, c1 - e, r1 - e, z0, z1, on, P, i); z0 = z1; });
        if (b.crane) this.crane(g, mc, mr, z, a);
        else if (b.type === "tower" && !b.logo) { const cx = this.X(mc, mr), y = this.Y(mc, mr) - z; g.strokeStyle = P.e; g.lineWidth = 1.3 * s; g.beginPath(); g.moveTo(cx, y); g.lineTo(cx, y - 12 * s); g.stroke(); if (!a.paused && (this.t * .8 + HASH[b.seed] * 2) % 2 < 1.1) { g.fillStyle = "#FF4B40"; g.beginPath(); g.arc(cx, y - 12 * s, 2 * s, 0, TAU); g.fill(); } }
        break;
      }
      case "slab": this.box(g, c0, r0, c1, r1, 0, z, P); this.windows(g, b, c0, r0, c1, r1, 0, z, on, P, 0); if (!b.logo && c1 - c0 > .25) this.box(g, c0 + .07, r0 + .07, c0 + .18, r0 + .2, z, z + 5 * s, P); break;
      case "green": { this.box(g, c0, r0, c1, r1, 0, z, P); this.windows(g, b, c0, r0, c1, r1, 0, z, on, P, 0); const q = this.trees[3]; g.globalAlpha = 1 - a.dim * .5 - a.off * .5; for (const [u, v] of b.logo ? [[.2, .25], [.8, .8]] : [[.3, .3], [.7, .4], [.45, .72]]) { const w = q.w * .62, h = q.h * .62; g.drawImage(q, this.X(lerp(c0, c1, u), lerp(r0, r1, v)) - w / 2, this.Y(lerp(c0, c1, u), lerp(r0, r1, v)) - z - h + 2 * s, w, h); } g.globalAlpha = 1; break; }
      case "gable": { const h = 9 * s, Q = this.pal(a, 2, depth), ax = this.X(c0, r1), ay = this.Y(c0, r1) - z, fx = this.X(c1, r1), fy = this.Y(c1, r1) - z, kx = this.X(c1, mr), ky = this.Y(c1, mr) - z - h, lx = this.X(c0, mr), ly = this.Y(c0, mr) - z - h; this.box(g, c0, r0, c1, r1, 0, z, P); this.windows(g, b, c0, r0, c1, r1, 0, z, on, P, 0); this.poly(g, P.r, fx, fy, this.X(c1, r0), this.Y(c1, r0) - z, kx, ky); this.poly(g, Q.t, ax, ay, fx, fy, kx, ky, lx, ly); g.strokeStyle = P.e; g.beginPath(); g.moveTo(lx, ly); g.lineTo(kx, ky); g.stroke(); break; }
      case "clock": {
        const Q = this.pal(a, 2, depth), fx = this.X(c1, r1), fy = this.Y(c1, r1) - z, kx = this.X(mc, mr), ky = this.Y(mc, mr) - z - 20 * s; this.box(g, c0, r0, c1, r1, 0, z, P); this.windows(g, b, c0, r0, c1, r1, 0, z - 11 * s, on, P, 0);
        this.poly(g, Q.l, this.X(c0, r1), this.Y(c0, r1) - z, fx, fy, kx, ky); this.poly(g, Q.t, fx, fy, this.X(c1, r0), this.Y(c1, r0) - z, kx, ky);
        if (z > 24 * s) { const qx = this.X(mc, r1), qy = this.Y(mc, r1) - z + 8 * s, now = new Date, m = now.getMinutes() / 60 * TAU, h = (now.getHours() % 12 + now.getMinutes() / 60) / 12 * TAU; g.fillStyle = "#FFFBEA"; g.beginPath(); g.ellipse(qx, qy, 4.6 * s, 5.4 * s, 0, 0, TAU); g.fill(); g.strokeStyle = "#17282B"; g.lineWidth = 1.1 * s; g.beginPath(); g.moveTo(qx + Math.sin(m) * 3.6 * s, qy - Math.cos(m) * 4.2 * s); g.lineTo(qx, qy); g.lineTo(qx + Math.sin(h) * 2.4 * s, qy - Math.cos(h) * 2.8 * s); g.stroke(); }
        break;
      }
      case "dome": {
        const R = Math.min(c1 - c0, r1 - r0) * .5, h = z * .72; this.drum(g, mc, mr, R * 1.25, 0, h, P); const cx = this.X(mc, mr), cy = this.Y(mc, mr) - h, rx = R * this.tw * .8, dh = Math.min(rx, z * .28 + 6 * s);
        g.fillStyle = P.t; g.beginPath(); g.ellipse(cx, cy, rx, dh, 0, Math.PI, TAU); g.ellipse(cx, cy, rx, R * this.thh * .8, 0, 0, Math.PI); g.fill(); g.fillStyle = P.e; g.beginPath(); g.ellipse(cx + rx * .34, cy - dh * .42, rx * .3, dh * .3, .5, 0, TAU); g.fill();
        if (on > 0) { g.fillStyle = P.win; g.beginPath(); for (let i = 0; i < 7; i++) for (let y = 0, m = h / (8 * s) | 0; y < m; y++) { if (HASH[b.seed + i * 17 + y * 41 & 4095] > on) continue; const n = .35 + i / 6 * 2.45; g.rect(cx + Math.cos(n) * rx * 1.08 - 1.4 * s, this.Y(mc, mr) + Math.sin(n) * R * this.thh * .86 - 8 * s - y * 8 * s, 2.8 * s, 4 * s); } g.fill(); } break;
      }
      case "crate": { const lh = 8.5 * s, n = Math.max(1, Math.round(z / lh)); for (let i = 0; i < n; i++) { const o = (HASH[b.seed + i * 9 & 4095] - .5) * .03; this.box(g, c0 + o, r0, c1 + o, r1, i * lh, (i + 1) * lh - 1, this.pal(a, HASH[b.seed + i * 5 & 4095] * 3 | 0, depth)); } break; }
      case "chimney": { const w = this.load(a, b.w), Q = this.pal(a, 1, depth); this.drum(g, mc, mr, .075, 0, z * .62, P); this.drum(g, mc, mr, .062, z * .62, z * .8, Q); this.drum(g, mc, mr, .062, z * .8, z, P, a.paused ? P.l : `rgb(255,${120 + w * 110 | 0},${60 + w * 60 | 0})`); break; }
    }
    if (b.logo) this.board(g, b, z);
  }

  load(a, i) { return a.paused ? 0 : clamp(a.g.workers[i] ?? 0); }

  crane(g, c, r, z, a) {
    const s = this.s, h = 30 * s, n = -.5 + Math.sin(this.t * .12) * 1.1 * (1 - a.off), cx = this.X(c, r), y0 = this.Y(c, r) - z, y1 = y0 - h, end = k => [this.X(c + Math.cos(n) * k, r + Math.sin(n) * k), this.Y(c + Math.cos(n) * k, r + Math.sin(n) * k) - z - h], [jx, jy] = end(.72), [bx, by] = end(-.26);
    g.strokeStyle = a.off > .5 || a.dim > .5 ? this.th.glass : "#F5B52E"; g.lineWidth = 1.5 * s; g.beginPath(); for (const e of [-2, 2]) { g.moveTo(cx + e * s, y0); g.lineTo(cx + e * s, y1); } for (let i = 0; i < 5; i++) { g.moveTo(cx - 2 * s, y0 - i * h / 5); g.lineTo(cx + 2 * s, y0 - (i + 1) * h / 5); }
    g.moveTo(bx, by); g.lineTo(jx, jy); g.moveTo(cx, y1); g.lineTo(cx, y1 - 9 * s); g.lineTo(jx, jy); g.moveTo(cx, y1 - 9 * s); g.lineTo(bx, by); g.stroke();
    const u = .55 + .25 * Math.sin(this.t * .3), hx = lerp(cx, jx, u), hy = lerp(y1, jy, u); g.lineWidth = 1; g.beginPath(); g.moveTo(hx, hy); g.lineTo(hx, hy + 13 * s); g.stroke(); g.fillStyle = "#D8472B"; g.fillRect(hx - 3.5 * s, hy + 13 * s, 7 * s, 4 * s);
  }

  // MARK: picking

  pick(mx, my) {
    for (const g of this.signs) if (!g.hidden && mx > g.x && mx < g.x + g.w && my > g.y && my < g.y + g.h) return g.a;
    for (const k of this.tanks) { const cx = this.X(k.c, k.r), cy = this.Y(k.c, k.r); if (Math.abs(mx - cx) < k.R * this.tw * .75 && my < cy + 8 * this.s && my > cy - k.h * this.s - 6 * this.s) return { core: k.i }; }
    for (let i = this.plots.length - 1; i >= 0; i--) for (let j = this.plots[i].b.length - 1; j >= 0; j--) {
      const b = this.plots[i].b[j], X = (c, r) => this.X(c, r), Y = (c, r) => this.Y(c, r), l = X(b.c0, b.r1), r = X(b.c1, b.r0); if (mx < l || mx > r) continue;
      const fx = X(b.c1, b.r1), bk = X(b.c0, b.r0), bot = mx < fx ? lerp(Y(b.c0, b.r1), Y(b.c1, b.r1), (mx - l) / (fx - l)) : lerp(Y(b.c1, b.r1), Y(b.c1, b.r0), (mx - fx) / (r - fx)), top = mx < bk ? lerp(Y(b.c0, b.r1), Y(b.c0, b.r0), (mx - l) / (bk - l)) : lerp(Y(b.c0, b.r0), Y(b.c1, b.r0), (mx - bk) / (r - bk));
      if (my <= bot && my >= top - b.z) return b.p.a;
    }
    const u = (mx - this.ox) / (this.tw / 2), v = (my - this.oy) / (this.thh / 2), p = this.at[Math.floor((u + v) / 2) + "," + Math.floor((v - u) / 2)]; return p ? p.a || { park: true } : null;
  }

  setHover(o) {
    const key = o && (o.id ?? (o.park ? "park" : "core" + o.core)); if (key === this.hoverKey) { if (o && !o.id) this.moveTip(o); return; }
    this.hoverKey = key; this.hover = o; this.cv.style.cursor = o?.id ? "pointer" : ""; const tip = $("#tip", this.root); tip.hidden = !o || !!o.id; if (o && !o.id) this.moveTip(o);
  }

  moveTip(o) {
    const tip = $("#tip", this.root); tip.textContent = o.park ? this.label.free : this.label.core(o.core, this.cores[o.core]);
    const [mx, my] = this.mouse ?? [0, 0]; tip.style.transform = `translate(${clamp(mx - tip.offsetWidth / 2, 8, this.W - tip.offsetWidth - 8) | 0}px,${Math.max(8, my - tip.offsetHeight - 16) | 0}px)`;
  }

  /* A spot for the details card next to an app's sign, hiding as little of its district as possible. */
  spot(id, w, h) {
    const g = this.signs.find(q => q.a.id === id); if (!g) return [this.W / 2 - w / 2, this.H / 2 - h / 2];
    const { W, H, s } = this, pts = g.a.plots.map(p => [this.X(p.c + .5, p.r + .5), this.Y(p.c + .5, p.r + .5) - 14 * s]), lo = Math.min(...pts.map(q => q[0])) - 44 * s, hi = Math.max(...pts.map(q => q[0])) + 44 * s, o = this.cv.getBoundingClientRect();
    const keep = [...this.root.querySelectorAll("[data-keep]")].map(e => e.getBoundingClientRect()).map(b => ({ x: b.left - o.left, y: b.top - o.top, w: b.width, h: b.height }));
    const sx = g.hidden ? g.ax : g.x, sy = g.hidden ? g.ay : g.y; let best = 1e9, out = [8, 8];
    for (const u of [sx + g.w + 8, sx - w - 8, hi, lo - w]) for (const v of [sy - 6, sy + g.h + 10, sy - h + g.h, H - h - 12]) {
      const a = clamp(u, 10, W - w - 10), b = clamp(v, 8, H - h - 8), hit = q => a < q.x + q.w + 4 && a + w + 4 > q.x && b < q.y + q.h + 4 && b + h + 4 > q.y;
      const cost = pts.filter(q => q[0] > a - 8 && q[0] < a + w + 8 && q[1] > b - 8 && q[1] < b + h + 8).length / pts.length * 700 + (!g.hidden && hit(g) ? 900 : 0) + keep.filter(hit).length * 600 + Math.max(0, a - sx - g.w, sx - a - w) * .8 + Math.abs(b - sy) * .3;
      if (cost < best) { best = cost; out = [a, b]; }
    }
    return out;
  }

  // MARK: frame

  frame(now) {
    const dt = Math.min(.15, (now - this.last) / 1000); this.last = now; if (document.hidden || !this.W || !this.apps.length || !this.label) return;
    if (this.D !== Math.min(2, devicePixelRatio || 1)) this.layout();
    this.t += this.calm ? 0 : dt; const { x, th, s, t } = this, ease = k => Math.min(1, dt * k);
    if (this.mouse) this.setHover(this.pick(...this.mouse));
    const focus = this.hover?.id ?? this.picked, app = this.apps.find(a => a.id === focus) ?? null; let moving = false;
    for (const c of this.cores) c.now += (c.load - c.now) * ease(2.5);
    for (const a of this.apps) {
      a.c += (a.cpu - a.c) * ease(2.5); const off = a.paused ? 1 : 0, dim = app && app !== a ? 1 : 0;
      if (Math.abs(off - a.off) > .03 || Math.abs(dim - a.dim) > .03) moving = true;
      a.off += (off - a.off) * ease(4); a.dim += (dim - a.dim) * ease(9);
      a.lit = a.paused ? 0 : clamp(.12 + .74 * Math.pow(a.c / (this.cores.length * .82), .42)); const h = a.paused ? 0 : this.tall(a.c);
      for (const p of a.plots) for (const b of p.b) { const to = Math.max((b.k === 1 ? 15 : 9) * s, h * b.k * (b.type === "chimney" ? .75 + .35 * this.load(a, b.w) : 1)); if (Math.abs(to - b.z) > 6) moving = true; b.z += (to - b.z) * ease(2.4); }
    }

    x.setTransform(1, 0, 0, 1, 0, 0); x.drawImage(this.sky, 0, 0); x.setTransform(this.D, 0, 0, this.D, 0, 0);
    // The stronger the fans, the faster the clouds.
    this.drift += this.calm ? 0 : dt * (3 + this.rpmNow / 500);
    for (const c of this.clouds) { const w = c.img.w * c.k, h = c.img.h * c.k, span = this.W + w; x.globalAlpha = c.a; x.drawImage(c.img, ((c.u * this.W + this.drift * c.sp) % span + span) % span - w * .75, c.v * this.H - h * .6, w, h); }
    x.globalAlpha = 1;
    this.turbines(x, dt);
    x.setTransform(1, 0, 0, 1, 0, 0); x.drawImage(this.land, 0, 0); x.setTransform(this.D, 0, 0, this.D, 0, 0);

    if (app) {
      const line = new Path2D; for (const { c, r } of app.plots) { this.tile(x, css(app.rgb, .5 - .3 * app.off), c + .02, r + .02, c + .98, r + .98); for (const [dc, dr, q] of [[0, -1, [0, 0, 1, 0]], [1, 0, [1, 0, 1, 1]], [0, 1, [0, 1, 1, 1]], [-1, 0, [0, 0, 0, 1]]]) if (this.at[c + dc + "," + (r + dr)]?.a !== app) { line.moveTo(this.X(c + q[0], r + q[1]), this.Y(c + q[0], r + q[1])); line.lineTo(this.X(c + q[2], r + q[3]), this.Y(c + q[2], r + q[3])); } }
      x.strokeStyle = "#fff"; x.lineWidth = 2.6 * s; x.lineCap = "round"; x.stroke(line);
    }
    x.lineCap = "round";
    const per = 56 / this.cores.length;
    for (const d of [1, -1]) {
      x.beginPath();
      for (const c of this.cars) {
        if (c.d !== d || c.n >= Math.round(this.cores[c.core].now * per)) continue; const n = c.down ? ROWS : COLS; if (!this.calm) c.p = (c.p + c.v * 8 / n * dt * d + 1) % 1;
        const e = c.p * n, l = c.l + d * .045, f = clamp(e - .13 * d, 0, n); if (c.down) { x.moveTo(this.X(l, e), this.Y(l, e)); x.lineTo(this.X(l, f), this.Y(l, f)); } else { x.moveTo(this.X(e, l), this.Y(e, l)); x.lineTo(this.X(f, l), this.Y(f, l)); }
      }
      if (th.add) { x.strokeStyle = d < 0 ? "rgba(255,80,66,.3)" : "rgba(255,236,190,.3)"; x.lineWidth = 6 * s; x.stroke(); } x.strokeStyle = d < 0 ? "#F0503F" : "#FFF6DC"; x.lineWidth = 2.6 * s; x.stroke();
    }
    const glow = (k, lift, z) => { if (th.add) x.globalCompositeOperation = "lighter"; for (const a of this.apps) { if (a.g.gpu < .015 || a.paused) continue; x.globalAlpha = clamp(Math.sqrt(a.g.gpu) * k * (1 - a.dim * .6)); for (const p of a.plots) x.drawImage(this.halo, this.X(p.c + .5, p.r + .5) - this.tw * z, this.Y(p.c + .5, p.r + .5) - this.thh * z - lift, this.tw * 2 * z, this.thh * 2 * z); } x.globalAlpha = 1; x.globalCompositeOperation = "source-over"; };
    glow(2.1, 0, .8);

    // Buildings are the costly part and change slowly, so they are redrawn a few times a second and reused in between.
    if (moving || now - this.midAt > 240) { this.midAt = now; this.skyline(); }
    x.setTransform(1, 0, 0, 1, 0, 0); x.drawImage(this.mid, 0, 0); x.setTransform(this.D, 0, 0, this.D, 0, 0);
    glow(.16, 14 * s, .95);

    for (const a of this.apps) if (a.g.kind === "training" && a.off < .98) for (const p of a.plots) for (const b of p.b) {
      if (b.type !== "chimney") continue; const w = this.load(a, b.w), cx = this.X((b.c0 + b.c1) / 2, (b.r0 + b.r1) / 2), cy = this.Y((b.c0 + b.c1) / 2, (b.r0 + b.r1) / 2) - b.z;
      for (let i = 0; i < 4; i++) { const e = (t * .16 + i / 4 + HASH[b.seed]) % 1, z = (6 + e * 24) * s; x.globalAlpha = (1 - e) * Math.min(1, e * 8) * Math.min(1, .25 + w) * .85 * (1 - a.off) * (1 - a.dim * .6); x.drawImage(this.puff, cx - z + e * e * 36 * s, cy - z - e * 62 * s, z * 2, z * 2); }
    }
    x.globalAlpha = 1; this.drawTanks(x); this.drawSigns(x);
  }

  skyline() {
    const g = this.mid.getContext("2d"); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, this.mid.width, this.mid.height); g.setTransform(this.D, 0, 0, this.D, 0, 0);
    for (const p of this.plots) if (p.a) for (const b of p.b) this.building(g, b); else for (const q of p.trees) { const i = this.trees[q.k], w = i.w * q.z, h = i.h * q.z; g.drawImage(i, this.X(q.c, q.r) - w / 2, this.Y(q.c, q.r) - h + 3 * this.s, w, h); }
  }

  turbines(x, dt) {
    if (!this.rpm) return; const s = Math.max(.6, this.s), base = this.Y(COLS, -.2) - 6 * s; this.rpmNow += (this.rpm - this.rpmNow) * Math.min(1, dt);
    this.spin += this.calm ? 0 : this.rpmNow / 14000 * TAU * dt; const cx0 = this.W - 92 * s, y = Math.min(base, this.H * .44);
    // They stand on a small island of their own.
    this.poly(x, this.th.earthR, cx0 - 74 * s, y, cx0 + 74 * s, y, cx0 + 34 * s, y + 26 * s, cx0 + 4 * s, y + 38 * s, cx0 - 40 * s, y + 24 * s); x.fillStyle = this.th.grass[0]; x.beginPath(); x.ellipse(cx0, y, 76 * s, 13 * s, 0, 0, TAU); x.fill(); x.fillStyle = this.th.grass[1]; x.beginPath(); x.ellipse(cx0, y - 2 * s, 70 * s, 10 * s, 0, 0, TAU); x.fill();
    x.strokeStyle = this.th.mast; x.lineCap = "round";
    for (const [dx, k] of [[-44, .85], [2, 1.1], [44, .72]]) { const cx = cx0 + dx * s, top = y - 74 * s * k; x.lineWidth = 2.6 * s * k; x.beginPath(); x.moveTo(cx, y - 1); x.lineTo(cx, top); for (let i = 0; i < 3; i++) { const a = this.spin + dx + i * TAU / 3; x.moveTo(cx, top); x.lineTo(cx + Math.cos(a) * 29 * s * k, top + Math.sin(a) * 29 * s * k); } x.stroke(); }
  }

  drawTanks(x) {
    const s = this.s, glass = { l: css(mix(hex(this.th.glass), [0, 0, 0], .25)), r: this.th.glass, t: this.th.glass };
    for (const k of [...this.tanks].sort((a, b) => a.c + a.r - b.c - b.r)) {
      const v = clamp(this.cores[k.i].now, .02), cx = this.X(k.c, k.r), cy = this.Y(k.c, k.r), rx = k.R * this.tw * .707, ry = k.R * this.thh * .707, h = k.h * s, me = this.hover?.core === k.i;
      const f = k.perf ? ["#D2572A", "#F59331", "#FFD08A"] : ["#1E8F80", "#3FC7AF", "#B5F2E3"];
      x.fillStyle = `rgba(10,24,30,${this.th.shadow})`; x.beginPath(); x.ellipse(cx, cy + 2 * s, rx * 1.3, ry * 1.3, 0, 0, TAU); x.fill();
      this.drum(x, k.c, k.r, k.R, 0, h, glass); this.drum(x, k.c, k.r, k.R * .9, 0, h * v, { l: f[0], r: f[1] }, f[2]);
      x.strokeStyle = me ? "#fff" : "rgba(255,255,255,.7)"; x.lineWidth = (me ? 2.2 : 1.1) * s; x.beginPath(); x.ellipse(cx, cy - h, rx, ry, 0, 0, TAU); x.moveTo(cx - rx, cy - h); x.lineTo(cx - rx, cy); x.ellipse(cx, cy, rx, ry, 0, Math.PI, 0, true); x.lineTo(cx + rx, cy - h); x.stroke();
    }
  }

  drawSigns(x) {
    const f = this.fontSize();
    for (const g of this.signs) {
      if (g.hidden) continue; const a = g.a, m = a.mark, c = (m.c0 + m.c1) / 2, r = (m.r0 + m.r1) / 2, rx = this.X(c, r), ry = this.Y(c, r) - m.z - 2 * this.s, px = clamp(rx, g.x + 10, g.x + g.w - 10);
      if (ry > g.y + g.h) { x.strokeStyle = "rgba(12,30,36,.75)"; x.lineWidth = 3.4; x.beginPath(); x.moveTo(px, g.y + g.h - 2); x.lineTo(rx, ry); x.stroke(); x.strokeStyle = "#fff"; x.lineWidth = 1.6; x.stroke(); }
      x.globalAlpha = 1 - a.dim * .3; const on = a.id === (this.hover?.id ?? this.picked);
      x.fillStyle = "rgba(12,30,36,.22)"; x.beginPath(); x.roundRect(g.x, g.y + 2, g.w, g.h, f * .6); x.fill();
      x.fillStyle = on ? "#17282B" : a.paused ? "#D3DADA" : "#fff"; x.beginPath(); x.roundRect(g.x, g.y, g.w, g.h, f * .6); x.fill();
      const z = g.h - f * .5; this.badge(x, a, g.x + f * .25, g.y + f * .25, z);
      x.textBaseline = "middle"; x.textAlign = "left"; x.fillStyle = on ? "#fff" : "#17282B"; x.font = `700 ${f}px system-ui`; x.fillText(g.name, g.x + g.L + f * .3, g.y + g.h * .52);
      x.textAlign = "right"; x.fillStyle = on ? "#FFC97A" : "#A8401F"; x.font = `600 ${f}px system-ui`; x.fillText(a.paused ? "II" : num(a.c), g.x + g.w - f * .65, g.y + g.h * .52);
    }
    x.globalAlpha = 1;
  }
}

const PALETTE = ["#E9A820", "#E98F86", "#8FC3A3", "#D9C7A0", "#7FB4C9", "#D98A4B"];
/* An app takes its colour from its icon, or a steady palette colour when the icon is grey. */
function colorOf(g, img) {
  if (g.kind === "system") return "#A9B8B0";
  if (img?.width) {
    if (img.hue === undefined) {
      const c = document.createElement("canvas"); c.width = c.height = 16;
      const x = c.getContext("2d"); x.drawImage(img, 0, 0, 16, 16);
      // The most common hue, not the average: averaging a multicoloured logo gives brown.
      const d = x.getImageData(0, 0, 16, 16).data, bins = Array(12).fill(0), ang = Array(12).fill(0); let sum = 0;
      for (let i = 0; i < d.length; i += 4) {
        const [r, gg, b, a] = d.subarray(i, i + 4), M = Math.max(r, gg, b), m = Math.min(r, gg, b), k = M - m;
        if (a < 128 || k < 40) continue;
        const H = ((M === r ? (gg - b) / k : M === gg ? 2 + (b - r) / k : 4 + (r - gg) / k) * 60 + 360) % 360, n = H / 30 | 0;
        bins[n] += k; ang[n] += H * k; sum += k;
      }
      const n = bins.indexOf(Math.max(...bins)); img.hue = sum > 1500 ? toHex(ang[n] / bins[n], .62, .6) : null;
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
