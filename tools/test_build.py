"""Python side of the shared test vectors: the same numbers tests/unit.mjs checks in JavaScript."""
import json, os, sys
import numpy as np
sys.path.insert(0, os.path.dirname(__file__))
import build
V = json.load(open(os.path.join(os.path.dirname(__file__), "..", "tests", "vectors.json")))
fails = 0
def ok(c, n):
    global fails
    if not c: fails += 1; print("FAIL", n)
q = np.array([0, 5, 5, 0, 5, 0, 5, 5, 5], dtype=np.uint8)
ok([list(x) for x in build.segments(q, 4, 2)] == V["segs"]["k4m2"], "segments k4m2")
ok([list(x) for x in build.segments(q, 4, 1)] == V["segs"]["k4m1"], "segments k4m1")
ok([list(x) for x in build.segments(q, 5, 1)] == V["segs"]["k5m1"], "equal to threshold is not an alert")
ok(list(build.hits([(1, 2), (6, 8)], [(2, 3), (10, 11)])) == V["hits"][0], "hits 0")
ok(list(build.hits([(1, 2)], [(3, 4)])) == V["hits"][1], "hits 1")
ok(list(build.hits([(1, 3)], [(3, 4)])) == V["hits"][2], "hits 2")
r = build.mulberry32(1000); ok([r() for _ in range(5)] == V["mulberry_1000"], "mulberry 1000")
# a series with a known jump: the ridge detector must score the jump far above the rest
rng = np.random.default_rng(0)
tr = np.zeros((600, 3)); tr[:, 0] = np.sin(np.arange(600) / 10) * 0.5
te = tr.copy(); te[300:310, 0] += 0.9
z = build.channel_scores("ridge", tr, te, 8, 5)
ok(z[300:320].max() > 100 and np.median(z) < 30, "ridge scores an injected jump far above the median")
z0 = build.channel_scores("ridge", tr, tr.copy(), 8, 5)
ok(z0.max() < 60, "no jump, no large score")
print("py: all pass" if not fails else f"py: {fails} FAILURES"); sys.exit(1 if fails else 0)
