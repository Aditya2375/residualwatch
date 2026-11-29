import { readFileSync } from "node:fs";
import * as E from "../docs/eval.js";
let failed = 0;
const ok = (c, n) => { if (!c) { failed++; console.error("FAIL " + n); } };
const eq = (a, b, n) => ok(JSON.stringify(a) === JSON.stringify(b), n + " got " + JSON.stringify(a) + " want " + JSON.stringify(b));
const V = JSON.parse(readFileSync(new URL("./vectors.json", import.meta.url), "utf8"));

// the same vectors are checked by tools/test_build.py against the Python implementation
const q = Uint8Array.from([0, 5, 5, 0, 5, 0, 5, 5, 5]);
eq(E.segments(q, 4, 2), V.segs.k4m2, "segments min run 2");
eq(E.segments(q, 4, 1), V.segs.k4m1, "segments min run 1");
eq(E.segments(q, 5, 1), V.segs.k5m1, "a score equal to the threshold is not an alert");
eq(E.segments(new Uint8Array(0), 1, 1), [], "empty series");
eq(E.segments(Uint8Array.from([9, 9]), 1, 3), [], "a run shorter than the minimum is dropped");
eq(E.hits([[1, 2], [6, 8]], [[2, 3], [10, 11]]), V.hits[0], "hits one of two");
eq(E.hits([[1, 2]], [[3, 4]]), V.hits[1], "adjacent ranges do not overlap");
eq(E.hits([[1, 3]], [[3, 4]]), V.hits[2], "ranges sharing one step overlap");
const r = E.mulberry32(1000); eq([0, 1, 2, 3, 4].map(() => r()), V.mulberry_1000, "mulberry32 seed 1000 matches Python");
const r2 = E.mulberry32(77); eq([0, 1, 2].map(() => r2()), V.mulberry_77, "mulberry32 seed 77 matches Python");

// scoring
eq(E.scoreOf([0, 0, 0, 0, 10]), { rec: 0, prec: 0, f1: 0 }, "no events, no alerts");
eq(E.scoreOf([4, 2, 0, 0, 10]), { rec: 0.5, prec: 0, f1: 0 }, "no alerts means precision 0");
const s = E.scoreOf([4, 2, 4, 2, 10]); ok(s.rec === 0.5 && s.prec === 0.5 && s.f1 === 0.5, "f1 of 0.5 and 0.5");
eq(E.sum([[1, 2, 3, 4, 5], [10, 20, 30, 40, 50]]), [11, 22, 33, 44, 55], "sum");
eq(E.pool([1, 9, 3, 2], 2), [9, 3], "pool takes the max");
eq(E.pool([4], 3), [4, 0, 0], "pool of a short series");

// a small world: channel a (held) has two events, the detector catches one and raises one false alert
function mk(chans, chosen) {
  const meta = { chosen, channels: [] }, bytes = Object.fromEntries(E.METHODS.map((m) => [m, []]));
  let off = 0;
  for (const c of chans) { meta.channels.push({ id: c.id, sc: "T", n: c.n, off, seq: c.seq, cls: c.cls, split: c.split }); for (const m of E.METHODS) bytes[m].push(...(c.scores[m] ?? new Array(c.n).fill(0))); off += c.n; }
  return E.load(meta, Object.fromEntries(E.METHODS.map((m) => [m, Uint8Array.from(bytes[m])])));
}
const ch = { ridge: { k: 5, m: 2 }, persist: { k: 5, m: 2 }, level: { k: 5, m: 2 } };
const hi = (n, spans) => { const a = new Array(n).fill(0); for (const [x, y] of spans) for (let i = x; i <= y; i++) a[i] = 100; return a; };
const world = mk([
  { id: "a", n: 100, seq: [[10, 20], [50, 60]], cls: ["point", "contextual"], split: "held", scores: { ridge: hi(100, [[12, 15], [80, 85]]), persist: hi(100, [[0, 99]]) } },
  { id: "b", n: 50, seq: [[5, 6]], cls: ["point"], split: "held", scores: { ridge: hi(50, [[5, 5]]) } },
  { id: "c", n: 40, seq: [[1, 2]], cls: ["point"], split: "dev", scores: { ridge: hi(40, [[1, 2]]) } },
], ch);
eq(E.tally(world.ch[0], "ridge", 5, 2), [2, 1, 2, 1, 100], "tally on channel a");
eq(E.tally(world.ch[1], "ridge", 5, 2), [1, 0, 0, 0, 50], "a one-step alert is below the minimum run of 2");
eq(E.methodsTable(world)[0], ["ridge", 3, 1, 2, 1, 33.3, 50, 40, 2 * 0 + Math.floor(((2 - 1) / 150) * 1e6 + 0.5) / 10], "methods table counts held channels only");
eq(E.methodsTable(world)[1].slice(0, 5), ["persist", 3, 2, 1, 1], "an alert over all of channel a catches both its events and nothing elsewhere");
eq(E.methodsTable(world)[2].slice(1, 3), [3, 0], "no alerts, nothing detected");
eq(E.classTable(world), [["point", 2, 1, 50], ["contextual", 1, 0, 0]], "classes");
eq(E.sweepTable(world)[0].slice(0, 3), [2, 2, 1], "sweep at k=2 uses the same alerts");
eq(E.splitTable(world), [["dev", 1, 1, 1, 0, 40], ["held", 2, 3, 2, 1, 150]], "split table");
eq(E.randomRow(world).length, 2, "random row has two numbers");
const wfull = mk([{ id: "z", n: 60, seq: [[10, 12]], cls: ["point"], split: "held", scores: { ridge: hi(60, [[0, 59]]) } }], ch);
eq(E.randomRow(wfull), [100, 100], "alerts covering the whole series stay on the label after any shift");
const same = mk([{ id: "p", n: 30, seq: [[3, 5]], cls: ["point"], split: "held", scores: { ridge: hi(30, [[3, 5]]), persist: hi(30, [[3, 5]]), level: hi(30, [[3, 5]]) } }, { id: "q", n: 30, seq: [[3, 5]], cls: ["point"], split: "held", scores: { ridge: hi(30, [[3, 5]]), persist: hi(30, [[3, 5]]), level: hi(30, [[3, 5]]) } }], ch);
eq(E.bootTable(same).map((r) => r.slice(1)), [[0, 0, 0], [0, 0, 0]], "identical detectors differ by exactly zero in every resample");
const better = mk(Array.from({ length: 8 }, (_, i) => ({ id: "w" + i, n: 30, seq: [[3, 5]], cls: ["point"], split: "held", scores: { ridge: hi(30, [[3, 5]]), persist: hi(30, [[20, 25]]), level: hi(30, [[20, 25]]) } })), ch);
const bt = E.bootTable(better); ok(bt[0][1] === 100 && bt[0][2] === 100 && bt[0][3] === 100, "a perfect detector against a useless one: +100 in every resample");
ok(bt[0][2] <= bt[0][1] && bt[0][1] <= bt[0][3], "interval brackets the point estimate");
let threw = false; try { E.load({ channels: [{ n: 5 }] }, { ridge: new Uint8Array(4), persist: new Uint8Array(5), level: new Uint8Array(5) }); } catch { threw = true; }
ok(threw, "load rejects a score file of the wrong length");
const cv = E.channelView(world, "a", "ridge", 5, 2); eq([cv.detected, cv.events, cv.segs.length, cv.hitAlerts], [1, 2, 2, 1], "channel view");

// found by mutation testing
eq([E.rnd1(-0.0005), E.rnd1(0.0005), E.rnd1(-0.0004), E.pct(0.0005), E.pct(0.5)], [-0.1, 0.1, 0, 0.1, 50], "rounding is half away from zero for signed values, half up for percents");
eq(E.hits([[4, 5]], [[2, 4]]), [1, 1], "an alert that starts on the last step of a label overlaps it");
eq(world.ch[0].q.ridge.length, 100, "each channel gets exactly n score bytes");
eq(world.ch[1].q.ridge.length, 50, "second channel's slice has the right length");
eq([E.kqOf(0.57), E.kqOf(2.3)], [6, 23], "threshold to byte rounds to nearest");
const worse = mk(Array.from({ length: 8 }, (_, i) => ({ id: "v" + i, n: 30, seq: [[3, 5]], cls: ["point"], split: "held", scores: { ridge: hi(30, [[20, 25]]), persist: hi(30, [[3, 5]]), level: hi(30, [[3, 5]]) } })), ch);
eq(E.bootTable(worse).map((r) => r.slice(1)), [[-100, -100, -100], [-100, -100, -100]], "negative differences are rounded and signed correctly");
eq(E.channelView(world, "b", "ridge", 5, 2).segs, [], "channel view applies the minimum run it is given");
eq(E.channelView(world, "b", "ridge", 5, 1).segs, [[5, 5]], "channel view with a minimum run of 1 keeps a one-step alert");

console.log(failed ? `unit: ${failed} FAILURES` : "unit: all pass");
process.exit(failed ? 1 : 0);
