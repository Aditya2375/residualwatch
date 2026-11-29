"""counts test windows (20 values of the telemetry column, non-overlapping, not constant) that occur verbatim in train,
and channels whose first 20 test values equal the last 20 train values. usage: python3 tools/leakage.py MIRROR_DIR"""
import sys, os, json
import numpy as np
W = 20
def run(mir):
    tot = dup = cont = 0; chans = []
    for f in sorted(os.listdir(f"{mir}/data/data/test")):
        tr = np.load(f"{mir}/data/data/train/{f}")[:, 0]; te = np.load(f"{mir}/data/data/test/{f}")[:, 0]
        S = {tuple(np.round(tr[i:i + W], 6)) for i in range(len(tr) - W)}
        n = d = 0
        for i in range(0, len(te) - W, W):
            w = te[i:i + W]; n += 1
            if np.ptp(w) > 0 and tuple(np.round(w, 6)) in S: d += 1
        tot += n; dup += d
        if d: chans.append(f[:-4])
        cont += bool(np.array_equal(tr[-W:], te[:W]))
    return dict(windows=tot, repeated=dup, channels_with_repeats=len(chans), test_starts_where_train_ends=cont)
if __name__ == "__main__": print(json.dumps(run(sys.argv[1])))
