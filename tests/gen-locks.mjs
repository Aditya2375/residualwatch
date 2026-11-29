// writes tests/locks.json (sha256 of the shipped data files). Run by hand after an intended data change, then review the diff.
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
const dir = new URL("../docs/data/", import.meta.url);
const o = {};
for (const f of readdirSync(dir).sort()) o[f] = createHash("sha256").update(readFileSync(new URL(f, dir))).digest("hex");
writeFileSync(new URL("./locks.json", import.meta.url), JSON.stringify(o, null, 1) + "\n");
