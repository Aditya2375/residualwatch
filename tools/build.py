"""Builds docs/data from the pinned mirror files and tunes the detector on DEV channels only.
usage: python3 tools/build.py MIRROR_DIR OUT_DIR
MIRROR_DIR holds labeled_anomalies.csv and data/data/{train,test}/<chan>.npy as in the mirror."""
import sys, os, csv, ast, json, itertools, hashlib
import numpy as np

SPLIT_SEED, N_DEV = 5, 40
CAL_FRAC, RIDGE = 0.7, 1.0
LS, SPANS = (4, 16, 48), (5, 20, 60)
KS = (2, 3, 4, 6, 8, 12, 16, 24)          # thresholds in robust-z units
MS = (1, 5, 20)                          # minimum alert run length
QSCALE, QMAX = 10, 255                   # score byte = round(z*10), clipped to 0..255
RANDOM_SEEDS = 200

def mulberry32(a):
    a &= 0xFFFFFFFF
    def nxt():
        nonlocal a
        a = (a + 0x6D2B79F5) & 0xFFFFFFFF
        t = a
        t = ((t ^ (t >> 15)) * (t | 1)) & 0xFFFFFFFF
        t ^= (t + (((t ^ (t >> 7)) * (t | 61)) & 0xFFFFFFFF)) & 0xFFFFFFFF
        return ((t ^ (t >> 14)) & 0xFFFFFFFF) / 4294967296
    return nxt

def ewma(x, span):
    a = 2.0 / (span + 1)
    out = np.empty_like(x); s = x[0]
    for i in range(len(x)):
        s = a * x[i] + (1 - a) * s if i else x[0]
        out[i] = s
    return out

def lag_matrix(v, cmd, L):
    n = len(v); X = np.ones((n - L, L + cmd.shape[1] + 1))
    for j in range(L): X[:, j] = v[L - 1 - j:n - 1 - j]
    X[:, L:L + cmd.shape[1]] = cmd[L:]
    return X, v[L:]

def residuals(kind, tr, te, L):
    """absolute one-step residuals for train and test, aligned to the full series (first L steps = 0)."""
    out = []
    if kind == "ridge":
        v, c = tr[:, 0], tr[:, 1:]
        cut = int(len(v) * CAL_FRAC)
        X, y = lag_matrix(v[:cut], c[:cut], L)
        A = X.T @ X + RIDGE * np.eye(X.shape[1]); A[-1, -1] -= RIDGE
        w = np.linalg.solve(A, X.T @ y)
        for d in (tr, te):
            X2, y2 = lag_matrix(d[:, 0], d[:, 1:], L)
            r = np.zeros(len(d)); r[L:] = np.abs(y2 - X2 @ w); out.append(r)
    elif kind == "persist":
        for d in (tr, te):
            r = np.zeros(len(d)); r[1:] = np.abs(np.diff(d[:, 0])); out.append(r)
    else:  # level: distance from the train median
        m = np.median(tr[:cut_of(tr), 0])
        for d in (tr, te): out.append(np.abs(d[:, 0] - m))
    return out

def cut_of(tr): return int(len(tr) * CAL_FRAC)

def channel_scores(kind, tr, te, L, span):
    rtr, rte = residuals(kind, tr, te, L)
    s_tr, s_te = ewma(rtr, span), ewma(rte, span)
    cal = s_tr[cut_of(tr):]
    med = np.median(cal); mad = 1.4826 * np.median(np.abs(cal - med)); mad = max(mad, 1e-3)
    z = np.clip((s_te - med) / mad, 0, None)
    return np.minimum(np.rint(z * QSCALE), QMAX).astype(np.uint8)

def segments(q, kq, m):
    """runs of q > kq with length >= m, as (start, end) inclusive."""
    a = q > kq; segs = []; i = 0; n = len(a)
    idx = np.flatnonzero(np.diff(np.concatenate(([0], a.view(np.int8), [0]))))
    for s, e in zip(idx[::2], idx[1::2]):
        if e - s >= m: segs.append((int(s), int(e) - 1))
    return segs

def hits(segs, seqs):
    """(detected labelled sequences, alert segments overlapping a labelled sequence)"""
    det = sum(1 for (x, y) in seqs if any(s <= y and e >= x for s, e in segs))
    tp = sum(1 for s, e in segs if any(s <= y and e >= x for x, y in seqs))
    return det, tp

def evaluate(chans, kq, m):
    det = ev = tp = al = steps = 0
    for c in chans:
        sg = segments(c["q"], kq, m); d, t = hits(sg, c["seq"])
        det += d; ev += len(c["seq"]); tp += t; al += len(sg); steps += len(c["q"])
    rec = det / ev if ev else 0; prec = tp / al if al else 0
    f1 = 2 * rec * prec / (rec + prec) if rec + prec else 0
    return dict(events=ev, detected=det, alerts=al, tp=tp, recall=rec, precision=prec, f1=f1, steps=steps)

def _over(s2, e2, x, y):
    return (s2 <= y and e2 >= x) if s2 <= e2 else (s2 <= y or e2 >= x)   # s2 > e2: the shifted alert wraps around the end

def random_eval(chans, kq, m, seeds=RANDOM_SEEDS):
    """alert segments of the detector moved to a random circular shift per channel; mean over seeds"""
    R = P = 0.0
    for sd in range(seeds):
        rng = mulberry32(1000 + sd); det = ev = tp = al = 0
        for c in chans:
            n = len(c["q"]); sh = int(rng() * n)
            moved = [((s + sh) % n, (e + sh) % n) for s, e in segments(c["q"], kq, m)]
            det += sum(1 for x, y in c["seq"] if any(_over(a, b, x, y) for a, b in moved))
            tp += sum(1 for a, b in moved if any(_over(a, b, x, y) for x, y in c["seq"]))
            ev += len(c["seq"]); al += len(moved)
        R += det / ev; P += tp / al if al else 0
    return R / seeds, P / seeds

def main(mir, out):
    rows = list(csv.DictReader(open(os.path.join(mir, "labeled_anomalies.csv"))))
    lab = {}
    for r in rows:
        c = r["chan_id"]; seq = [tuple(s) for s in ast.literal_eval(r["anomaly_sequences"])]
        cls = r["class"].strip("[]").split(", ")
        if c in lab: lab[c]["seq"] += seq; lab[c]["cls"] += cls
        else: lab[c] = dict(id=c, sc=r["spacecraft"], n=int(r["num_values"]), seq=seq, cls=cls)
    for c in lab.values():   # merge overlapping sequences (P-2 is listed twice with overlapping ranges)
        ss = sorted(c["seq"]); m = []
        for x, y in ss:
            if m and x <= m[-1][1] + 0: m[-1][1] = max(m[-1][1], y)
            else: m.append([x, y])
        c["rawseq"] = len(c["seq"]); c["seq"] = [tuple(s) for s in m]
        if len(c["seq"]) != len(c["cls"]):   # P-2: two overlapping point sequences became one, so keep one class
            assert len(set(c["cls"])) == 1, c["id"]
            c["cls"] = c["cls"][:len(c["seq"])]
    ids = sorted(lab)
    D = {}
    for c in ids:
        tr = np.load(f"{mir}/data/data/train/{c}.npy"); te = np.load(f"{mir}/data/data/test/{c}.npy")
        assert len(te) == lab[c]["n"] and all(0 <= x <= y < len(te) for x, y in lab[c]["seq"]), c
        D[c] = (tr, te)
    rng = mulberry32(SPLIT_SEED); order = ids[:]
    for i in range(len(order) - 1, 0, -1):
        j = int(rng() * (i + 1)); order[i], order[j] = order[j], order[i]
    dev = sorted(order[:N_DEV]); held = sorted(order[N_DEV:])
    split = {c: ("dev" if c in dev else "held") for c in ids}
    # candidate score sets
    cand = {}
    for L in LS:
        for sp in SPANS: cand[("ridge", L, sp)] = {c: channel_scores("ridge", *D[c], L, sp) for c in ids}
    for sp in SPANS:
        cand[("persist", 0, sp)] = {c: channel_scores("persist", *D[c], 0, sp) for c in ids}
        cand[("level", 0, sp)] = {c: channel_scores("level", *D[c], 0, sp) for c in ids}
    def chans(S, group): return [dict(q=S[c], seq=lab[c]["seq"]) for c in group]
    grid = []
    best = {}
    for key, S in cand.items():
        dv = chans(S, dev)
        for k in KS:
            for m in MS:
                r = evaluate(dv, int(round(k * QSCALE)), m); grid.append((key, k, m, r))
                kind = key[0]
                if kind not in best or r["f1"] > best[kind][3]["f1"]: best[kind] = (key, k, m, r)
    chosen = {}
    for kind, (key, k, m, r) in best.items():
        S = cand[key]; kq = int(round(k * QSCALE))
        chosen[kind] = dict(L=key[1], span=key[2], k=k, m=m, dev=r, held=evaluate(chans(S, held), kq, m), all=evaluate(chans(S, ids), kq, m))
        chosen[kind]["held_random"] = random_eval(chans(S, held), kq, m)
        print(kind, key, k, m, "dev f1 %.3f" % r["f1"], "held", {a: (round(b, 3) if isinstance(b, float) else b) for a, b in chosen[kind]["held"].items()}, "rand", chosen[kind]["held_random"])
    os.makedirs(out, exist_ok=True)
    meta = dict(split_seed=SPLIT_SEED, quant=QSCALE, chosen={k: {a: v[a] for a in ("L", "span", "k", "m")} for k, v in chosen.items()},
                channels=[], methods=list(chosen))
    blobs = {k: [] for k in chosen}; off = 0
    for c in ids:
        meta["channels"].append(dict(id=c, sc=lab[c]["sc"], n=lab[c]["n"], off=off, seq=[list(s) for s in lab[c]["seq"]], cls=lab[c]["cls"], split=split[c]))
        for kind in chosen:
            key = (kind, chosen[kind]["L"], chosen[kind]["span"]); blobs[kind].append(cand[key][c].tobytes())
        off += lab[c]["n"]
    for kind in chosen: open(f"{out}/scores_{kind}.bin", "wb").write(b"".join(blobs[kind]))
    # expected tables (the browser recomputes everything below except `grid` from the shipped score bytes)
    def pct(x): return int(x * 1000 + 0.5) / 10
    def tally(S, group, kq, m):
        t = []
        for c in group:
            sg = segments(S[c], kq, m); d, tp = hits(sg, lab[c]["seq"])
            t.append((len(lab[c]["seq"]), d, len(sg), tp, len(S[c])))
        return t
    def f1_of(t):
        ev = sum(x[0] for x in t); de = sum(x[1] for x in t); al = sum(x[2] for x in t); tp = sum(x[3] for x in t)
        r = de / ev if ev else 0; p = tp / al if al else 0
        return 2 * r * p / (r + p) if r + p else 0
    Sk = {k: cand[(k, chosen[k]["L"], chosen[k]["span"])] for k in chosen}
    kq_of = {k: int(round(chosen[k]["k"] * QSCALE)) for k in chosen}
    T = {k: tally(Sk[k], held, kq_of[k], chosen[k]["m"]) for k in chosen}
    exp = dict(methods=[], sweep=[], classes=[], boot=[], split=[])
    for k in chosen:
        t = T[k]; ev = sum(x[0] for x in t); de = sum(x[1] for x in t); al = sum(x[2] for x in t); tp = sum(x[3] for x in t); st = sum(x[4] for x in t)
        r = de / ev; p = tp / al if al else 0
        exp["methods"].append([k, ev, de, al, tp, pct(r), pct(p), pct(f1_of(t)), int((al - tp) / st * 1e6 + 0.5) / 10])
    rr, rp = chosen["ridge"]["held_random"]
    exp["random"] = [pct(rr), pct(rp)]
    for k in KS:
        t = tally(Sk["ridge"], held, int(round(k * QSCALE)), chosen["ridge"]["m"])
        ev = sum(x[0] for x in t); de = sum(x[1] for x in t); al = sum(x[2] for x in t); tp = sum(x[3] for x in t)
        r = de / ev; p = tp / al if al else 0
        exp["sweep"].append([k, al, de, pct(r), pct(p), pct(f1_of(t))])
    for cl in ("point", "contextual"):
        n = d = 0
        for c in held:
            sg = segments(Sk["ridge"][c], kq_of["ridge"], chosen["ridge"]["m"])
            for (x, y), cc in zip(lab[c]["seq"], lab[c]["cls"]):
                if cc == cl: n += 1; d += any(a <= y and b >= x for a, b in sg)
        exp["classes"].append([cl, n, d, pct(d / n)])
    rng = mulberry32(77); B = 1000; nh = len(held); diffs = {"persist": [], "level": []}
    for _ in range(B):
        pick = [int(rng() * nh) for _ in range(nh)]
        fr = f1_of([T["ridge"][i] for i in pick])
        for o in diffs: diffs[o].append(fr - f1_of([T[o][i] for i in pick]))
    for o, v in diffs.items():
        v.sort(); pt = f1_of(T["ridge"]) - f1_of(T[o])
        exp["boot"].append(["ridge minus " + o, int(pt * 1000 + (0.5 if pt >= 0 else -0.5)) / 10, int(v[int(0.025 * B)] * 1000 + (0.5 if v[int(0.025 * B)] >= 0 else -0.5)) / 10, int(v[int(0.975 * B)] * 1000 + (0.5 if v[int(0.975 * B)] >= 0 else -0.5)) / 10])
    for g, name in ((dev, "dev"), (held, "held")):
        cl = {"point": 0, "contextual": 0}
        for c in g:
            for cc in lab[c]["cls"]: cl[cc] += 1
        exp["split"].append([name, len(g), sum(len(lab[c]["seq"]) for c in g), cl["point"], cl["contextual"], sum(lab[c]["n"] for c in g)])
    det_sets = {}
    for k in chosen:
        st = set()
        for c in held:
            sg = segments(Sk[k][c], kq_of[k], chosen[k]["m"])
            st |= {(c, x, y) for x, y in lab[c]["seq"] if any(a <= y and b >= x for a, b in sg)}
        det_sets[k] = st
    r_, p_, l_ = det_sets["ridge"], det_sets["persist"], det_sets["level"]
    exp["overlap"] = [len(r_ & p_), len(r_ & l_), len(r_ & p_ & l_), len(r_ | p_ | l_)]
    exp["devf1"] = [[k, pct(chosen[k]["dev"]["f1"])] for k in chosen]
    meta["grid"] = [[k[0], k[1], k[2]] + [max(((kk, m, r["f1"]) for (key, kk, m, r) in grid if key == k), key=lambda z: z[2])[i] for i in (0, 1)] + [pct(max(r["f1"] for (key, kk, m, r) in grid if key == k))] for k in cand]
    json.dump(meta, open(f"{out}/meta.json", "w"), separators=(",", ":"))
    json.dump(exp, open(f"{out}/expected.json", "w"), indent=1)

if __name__ == "__main__": main(sys.argv[1], sys.argv[2])
