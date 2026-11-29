import * as E from "./eval.js";
const $ = (sel) => document.querySelector(sel);
const SVGNS = "http://www.w3.org/2000/svg";
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) { if (k === "text") el.textContent = v; else el.setAttribute(k, v); }
  for (const kid of kids.flat(9)) if (kid !== null && kid !== undefined) el.append(kid);
  return el;
}
function sv(tag, attrs = {}) { const el = document.createElementNS(SVGNS, tag); for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v)); return el; }
function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); }
function into(sel, ...kids) { const el = $(sel); clear(el); el.append(...kids.flat(9).filter((k) => k !== null && k !== undefined)); return el; }

// ---------- data (same-origin files under data/ only) ----------
let D = null;
async function raw(name, json) { const r = await fetch("data/" + name); if (!r.ok) throw new Error(name + " " + r.status); return json ? r.json() : r.arrayBuffer(); }
async function loadData() {
  if (!D) {
    const [m, ...bs] = await Promise.all([raw("meta.json", true), ...E.METHODS.map((x) => raw(`scores_${x}.bin`))]);
    D = E.load(m, Object.fromEntries(E.METHODS.map((x, i) => [x, new Uint8Array(bs[i])])));
  }
  return D;
}

// ---------- playground ----------
const S = { id: null, m: "ridge", k: null, run: null };
let ready = false;
function chosen() { return D.meta.chosen[S.m]; }
async function draw() {
  const d = await loadData();
  if (!ready) {
    ready = true;
    for (const g of ["held", "dev"]) $("#ch-select").append(h("optgroup", { label: g === "held" ? "held-out channels" : "dev channels" }, d.ch.filter((c) => c.split === g).map((c) => h("option", { value: c.id, text: `${c.id}  ${c.sc}  ${c.seq.length} labelled` }))));
    for (const m of E.METHODS) $("#m-select").append(h("option", { value: m, text: E.NAMES[m] }));
    for (const r of [1, 5, 20]) $("#run-select").append(h("option", { value: String(r), text: String(r) }));
    const on = () => { S.id = $("#ch-select").value; S.m = $("#m-select").value; S.k = +$("#k-range").value; S.run = +$("#run-select").value; render(); };
    for (const s of ["#ch-select", "#m-select", "#k-range", "#run-select"]) $(s).addEventListener("input", on);
    $("#m-select").addEventListener("change", () => { S.m = $("#m-select").value; S.k = chosen().k; S.run = chosen().m; sync(); render(); });
    $("#reset").addEventListener("click", () => { S.k = chosen().k; S.run = chosen().m; sync(); render(); });
  }
  if (S.id === null) S.id = d.ch.find((c) => c.split === "held" && c.seq.length > 0).id;
  if (S.k === null) { S.k = chosen().k; S.run = chosen().m; }
  sync(); render();
}
function sync() { $("#ch-select").value = S.id; $("#m-select").value = S.m; $("#k-range").value = String(S.k); $("#run-select").value = String(S.run); }
function render() {
  const d = D, v = E.channelView(d, S.id, S.m, S.k, S.run), c = v.ch;
  $("#k-val").textContent = String(S.k);
  into("#status",
    ...[["split", c.split], ["steps", c.n], ["labelled", v.events], ["detected", v.detected], ["alerts", v.segs.length], ["false alerts", v.segs.length - v.hitAlerts]].map(([k, x]) => h("span", { class: "chip", text: `${k} ${x}` })));
  $("#ch-title").textContent = `${c.id} (${c.sc}), ${E.NAMES[S.m]}`;
  const W = 600, H = 150, pad = 8, cols = E.pool(c.q[S.m], W), svg = sv("svg", { viewBox: `0 0 ${W} ${H + 18}`, role: "img", "aria-label": `Score of channel ${c.id} over time with labelled anomalies and alerts`, class: "plot" });
  const x = (i) => (i * W) / c.n, y = (q) => H - pad - (Math.min(q, 255) / 255) * (H - 2 * pad);
  for (const [a, b] of c.seq) svg.append(sv("rect", { x: x(a), y: 0, width: Math.max(2, x(b + 1) - x(a)), height: H, class: "band" }));
  svg.append(sv("line", { x1: 0, x2: W, y1: y(E.kqOf(S.k)), y2: y(E.kqOf(S.k)), class: "thr" }));
  svg.append(sv("polyline", { points: cols.map((q, i) => `${i + 0.5},${y(q).toFixed(1)}`).join(" "), class: "line" }));
  for (const [a, b] of v.segs) svg.append(sv("rect", { x: x(a), y: H + 4, width: Math.max(2, x(b + 1) - x(a)), height: 10, class: "alert" }));
  into("#trace", svg);
  $("#trace-note").textContent = `Scores above 25.5 robust units are cut off at the top. Test steps: ${c.n}. A labelled band counts as detected if any alert touches it.`;
  history.replaceState(null, "", `#play/${S.id}`);
}

// ---------- results ----------
async function results() {
  const d = await loadData();
  const table = (title, head, rows, note) => [h("h2", { text: title }), h("div", { class: "table-scroll" }, h("table", {}, h("thead", {}, h("tr", {}, head.map((t) => h("th", { text: t })))), h("tbody", {}, rows.map((r) => h("tr", {}, r.map((c) => h("td", { text: String(c) }))))))), note ? h("p", { class: "fine", text: note }) : null];
  const nm = (r) => [E.NAMES[r[0]], ...r.slice(1)], out = [];
  const C = d.meta.chosen;
  out.push(...table("1. Dev and held-out channels", ["Group", "Channels", "Labelled anomalies", "Point", "Contextual", "Test steps"], E.splitTable(d), "A seeded shuffle of the 81 labelled channels. The settings were chosen on dev only."));
  out.push(...table("2. Settings tried on dev (computed offline)", ["Detector", "Window", "Smoothing span", "Best threshold", "Best min run", "Dev F1 %"], d.meta.grid.map((r) => [E.NAMES[r[0]], r[1] || "none", r[2], r[3], r[4], r[5]]), "Window is the number of past values. Per setting the threshold and minimum run with the best dev F1 are shown. The ridge settings chosen sit at the top of both the window and smoothing grids."));
  out.push(...table("3. Held-out channels at the dev-chosen settings", ["Detector", "Labelled", "Detected", "Alerts", "Alerts on a label", "Recall %", "Precision %", "F1 %", "False alerts per 100k steps"], E.methodsTable(d).map(nm), `Chosen: ridge window ${C.ridge.L}, span ${C.ridge.span}, threshold ${C.ridge.k}, min run ${C.ridge.m}; persistence span ${C.persist.span}, threshold ${C.persist.k}, min run ${C.persist.m}; median distance span ${C.level.span}, threshold ${C.level.k}, min run ${C.level.m}. An all-normal detector has recall 0.`));
  const r = E.randomRow(d);
  out.push(...table("4. Random placement of the ridge alerts", ["Baseline", "Recall %", "Precision %"], [["same alerts at a random shift (mean of 200)", r[0], r[1]]], "Each channel's alerts are moved by a random circular shift, which keeps their number and length."));
  out.push(...table("5. Threshold sweep, ridge, held-out (not used to choose)", ["Threshold", "Alerts", "Detected", "Recall %", "Precision %", "F1 %"], E.sweepTable(d), "Shown so you can see how much the held-out result depends on the threshold. The threshold was chosen on dev."));
  out.push(...table("6. Point and contextual anomalies, ridge, held-out", ["Class", "Labelled", "Detected", "Recall %"], E.classTable(d), "The dataset's authors label each anomaly as point or contextual."));
  out.push(...table("7. Is the ridge better? F1 difference with a channel bootstrap", ["Comparison", "Difference, points", "95% low", "95% high"], E.bootTable(d), "1000 resamples of the 41 held-out channels. An interval that contains 0 means the difference is not distinguishable from zero here."));
  into("#results-grid", out);
}

// ---------- routing: #play/<channel> ----------
async function parse(hash) {
  const [tab, p] = hash.slice(1).split("/");
  if (tab !== "play" || p === undefined) return;
  const d = await loadData();
  if (d.ch.some((c) => c.id === p)) S.id = p;
}
let built = false;
function route() {
  const name = ["play", "results", "method"].includes(location.hash.slice(1).split("/")[0]) ? location.hash.slice(1).split("/")[0] : "play";
  if (name === "play") parse(location.hash).then(draw);
  if (name === "results" && !built) { built = true; results(); }
  for (const a of document.querySelectorAll("nav .tab")) a.classList.toggle("on", a.dataset.tab === name);
  for (const s of document.querySelectorAll(".panel")) s.classList.toggle("hidden", s.id !== `tab-${name}`);
}
route();
addEventListener("hashchange", route);
