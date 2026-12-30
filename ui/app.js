"use strict";

let os = {}, snap = null, metric = localStorage.metric || "cpu", picked = null;
let history = [], order = [], overList = false;
const SPAN = 120_000;

const fan = new Fan($("#fan"), toast);
// Machines without a working 3D graphics chip get the flat city instead.
let flat = !Chip.works(), city; const onPick = id => { picked = id; render(true); };
try { if (!flat) city = new Chip($("#city"), onPick); } catch (e) { console.error(e); flat = true; const c = $("#city>canvas"); c.replaceWith(c.cloneNode()); $("#tags")?.remove(); }
if (flat) city = new City($("#city"), onPick);
document.body.dataset.view = flat ? "flat" : "chip";

function setLang(l) {
  useLang(l);
  $("#lang").options[0].textContent = T.auto; $("#lang").setAttribute("aria-label", T.language); $("#lang").title = T.language; $("#find").placeholder = T.find; $("#find").setAttribute("aria-label", T.find);
  $("#open").textContent = $("#panel").hidden ? T.list : T.hideList; $("#legend").textContent = T.legend; $("#theme").setAttribute("aria-label", T.background); $("#theme").title = T.background;
  [...$("#theme").options].forEach(o => o.textContent = T.themes[o.value]);
  fan.draw();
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
  [C, M, G].forEach((e, i) => spark($("canvas", e), i, getComputedStyle(document.body).getPropertyValue("--ink")));
}

function spark(c, i, color) {
  const d = devicePixelRatio || 1, w = c.clientWidth, h = c.clientHeight; if (!w) return;
  c.width = w * d; c.height = h * d; const x = c.getContext("2d"); x.scale(d, d);
  const now = history.at(-1).t, X = p => w - 2 - (now - p.t) / SPAN * (w - 2), Y = p => h - 1 - p.v[i] * (h - 4);
  x.beginPath(); history.forEach((p, k) => k ? x.lineTo(X(p), Y(p)) : x.moveTo(X(p), Y(p)));
  x.strokeStyle = color; x.lineWidth = 2; x.lineJoin = "round"; x.stroke();
  x.lineTo(X(history.at(-1)), h); x.lineTo(X(history[0]), h); x.globalAlpha = .18; x.fillStyle = color; x.fill();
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
  const starved = !g.paused && n && mean < .85 && load > .88, rival = starved && [...snap.groups].filter(o => o.controllable && !o.yielding && o.kind !== "training" && o.cpu > .3).sort(byMetric("cpu"))[0];
  let say = g.paused ? T.pausedTraining : !n ? T.waiting : mean >= .85 ? T.full : starved ? T.starved(pct(mean)) : T.slack(pct(mean));
  if (rival) say += " " + T.rival(nameOf(rival), num(rival.cpu));
  box.append(el("p", "say", say));
  if (os.can_pause && g.controllable) { const b = el("button", g.paused ? "go" : "hold", g.paused ? T.resumeTraining : T.pauseTraining); b.title = T.pauseTip; b.onclick = () => act(g, g.paused ? "resume" : "pause"); box.append(b); }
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
    const img = city.icons.get(g.icon);
    if (img?.width && $(".dot", li)) $(".dot", li).replaceWith(face(g));
    if ($(".dot", li)) $(".dot", li).textContent = nameOf(g)[0].toUpperCase();
    $(".n", li).textContent = $(".n", li).title = nameOf(g); $(".v", li).textContent = show(g, metric);
    $(".d", li).textContent = detail(g);
    $(".t i", li).style.width = Math.min(100, g[metric] / max * 100) + "%";
    const on = g.id === picked; li.classList.toggle("on", on); $(".item", li).setAttribute("aria-pressed", on);
  });
  old.forEach(li => li.remove());
}

function face(g) {
  const img = city.icons.get(g.icon);
  if (img?.width) { const i = el("img"); i.src = img.src; i.alt = ""; return i; }
  const d = el("span", "dot", nameOf(g)[0].toUpperCase()); d.style.background = g.kind === "training" ? "#F0A03A" : colorOf(g); return d;
}

/* Details and actions for the picked app, placed beside its district. */
function card() {
  $("#fan").classList.toggle("open", picked === "fan");
  if (picked === "fan" && !flat && fan.now) { $("#card").hidden = true; return; }
  const box = $("#card"), rest = picked === "rest", g = rest ? city.apps.find(a => a.id === "rest")?.g : snap.groups.find(g => g.id === picked);
  if (!g) { picked = null; box.hidden = true; return; }
  const key = [picked, lang, g.controllable, g.paused, g.yielding, !!city.icons.get(g.icon)?.width].join();
  if (box.hidden || box.dataset.key !== key) {
    box.dataset.key = key; box.hidden = false;
    const head = el("header"), dl = el("dl"); head.append(face(g), el("h3", "", nameOf(g)), el("p")); $("h3", head).title = nameOf(g);
    for (const [m, n] of [["cpu", "CPU"], ["mem", "RAM"], ["gpu", "GPU"]]) { const d = el("div"), v = el("dd"); v.dataset.m = m; d.append(el("dt", "", n), v); dl.append(d); }
    box.replaceChildren(head, dl);
    if (g.controllable) {
      const row = el("div", "row"), add = (a, cls, tip) => { const b = el("button", cls, T[a]); if (tip) b.title = tip; b.onclick = () => act(snap.groups.find(x => x.id === g.id) ?? g, a); row.append(b); };
      if (!g.yielding) add("yield", "", T.yieldTip); else if (os.yield_reversible) add("restore");
      // Freezing a windowed app only makes it look crashed, so pausing is for scripts.
      if (os.can_pause && (g.kind === "script" || g.kind === "training" || g.paused)) add(g.paused ? "resume" : "pause", "", T.pauseTip);
      add("quit", "danger"); box.append(row);
    }
  }
  const p = $("header p", box); p.textContent = p.title = detail(g);
  box.querySelectorAll("dd").forEach(d => { d.textContent = d.dataset.m === "gpu" && !snap.gpu_by_process ? "–" : show(g, d.dataset.m); });
  const [x, y] = city.spot(picked, box.offsetWidth, box.offsetHeight); box.style.transform = `translate(${x | 0}px,${y | 0}px)`;
}

const detail = g => [g.paused ? T.paused : g.yielding ? T.yielding : null, g.tabs ? T.tabs(g.tabs) : g.count ? T.procs(g.count) : T.unlisted].filter(Boolean).join(", ");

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
  gauges(); if (!$("#panel").hidden) { training(); list(force); }
  city.picked = picked;
  city.update(snap, { text: lang, name: nameOf, short: g => g.id === "sys:" ? T.systemShort : g.id === "sys:other" ? T.kernelShort : nameOf(g), p: T.pcores, e: T.ecores, c: T.allCores, fan: T.fan, free: T.free(mem(Math.max(0, snap.mem_total - snap.mem_used))), paused: T.paused, core: (i, c) => T.oneCore(i + 1, c.performance, pct(c.load)) });
  card();
  if (force && picked) document.querySelector("#list .on")?.scrollIntoView({ block: "nearest" });
}

let polling = false;
async function poll() {
  if (polling) return; polling = true;
  try {
    snap = await invoke("snapshot");
    const now = Date.now(), cpu = snap.cores.reduce((a, c) => a + c.load, 0) / snap.cores.length;
    history.push({ t: now, v: [cpu, snap.mem_used / snap.mem_total, snap.gpu ?? 0] });
    history = history.filter(p => now - p.t <= SPAN);
    loadIcons(city, snap.groups); render(false); await fan.poll();
    if (!flat) city.setFan(fan.now); else city.rpm = fan.now?.rpm.length ? fan.now.rpm.reduce((a, b) => a + b, 0) / fan.now.rpm.length : 0;
  } catch (e) { console.error(e); toast(T.noRead); } finally { polling = false; }
}
async function run() { await poll(); setTimeout(run, document.hidden ? 8000 : 2000); }

document.querySelectorAll(".tabs button").forEach(b => b.onclick = () => { metric = localStorage.metric = b.dataset.m; render(true); });
$("#find").oninput = () => render(true);
const chooseLang = () => { $("#lang").value = localStorage.lang || "auto"; setLang(currentLang(os.locale)); };
$("#lang").onchange = e => { if (e.target.value === "auto") delete localStorage.lang; else localStorage.lang = e.target.value; chooseLang(); };
function useTheme(name) { document.body.dataset.theme = localStorage.look = $("#theme").value = name; city.theme(name); if (snap) render(false); }
$("#theme").onchange = e => useTheme(e.target.value);
$("#open").onclick = () => { $("#panel").hidden = !$("#panel").hidden; localStorage.list = $("#panel").hidden ? "" : "open"; $("#open").textContent = $("#panel").hidden ? T.list : T.hideList; requestAnimationFrame(() => render(true)); };
$("#list").onpointerenter = () => overList = true; $("#list").onpointerleave = () => overList = false;
addEventListener("keydown", e => { if (e.key === "Escape" && picked && !$("#ask").open) { picked = null; render(false); } });
document.addEventListener("visibilitychange", () => { if (!document.hidden) poll(); });
invoke("info").then(i => { os = i; $("#panel").hidden = !localStorage.list; useTheme(localStorage.look === "day" ? "day" : "night"); chooseLang(); run(); });
