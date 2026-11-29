import * as E from "../docs/eval.js";
import { data } from "./lib.mjs";
// browser end-to-end: serve docs/, drive the real page, assert the engine runs in-browser
// and the interactive flows work. needs @playwright/test.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { join, extname } from "node:path";
import { chromium } from "@playwright/test";

const root = new URL("..", import.meta.url).pathname;
const docs = join(root, "docs");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json", ".bin": "application/octet-stream" };
const server = createServer((req, res) => {
  const path = join(docs, req.url === "/" ? "index.html" : decodeURIComponent(req.url.split("?")[0]));
  let body;
  try { body = readFileSync(path); } catch { res.writeHead(404); res.end("nope"); return; }
  res.writeHead(200, { "content-type": MIME[extname(path)] || "application/octet-stream" });
  res.end(body);
});
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}/`;

let failed = 0;
function ok(cond, name) { if (cond) console.log("ok - " + name); else { failed++; console.error("FAIL " + name); } }

const D = data();
const NAMES = E.NAMES;
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const errors = [], reqs = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("request", (r) => reqs.push(r.url()));
  await page.goto(base);
  await page.waitForSelector("#status .chip:nth-child(6)", { timeout: 60000 });
  const chips = () => page.$$eval("#status .chip", (e) => e.map((x) => x.textContent));
  const want = (id, m, k, run) => { const v = E.channelView(D, id, m, k, run); return [`split ${v.ch.split}`, `steps ${v.ch.n}`, `labelled ${v.events}`, `detected ${v.detected}`, `alerts ${v.segs.length}`, `false alerts ${v.segs.length - v.hitAlerts}`]; };
  const setK = (v) => page.$eval("#k-range", (el, x) => { el.value = x; el.dispatchEvent(new Event("input", { bubbles: true })); }, String(v));
  ok(errors.length === 0, "page loads with no JS errors" + (errors.length ? ": " + errors[0] : ""));
  ok((await page.$$eval("#ch-select option", (o) => o.length)) === 81, "the channel list has 81 channels");
  ok((await page.$$eval("#m-select option", (o) => o.map((x) => x.value))).join() === "ridge,persist,level", "three detectors are listed");
  const def = D.ch.find((c) => c.split === "held" && c.seq.length > 0).id;
  ok((await page.$eval("#ch-select", (e) => e.value)) === def, "the default channel is the one Node picks");
  const C = D.meta.chosen;
  ok(JSON.stringify(await chips()) === JSON.stringify(want(def, "ridge", C.ridge.k, C.ridge.m)), "default chips equal Node at the chosen settings");
  ok(!/null|undefined|NaN/.test((await chips()).join(" ") + (await page.textContent("#ch-title"))), "no stray null, undefined or NaN on the playground");
  for (const [id, m, k, run] of [["A-1", "ridge", 16, 5], ["E-1", "persist", 4, 20], ["P-2", "level", 3.7, 1], ["T-4", "ridge", 2, 1], [D.ch[40].id, "ridge", 24, 20], [D.ch[80].id, "level", 8, 5]]) {
    await page.selectOption("#ch-select", id); await page.selectOption("#m-select", m); await setK(k); await page.selectOption("#run-select", String(run));
    await page.waitForFunction((t) => document.querySelector("#ch-title").textContent.startsWith(t), id, { timeout: 30000 });
    ok(JSON.stringify(await chips()) === JSON.stringify(want(id, m, k, run)), `${id} ${m} k=${k} run=${run}: chips equal Node`);
    const v = E.channelView(D, id, m, k, run), n = await page.evaluate(() => ({ band: document.querySelectorAll("svg.plot .band").length, alert: document.querySelectorAll("svg.plot .alert").length, line: document.querySelectorAll("svg.plot .line").length, thr: document.querySelectorAll("svg.plot .thr").length }));
    ok(n.band === v.events && n.alert === v.segs.length && n.line === 1 && n.thr === 1, `${id}: the plot draws ${v.events} bands and ${v.segs.length} alerts: ${JSON.stringify(n)}`);
  }
  await page.selectOption("#m-select", "persist");
  ok((await page.$eval("#k-range", (e) => e.value)) === String(C.persist.k) && (await page.$eval("#run-select", (e) => e.value)) === String(C.persist.m), "picking a detector loads its chosen settings");
  await setK(9); await page.click("#reset");
  ok((await page.$eval("#k-range", (e) => e.value)) === String(C.persist.k), "the reset button restores the chosen settings");
  ok((await page.$$eval("#trace svg *", (e) => e.length)) > 3 && (await page.$$eval("#trace img, #trace canvas", (e) => e.length)) === 0, "the plot is inline svg");
  const origin = new URL(base).origin;
  ok(reqs.every((u) => u.startsWith(origin + "/")), "every request goes to the same origin");
  ok(reqs.filter((u) => u.includes("/data/")).length === 4, "four data files are fetched");

  await page.click('[data-tab="results"]');
  await page.waitForSelector("#results-grid table", { timeout: 60000 });
  ok((await page.$$eval("#results-grid table", (t) => t.length)) === 7, "results lists seven tables");
  ok(!/null|undefined|NaN/.test(await page.textContent("#results-grid")), "results contain no null, undefined or NaN");
  const rows = await page.$$eval("#results-grid table", (t) => t.map((x) => [...x.querySelectorAll("tbody tr")].map((r) => [...r.children].map((c) => c.textContent))));
  const grid = D.meta.grid.map((r) => [NAMES[r[0]], r[1] || "none", r[2], r[3], r[4], r[5]]);
  [E.splitTable(D), grid, E.methodsTable(D).map((r) => [NAMES[r[0]], ...r.slice(1)]), [["same alerts at a random shift (mean of 200)", ...E.randomRow(D)]], E.sweepTable(D), E.classTable(D), E.bootTable(D)].forEach((t, i) => {
    const w = t.map((r) => r.map(String));
    ok(JSON.stringify(rows[i]) === JSON.stringify(w), `table ${i + 1} equals Node (all ${w.length} rows)`);
  });

  const dl = "A-1", d = await browser.newPage();
  await d.goto(base + "#play/" + dl); await d.waitForSelector("#status .chip:nth-child(6)", { timeout: 60000 });
  ok((await d.$eval("#ch-select", (e) => e.value)) === dl, "deep link selects the channel");
  await d.close();
  const f = await browser.newPage();
  await f.goto(base + "#play/zzz"); await f.waitForSelector("#status .chip:nth-child(6)", { timeout: 60000 });
  ok((await f.$eval("#ch-select", (e) => e.value)) === def && !/zzz/.test(await f.textContent("#ch-title")), "unknown deep-link channel falls back to the default");
  await f.close();

  const TAB_SEL = { "#results": "#results-grid table", "#method": "#tab-method dl", "#play": "#status .chip:nth-child(6)", ["#play/" + dl]: "#status .chip:nth-child(6)" };
  for (const [hash, tab] of [["#results", "results"], ["#method", "method"], ["#play/" + dl, "play"]]) {
    const c = await browser.newPage(); const errs = []; c.on("pageerror", (e) => errs.push(String(e)));
    await c.goto(base + hash); await c.waitForSelector(TAB_SEL[hash], { timeout: 60000 });
    const on = await c.$eval("nav .tab.on", (e) => e.dataset.tab), vis = await c.$$eval(".panel", (p) => p.filter((x) => !x.classList.contains("hidden")).map((x) => x.id));
    ok(on === tab && JSON.stringify(vis) === JSON.stringify(["tab-" + tab]) && errs.length === 0, `cold load of ${hash} shows only the ${tab} tab: ${on} ${vis}`);
    if (tab === "results") ok((await c.$$eval("#results-grid table", (t) => t.length)) === 7, "cold #results builds seven tables");
    await c.close();
  }

  for (const width of [1100, 390, 320]) for (const hash of Object.keys(TAB_SEL)) {
    const c = await browser.newPage({ viewport: { width, height: 800 } });
    await c.goto(base + hash); await c.waitForSelector(TAB_SEL[hash], { timeout: 60000 }); await c.waitForTimeout(200);
    const r = await c.evaluate(() => { const hd = document.querySelector("header").getBoundingClientRect().bottom, lede = document.querySelector(".panel:not(.hidden)").firstElementChild.getBoundingClientRect(); return { y: Math.round(scrollY), hd: Math.round(hd), top: Math.round(lede.top) }; });
    ok(r.y === 0 && r.top >= r.hd - 1, `cold ${hash} at ${width}px starts at the top, first paragraph below the header: ${JSON.stringify(r)}`);
    await c.close();
  }

  for (const width of [390, 320]) {
    const m = await browser.newPage({ viewport: { width, height: 800 } });
    for (const tab of ["play", "results", "method"]) {
      await m.goto(base + "#" + tab); await m.waitForSelector("#tab-" + tab + ":not(.hidden)");
      if (tab === "results") await m.waitForSelector("#results-grid table", { timeout: 60000 });
      if (tab === "play") await m.waitForSelector("#status .chip:nth-child(6)", { timeout: 60000 });
      const r = await m.evaluate((w) => {
        const out = [...document.querySelectorAll("body *")].filter((e) => !e.closest(".table-scroll, svg") && e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().right > w + 0.5).map((e) => e.tagName + "." + e.className + " " + Math.round(e.getBoundingClientRect().right));
        const tables = [...document.querySelectorAll("table")].filter((t) => t.offsetParent !== null && !t.closest(".table-scroll") && t.getBoundingClientRect().right > w + 0.5).length;
        return { out: out.slice(0, 3), tables, doc: document.documentElement.scrollWidth - document.documentElement.clientWidth };
      }, width);
      ok(r.out.length === 0 && r.doc <= 0 && r.tables === 0, `no overflow at ${width}px on #${tab}: ${JSON.stringify(r)}`);
    }
    await m.close();
  }
  await page.click('[data-tab="method"]');
  const meth = (await page.textContent("#tab-method")) + (await page.textContent("footer"));
  const must = ["Real spacecraft telemetry per the dataset's authors", "mumubai1021/telemanom", "created 2026-11-23, third party", "could not reach NASA's or Kaggle's copy", "Neither states a data licence, so the data terms are not clear", "Not endorsed by NASA, JPL or Caltech", "separate terms", "No telemetry values", "Hundman et al.", "1802.04431"];
  for (const p of must) ok(meth.includes(p), "method tab says: " + p);
  ok(!/public domain|CC0/i.test(meth), "method tab does not claim public domain");
} finally {
  await browser.close();
  server.close();
}
console.log(failed ? `browser: ${failed} FAILURES` : "browser: all flows pass");
process.exit(failed ? 1 : 0);
