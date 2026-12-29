"use strict";
/* Helpers used by every other script. */
const invoke = window.__TAURI__.core.invoke;
const $ = (q, e = document) => e.querySelector(q);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
let T = STRINGS.en, lang = "en";
function useLang(l) { lang = l; T = STRINGS[l]; document.documentElement.lang = l; }
const currentLang = locale => pickLang(localStorage.lang, locale, Intl.DateTimeFormat().resolvedOptions().timeZone);

const num = (v, d = 1) => v.toLocaleString(lang, { minimumFractionDigits: d, maximumFractionDigits: d });
const pct = v => Math.round(v * 100) + "%";
const mem = b => b >= 2 ** 30 ? num(b / 2 ** 30) + " GB" : Math.round(b / 2 ** 20) + " MB";
const show = (g, m) => m === "cpu" ? `${num(g.cpu)} ${T.core}` : m === "mem" ? mem(g.mem) : pct(g.gpu);
const nameOf = g => g.id === "sys:" ? T.system : g.id === "sys:other" ? T.kernel : g.id === "rest" ? T.rest(g.apps) : g.name;
const age = t => {
  const s = Math.max(0, Date.now() / 1000 - t | 0), u = (v, k) => v + T[k];
  return s >= 86400 ? `${u(s / 86400 | 0, "d")} ${u(s % 86400 / 3600 | 0, "h")}` : s >= 3600 ? `${u(s / 3600 | 0, "h")} ${u(s % 3600 / 60 | 0, "m")}` : s >= 60 ? u(s / 60 | 0, "m") : u(s, "s");
};
const byMetric = m => (a, b) => b[m] - a[m] || b.mem - a.mem;
const cpuOf = s => s.cores.reduce((a, c) => a + c.load, 0) / s.cores.length;

function loadIcons(view, groups) {
  for (const g of [...groups].sort(byMetric("mem"))) {
    if (!g.icon || view.icons.has(g.icon)) continue;
    view.icons.set(g.icon, null);
    invoke("icon", { path: g.icon }).then(src => { if (!src) return; const i = new Image(); i.onload = () => view.icons.set(g.icon, i); i.src = src; }).catch(() => {});
  }
}
