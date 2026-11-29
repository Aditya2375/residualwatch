import { readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { data, tables } from "./lib.mjs";
import * as E from "../docs/eval.js";
let failed = 0;
const ok = (c, n) => { if (!c) { failed++; console.error("FAIL " + n); } };
const rd = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const exp = JSON.parse(rd("./expected.json")), locks = JSON.parse(rd("./locks.json")), leak = JSON.parse(rd("./leakage.json"));

// the shipped files are exactly the locked ones
const files = readdirSync(new URL("../docs/data/", import.meta.url)).sort();
ok(JSON.stringify(files) === JSON.stringify(Object.keys(locks).sort()), "data directory holds exactly the locked files");
for (const f of files) ok(createHash("sha256").update(readFileSync(new URL("../docs/data/" + f, import.meta.url))).digest("hex") === locks[f], "sha256 of docs/data/" + f);

// tables computed in JavaScript equal the ones the Python build computed separately
const d = data(), t = tables(d);
for (const k of Object.keys(t)) ok(JSON.stringify(t[k]) === JSON.stringify(exp[k]), "table " + k + " equals the Python build");
// settings chosen on dev: the shipped dev F1 of each chosen setting matches the offline grid row
for (const [m, f1] of exp.devf1) { const c = d.meta.chosen[m], row = d.meta.grid.find((r) => r[0] === m && r[1] === c.L && r[2] === c.span); ok(row && row[5] === f1 && row[3] === c.k && row[4] === c.m, "grid row of chosen " + m); }
for (const c of d.ch) ok(c.cls.length === c.seq.length, "one class per labelled anomaly in " + c.id);
for (const r of exp.split) ok(r[3] + r[4] === r[2], "point plus contextual equals the labelled total for " + r[0]);
ok(d.meta.grid.length === 15, "15 settings in the offline grid");
// data shape
ok(d.ch.length === 81 && !d.ch.some((c) => c.id === "T-10"), "81 labelled channels, T-10 left out");
ok(d.ch.reduce((s, c) => s + c.seq.length, 0) === 104, "104 labelled anomalies after merging the P-2 pair (105 listed)");
ok(d.ch.filter((c) => c.split === "dev").length === 40 && d.ch.filter((c) => c.split === "held").length === 41, "40 dev and 41 held-out channels");
for (const c of d.ch) for (const [a, b] of c.seq) ok(0 <= a && a <= b && b < c.n, "range inside the test length for " + c.id);
const mx = Math.max(...E.METHODS.map((m) => d.bytes[m].reduce((a, b) => (b > a ? b : a), 0)));
ok(mx <= 255, "score bytes fit");

// README: every table row verbatim, mandated wording present, wording that must not appear absent
const md = rd("../README.md");
const row = (r) => `| ${r.join(" | ")} |`;
for (const r of exp.methods) ok(md.includes(row([E.NAMES[r[0]], ...r.slice(1)])), "README methods row " + r[0]);
for (const k of ["sweep", "classes", "boot", "split"]) for (const r of exp[k]) ok(md.includes(row(r)), "README " + k + " row " + r[0]);
ok(md.includes(row(["same alerts at a random shift (mean of 200)", ...exp.random])), "README random row");
for (const p of [
  "Real spacecraft telemetry per the dataset's authors", "mumubai1021/telemanom", "created 2026-11-23, third party", "could not check it byte for byte",
  "The mirror declares bsd-3-clause", "Apache 2.0 on its README badge", "Neither states a data licence, so the data terms are not clear",
  "Detecting Spacecraft Anomalies Using LSTMs and Nonparametric Dynamic Thresholding", "arxiv.org/abs/1802.04431", "github.com/khundman/telemanom",
  "not endorsed by NASA, JPL or Caltech", "separate terms", "If the maintainers state different terms",
  `${leak.repeated} of ${leak.windows.toLocaleString("en-US")}`, `${leak.test_starts_where_train_ends} channels`, "df0070adc291439501774134690c4386e42c2f77",
  "104 labelled anomalies", "T-10", "P-2", `both find ${exp.overlap[0]}`, `all three find ${exp.overlap[2]}`, `${exp.overlap[3]} anomalies are found by at least one`, "216 settings tried on dev", "72 for each baseline",
]) ok(md.includes(p), "README phrase: " + p);
ok(!/public domain|CC0/i.test(md) && !/BSD-licensed|Apache-licensed/i.test(md), "README does not call the data BSD, Apache or public domain");
const html = rd("../docs/index.html");
for (const p of ["Real spacecraft telemetry per the dataset's authors", "created 2026-11-23, third party", "the data terms are not clear", "Not endorsed by NASA, JPL or Caltech", "separate terms"]) ok(html.includes(p), "page phrase: " + p);
ok(!/public domain|CC0/i.test(html), "page does not claim public domain");
ok(html.includes(`${leak.repeated} of ${leak.windows.toLocaleString("en-US")}`) && html.includes(`${leak.test_starts_where_train_ends} channels`), "page leak numbers match tests/leakage.json");

console.log(failed ? `parity: ${failed} FAILURES` : "parity: all locks hold");
process.exit(failed ? 1 : 0);
