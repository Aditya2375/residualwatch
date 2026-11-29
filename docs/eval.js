// Event-level scoring of anomaly detectors from stored score bytes. Pure functions, no DOM.
export const QSCALE = 10, KS = [2, 3, 4, 6, 8, 12, 16, 24], B = 1000, RANDOM_SEEDS = 200;
export const METHODS = ["ridge", "persist", "level"];
export const NAMES = { ridge: "ridge autoregression", persist: "previous value (persistence)", level: "distance from the train median" };

export function mulberry32(a) {
  a >>>= 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= (t + Math.imul(t ^ (t >>> 7), t | 61)) >>> 0;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const pct = (x) => Math.floor(x * 1000 + 0.5) / 10;
export const rnd1 = (x) => (x >= 0 ? Math.floor(x * 1000 + 0.5) : -Math.floor(-x * 1000 + 0.5)) / 10;

// meta: parsed meta.json, bytes: {method: Uint8Array of all channels' scores back to back}
export function load(meta, bytes) {
  for (const m of METHODS) if (!bytes[m] || bytes[m].length !== meta.channels.reduce((s, c) => s + c.n, 0)) throw new Error("score file does not match meta: " + m);
  return { meta, bytes, ch: meta.channels.map((c) => ({ ...c, q: Object.fromEntries(METHODS.map((m) => [m, bytes[m].subarray(c.off, c.off + c.n)])) })) };
}

// runs of q > kq that are at least m long, as [start, end] inclusive
export function segments(q, kq, m) {
  const out = [];
  let s = -1;
  for (let i = 0; i <= q.length; i++) {
    const on = i < q.length && q[i] > kq;
    if (on && s < 0) s = i;
    else if (!on && s >= 0) { if (i - s >= m) out.push([s, i - 1]); s = -1; }
  }
  return out;
}
export function hits(segs, seqs) {
  let det = 0, tp = 0;
  for (const [x, y] of seqs) if (segs.some(([s, e]) => s <= y && e >= x)) det++;
  for (const [s, e] of segs) if (seqs.some(([x, y]) => s <= y && e >= x)) tp++;
  return [det, tp];
}
export const kqOf = (k) => Math.round(k * QSCALE);
// per-channel tally [events, detected, alerts, alerts that hit, steps]
export function tally(ch, method, k, m) {
  const sg = segments(ch.q[method], kqOf(k), m), [d, t] = hits(sg, ch.seq);
  return [ch.seq.length, d, sg.length, t, ch.n];
}
export function sum(ts) { const r = [0, 0, 0, 0, 0]; for (const t of ts) for (let i = 0; i < 5; i++) r[i] += t[i]; return r; }
export function scoreOf(t) {
  const rec = t[0] ? t[1] / t[0] : 0, prec = t[2] ? t[3] / t[2] : 0;
  return { rec, prec, f1: rec + prec ? (2 * rec * prec) / (rec + prec) : 0 };
}
export const group = (d, name) => d.ch.filter((c) => c.split === name);

export function methodsTable(d) {
  return METHODS.map((m) => {
    const c = d.meta.chosen[m], t = sum(group(d, "held").map((x) => tally(x, m, c.k, c.m))), s = scoreOf(t);
    return [m, t[0], t[1], t[2], t[3], pct(s.rec), pct(s.prec), pct(s.f1), Math.floor(((t[2] - t[3]) / t[4]) * 1e6 + 0.5) / 10];
  });
}
export function randomRow(d) {
  const c = d.meta.chosen.ridge, held = group(d, "held");
  const base = held.map((x) => ({ ch: x, sg: segments(x.q.ridge, kqOf(c.k), c.m) }));
  let R = 0, P = 0;
  for (let sd = 0; sd < RANDOM_SEEDS; sd++) {
    const rng = mulberry32(1000 + sd);
    let det = 0, ev = 0, tp = 0, al = 0;
    for (const { ch, sg } of base) {
      const n = ch.n, sh = Math.floor(rng() * n);
      const moved = sg.map(([s, e]) => [(s + sh) % n, (e + sh) % n]);
      // s2 > e2 means the shifted alert wraps around the end: still one alert
      const over = (s2, e2, x, y) => (s2 <= e2 ? s2 <= y && e2 >= x : s2 <= y || e2 >= x);
      for (const [x, y] of ch.seq) if (moved.some(([s2, e2]) => over(s2, e2, x, y))) det++;
      for (const [s2, e2] of moved) if (ch.seq.some(([x, y]) => over(s2, e2, x, y))) tp++;
      ev += ch.seq.length; al += moved.length;
    }
    R += det / ev; P += al ? tp / al : 0;
  }
  return [pct(R / RANDOM_SEEDS), pct(P / RANDOM_SEEDS)];
}
export function sweepTable(d) {
  const c = d.meta.chosen.ridge, held = group(d, "held");
  return KS.map((k) => { const t = sum(held.map((x) => tally(x, "ridge", k, c.m))), s = scoreOf(t); return [k, t[2], t[1], pct(s.rec), pct(s.prec), pct(s.f1)]; });
}
export function classTable(d) {
  const c = d.meta.chosen.ridge, held = group(d, "held");
  return ["point", "contextual"].map((cl) => {
    let n = 0, det = 0;
    for (const x of held) {
      const sg = segments(x.q.ridge, kqOf(c.k), c.m);
      x.seq.forEach(([a, b], i) => { if (x.cls[i] === cl) { n++; if (sg.some(([s, e]) => s <= b && e >= a)) det++; } });
    }
    return [cl, n, det, pct(det / n)];
  });
}
export function bootTable(d) {
  const held = group(d, "held"), T = {};
  for (const m of METHODS) { const c = d.meta.chosen[m]; T[m] = held.map((x) => tally(x, m, c.k, c.m)); }
  const rng = mulberry32(77), nh = held.length, diffs = { persist: [], level: [] };
  for (let b = 0; b < B; b++) {
    const pick = Array.from({ length: nh }, () => Math.floor(rng() * nh)), fr = scoreOf(sum(pick.map((i) => T.ridge[i]))).f1;
    for (const o of Object.keys(diffs)) diffs[o].push(fr - scoreOf(sum(pick.map((i) => T[o][i]))).f1);
  }
  return Object.entries(diffs).map(([o, v]) => {
    v.sort((a, b) => a - b);
    return ["ridge minus " + o, rnd1(scoreOf(sum(T.ridge)).f1 - scoreOf(sum(T[o])).f1), rnd1(v[Math.floor(0.025 * B)]), rnd1(v[Math.floor(0.975 * B)])];
  });
}
export function splitTable(d) {
  return ["dev", "held"].map((g) => {
    const cs = group(d, g), cl = { point: 0, contextual: 0 };
    for (const c of cs) for (const x of c.cls) cl[x]++;
    return [g, cs.length, cs.reduce((s, c) => s + c.seq.length, 0), cl.point, cl.contextual, cs.reduce((s, c) => s + c.n, 0)];
  });
}
// one channel as the page draws it
export function channelView(d, id, method, k, m) {
  const c = d.ch.find((x) => x.id === id), sg = segments(c.q[method], kqOf(k), m), [det, tp] = hits(sg, c.seq);
  return { ch: c, segs: sg, detected: det, events: c.seq.length, hitAlerts: tp };
}
// max-pool a score array into `w` columns for drawing
export function pool(q, w) {
  const out = new Array(w).fill(0);
  for (let i = 0; i < q.length; i++) { const j = Math.min(w - 1, Math.floor((i * w) / q.length)); if (q[i] > out[j]) out[j] = q[i]; }
  return out;
}
// how many labelled anomalies two or three detectors both find on the held-out channels: [ridge and persistence, ridge and level, all three, any]
export function overlapRow(d) {
  const sets = {};
  for (const m of METHODS) {
    const c = d.meta.chosen[m], st = new Set();
    for (const ch of group(d, "held")) { const sg = segments(ch.q[m], kqOf(c.k), c.m); ch.seq.forEach(([x, y]) => { if (sg.some(([s, e]) => s <= y && e >= x)) st.add(ch.id + ":" + x + ":" + y); }); }
    sets[m] = st;
  }
  const both = (a, b) => [...a].filter((x) => b.has(x));
  return [both(sets.ridge, sets.persist).length, both(sets.ridge, sets.level).length, both(both(sets.ridge, sets.persist).reduce((s, x) => s.add(x), new Set()), sets.level).length, new Set([...sets.ridge, ...sets.persist, ...sets.level]).size];
}
