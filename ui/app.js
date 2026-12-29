"use strict";
const invoke = window.__TAURI__.core.invoke;
const $ = (q, e = document) => e.querySelector(q);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

let T = STRINGS.en, lang = "en", os = {}, snap = null, metric = localStorage.metric || "cpu", picked = null;
let history = [], order = [], overList = false;
const SPAN = 120_000;

const tank = new Tank($("#tank canvas"), id => { picked = id; render(true); });

const num = (v, d = 1) => v.toLocaleString(lang, { minimumFractionDigits: d, maximumFractionDigits: d });
const pct = v => Math.round(v * 100) + "%";
const mem = b => b >= 2 ** 30 ? num(b / 2 ** 30) + " GB" : Math.round(b / 2 ** 20) + " MB";
const show = (g, m) => m === "cpu" ? `${num(g.cpu)} ${T.core}` : m === "mem" ? mem(g.mem) : pct(g.gpu);
const nameOf = g => g.id === "sys:" ? T.system : g.id === "sys:other" ? T.kernel : g.name;
const age = t => {
  const s = Math.max(0, Date.now() / 1000 - t | 0), u = (v, k) => v + T[k];
  return s >= 86400 ? `${u(s / 86400 | 0, "d")} ${u(s % 86400 / 3600 | 0, "h")}` : s >= 3600 ? `${u(s / 3600 | 0, "h")} ${u(s % 3600 / 60 | 0, "m")}` : s >= 60 ? u(s / 60 | 0, "m") : u(s, "s");
};
const byMetric = m => (a, b) => b[m] - a[m] || b.mem - a.mem;

function setLang(l) {
  lang = l; T = STRINGS[l]; document.documentElement.lang = l;
  $("#lang").options[0].textContent = T.auto; $("#lang").setAttribute("aria-label", T.language); $("#lang").title = T.language; $("#find").placeholder = T.find; $("#find").setAttribute("aria-label", T.find);
  if (snap) render(true);
}

function gauges() {
  const s = snap, cpu = s.cores.reduce((a, c) => a + c.load, 0), [C, M, G] = ["#g-cpu", "#g-mem", "#g-gpu"].map(q => $(q));
  const put = (e, big, note, alert) => { $(".big", e).textContent = big; $(".note", e).textContent = note; $(".note", e).title = note; e.classList.toggle("alert", !!alert); };
  put(C, pct(cpu / s.cores.length), T.busy(num(cpu), s.cores.length));
  const tight = T.pressure[s.pressure];
  put(M, mem(s.mem_used), [tight, T.of(mem(s.mem_total)), s.swap_used > 5e7 ? T.swap(mem(s.swap_used)) : T.noswap].filter(Boolean).join(". "), tight);
  const top = [...s.groups].sort(byMetric("gpu"))[0];
  put(G, s.gpu == null ? "–" : pct(s.gpu), s.gpu == null ? T.gpuNone : !s.gpu_by_process ? T.gpuTotal : s.gpu < .02 || !top || top.gpu < .01 ? T.gpuIdle : T.gpuTop(nameOf(top), pct(top.gpu)));
  [[C, 0, "#E8603C"], [M, 1, "#2E8C88"], [G, 2, "#D1900A"]].forEach(([e, i, c]) => spark($("canvas", e), i, c));
}

function spark(c, i, color) {
  const d = devicePixelRatio || 1, w = c.clientWidth, h = c.clientHeight; if (!w) return;
  c.width = w * d; c.height = h * d; const x = c.getContext("2d"); x.scale(d, d);
  x.strokeStyle = "#DCCFB5"; x.beginPath(); x.moveTo(0, h - .5); x.lineTo(w, h - .5); x.stroke();
  const now = history.at(-1).t, X = p => w - 2 - (now - p.t) / SPAN * (w - 2), Y = p => h - 1 - p.v[i] * (h - 4);
  x.beginPath(); history.forEach((p, k) => k ? x.lineTo(X(p), Y(p)) : x.moveTo(X(p), Y(p)));
  x.strokeStyle = color; x.lineWidth = 2; x.lineJoin = "round"; x.stroke();
  x.lineTo(X(history.at(-1)), h); x.lineTo(X(history[0]), h); x.globalAlpha = .16; x.fillStyle = color; x.fill();
}
document.querySelectorAll(".gauge canvas").forEach((c, i) => c.addEventListener("pointermove", e => {
  if (!history.length) return;
  const at = history.at(-1).t - (1 - e.offsetX / c.clientWidth) * SPAN, p = history.reduce((a, b) => Math.abs(b.t - at) < Math.abs(a.t - at) ? b : a);
  c.title = `${new Date(p.t).toLocaleTimeString(lang)}: ${pct(p.v[i])}`;
}));

function training() {
  const box = $("#training"), g = snap.groups.filter(g => g.kind === "training").sort(byMetric("cpu"))[0];
  box.hidden = !g; if (!g) return;
  box.replaceChildren(el("h3", "", g.name));
  $("h3", box).title = g.name;
  const n = g.workers.length, mean = g.workers.reduce((a, b) => a + b, 0) / (n || 1);
  box.append(el("p", "meta", [n ? T.workers(n) : null, show(g, "cpu"), T.ran(age(g.started))].filter(Boolean).join(", ")));
  if (n) {
    const pips = el("div", "pips");
    g.workers.slice(0, 48).forEach(c => { const i = el("i"), b = el("b"); b.style.height = Math.min(100, c * 100) + "%"; i.title = pct(c); i.append(b); pips.append(i); });
    box.append(pips, el("p", "cap", T.each));
  }
  const load = snap.cores.reduce((a, c) => a + c.load, 0) / snap.cores.length;
  // Training that is only waiting for a core is the one case where another app can be told to give way.
  const starved = n && mean < .85 && load > .88, rival = starved && [...snap.groups].filter(o => o.controllable && !o.yielding && o.kind !== "training" && o.cpu > .3).sort(byMetric("cpu"))[0];
  let say = g.paused ? T.pausedTraining : !n ? T.waiting : mean >= .85 ? T.full : starved ? T.starved(pct(mean)) : T.slack(pct(mean));
  if (rival) say += " " + T.rival(nameOf(rival), num(rival.cpu));
  box.append(el("p", "say", say));
  if (rival) { const b = el("button", "go", T.giveWay(nameOf(rival))); b.title = T.yieldTip; b.onclick = () => act(rival, "yield"); box.append(b); }
}

function list(force) {
  const q = $("#find").value.trim().toLowerCase(), all = new Map(snap.groups.map(g => [g.id, g]));
  // Rows hold still while the pointer is over them, so a click lands where it was aimed.
  if (force || !overList) order = [...snap.groups].sort(byMetric(metric)).map(g => g.id);
  const rows = order.map(id => all.get(id)).filter(g => g && (nameOf(g).toLowerCase().includes(q))).slice(0, q ? 200 : 40);
  const max = Math.max(...snap.groups.map(g => g[metric]), metric === "gpu" ? .05 : 1e-9), ul = $("#list");
  const hint = !rows.length ? T.none : metric === "gpu" && !snap.gpu_by_process ? T.noGpu : "";
  $("#hint").hidden = !hint; $("#hint").textContent = hint;
  const old = new Map([...ul.children].map(li => [li.dataset.id, li]));
  rows.forEach((g, i) => {
    let li = old.get(g.id); old.delete(g.id);
    if (!li) {
      li = el("li"); li.dataset.id = g.id;
      const b = el("button", "item"), track = el("span", "t"); track.append(el("i"));
      b.append(face(g), el("span", "n"), el("span", "v"), el("span", "d"), track);
      b.onclick = () => { picked = picked === li.dataset.id ? null : li.dataset.id; render(false); };
      li.append(b);
    }
    if (ul.children[i] !== li) ul.insertBefore(li, ul.children[i] ?? null);
    const img = tank.icons.get(g.icon);
    if (img?.width && $(".dot", li)) $(".dot", li).replaceWith(face(g));
    if ($(".dot", li)) $(".dot", li).textContent = nameOf(g)[0].toUpperCase();
    $(".n", li).textContent = $(".n", li).title = nameOf(g); $(".v", li).textContent = show(g, metric);
    const state = g.paused ? T.paused : g.yielding ? T.yielding : null;
    $(".d", li).textContent = [state, g.tabs ? T.tabs(g.tabs) : g.count ? T.procs(g.count) : T.unlisted].filter(Boolean).join(", ");
    $(".t i", li).style.width = Math.min(100, g[metric] / max * 100) + "%";
    const on = g.id === picked; li.classList.toggle("on", on); $(".item", li).setAttribute("aria-expanded", on);
    more(li, on ? g : null);
  });
  old.forEach(li => li.remove());
}

function face(g) {
  const img = tank.icons.get(g.icon);
  if (img?.width) { const i = el("img"); i.src = img.src; i.alt = ""; return i; }
  const d = el("span", "dot", nameOf(g)[0].toUpperCase()); d.style.background = g.kind === "training" ? "#F0A03A" : colorOf(g); return d;
}

function more(li, g) {
  let box = $(".more", li);
  if (!g) { box?.remove(); return; }
  const key = [lang, g.controllable, g.paused, g.yielding].join();
  if (!box || box.dataset.key !== key) {
    box?.remove(); box = el("div", "more"); box.dataset.key = key; const dl = el("dl");
    for (const [m, n] of [["cpu", "CPU"], ["mem", "RAM"], ["gpu", "GPU"]]) { const d = el("div"), v = el("dd"); v.dataset.m = m; d.append(el("dt", "", n), v); dl.append(d); }
    box.append(dl);
    if (g.controllable) {
      const row = el("div", "row"), add = (a, cls, tip) => { const b = el("button", cls, T[a]); if (tip) b.title = tip; b.onclick = () => act(snap.groups.find(x => x.id === g.id) ?? g, a); row.append(b); };
      if (!g.yielding) add("yield", "", T.yieldTip); else if (os.yield_reversible) add("restore");
      // Freezing a windowed app only makes it look crashed, so pausing is for scripts.
      if (os.can_pause && (g.kind === "script" || g.kind === "training" || g.paused)) add(g.paused ? "resume" : "pause");
      add("quit", "danger"); box.append(row);
    }
    li.append(box);
  }
  box.querySelectorAll("dd").forEach(d => { d.textContent = d.dataset.m === "gpu" && !snap.gpu_by_process ? "–" : show(g, d.dataset.m); });
}

function confirmBox(title, body, yes) {
  const d = $("#ask"), [no, ok] = d.querySelectorAll("button");
  $("h3", d).textContent = title; $("p", d).textContent = body; no.textContent = T.cancel; ok.textContent = yes;
  d.returnValue = ""; d.showModal(); no.focus();
  return new Promise(r => { no.onclick = () => d.close("no"); ok.onclick = () => d.close("yes"); d.onclose = () => r(d.returnValue === "yes"); });
}

async function act(g, action) {
  const name = nameOf(g);
  if (action === "quit" && !await confirmBox(T.askQuit(name), g.kind === "training" ? T.askTraining(g.count, age(g.started)) : T.askQuitBody(g.count), T.quit)) return;
  if (action === "yield" && !os.yield_reversible && !await confirmBox(T.askYield(name), T.askYieldBody, T.yield)) return;
  try { await invoke("act", { group: g.id, action }); } catch (e) { toast((e === "gone" ? T.gone : T.failed)(name)); }
  await poll();
}

let toastTimer;
function toast(text) { const t = $("#toast"); t.textContent = text; t.classList.add("on"); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("on"), 3500); }

function render(force) {
  if (!snap) return;
  document.querySelectorAll("[data-m][aria-pressed],.tabs button").forEach(b => b.setAttribute("aria-pressed", b.dataset.m === metric));
  gauges(); training(); list(force);
  tank.update(snap, snap.groups, metric, picked, { name: nameOf, value: g => show(g, metric), p: T.pcore, e: T.ecore, c: T.cores });
  if (force && picked) document.querySelector("#list .on")?.scrollIntoView({ block: "nearest" });
}

function loadIcons() {
  for (const g of [...snap.groups].sort(byMetric("mem"))) {
    if (!g.icon || tank.icons.has(g.icon)) continue;
    tank.icons.set(g.icon, null);
    invoke("icon", { path: g.icon }).then(src => { if (!src) return; const i = new Image(); i.onload = () => tank.icons.set(g.icon, i); i.src = src; }).catch(() => {});
  }
}

let polling = false;
async function poll() {
  if (polling) return; polling = true;
  try {
    snap = await invoke("snapshot");
    const now = Date.now(), cpu = snap.cores.reduce((a, c) => a + c.load, 0) / snap.cores.length;
    history.push({ t: now, v: [cpu, snap.mem_used / snap.mem_total, snap.gpu ?? 0] });
    history = history.filter(p => now - p.t <= SPAN);
    loadIcons(); render(false);
  } catch (e) { console.error(e); toast(T.noRead); } finally { polling = false; }
}
async function run() { await poll(); setTimeout(run, document.hidden ? 8000 : 2000); }

document.querySelectorAll(".tabs button").forEach(b => b.onclick = () => { metric = localStorage.metric = b.dataset.m; render(true); });
$("#find").oninput = () => render(true);
const chooseLang = () => { $("#lang").value = localStorage.lang || "auto"; setLang(pickLang(localStorage.lang, os.locale, Intl.DateTimeFormat().resolvedOptions().timeZone)); };
$("#lang").onchange = e => { if (e.target.value === "auto") delete localStorage.lang; else localStorage.lang = e.target.value; chooseLang(); };
$("#list").onpointerenter = () => overList = true; $("#list").onpointerleave = () => overList = false;
addEventListener("keydown", e => { if (e.key === "Escape" && picked && !$("#ask").open) { picked = null; render(false); } });
document.addEventListener("visibilitychange", () => { if (!document.hidden) poll(); });
invoke("info").then(i => { os = i; chooseLang(); run(); });
