import { readFileSync } from "node:fs";
import * as E from "../docs/eval.js";
const f = (n) => readFileSync(new URL("../docs/data/" + n, import.meta.url));
export function data() {
  const meta = JSON.parse(f("meta.json").toString("utf8"));
  const bytes = Object.fromEntries(E.METHODS.map((m) => [m, new Uint8Array(f(`scores_${m}.bin`))]));
  return E.load(meta, bytes);
}
export function tables(d) {
  return { methods: E.methodsTable(d), random: E.randomRow(d), sweep: E.sweepTable(d), classes: E.classTable(d), boot: E.bootTable(d), split: E.splitTable(d), overlap: E.overlapRow(d) };
}
