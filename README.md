# Residualwatch

A spacecraft sends back hundreds of telemetry channels and someone has to notice when one goes wrong. Residualwatch predicts each channel's next value from its recent past, treats a large smoothed prediction error as a sign of trouble, and is scored by event on NASA's SMAP and MSL (Curiosity) telemetry channels that people labelled for anomalies. It runs in your browser. It is a toy next to the dataset authors' own system, and the Results below say plainly where it does no better than a one-line baseline.

**Live:** https://aditya2375.github.io/residualwatch/

![status](https://github.com/Aditya2375/residualwatch/actions/workflows/ci.yml/badge.svg)

## Data, licence and credit (read this first)

- Real spacecraft telemetry per the dataset's authors: SMAP (Soil Moisture Active Passive satellite) and MSL (Curiosity rover) channels as published with Hundman et al., "Detecting Spacecraft Anomalies Using LSTMs and Nonparametric Dynamic Thresholding", KDD 2018 ([arXiv 1802.04431](https://arxiv.org/abs/1802.04431)). Code and labels: [github.com/khundman/telemanom](https://github.com/khundman/telemanom).
- Data from the Hugging Face mirror [mumubai1021/telemanom](https://huggingface.co/datasets/mumubai1021/telemanom) (created 2026-11-23, third party), pinned at commit `df0070adc291439501774134690c4386e42c2f77`. I could not reach NASA's or Kaggle's copy, so I could not check it byte for byte. Its labels file is byte-identical to `labeled_anomalies.csv` in the telemanom repository (commit 2e6c5b6c, the latest when I looked), which is the only cross-check I have.
- The mirror declares bsd-3-clause; the telemanom repository says Apache 2.0 on its README badge and has a Caltech BSD-3 LICENSE.txt. Neither states a data licence, so the data terms are not clear. I do not describe the data under any of those licences.
- This project is not endorsed by NASA, JPL or Caltech.
- **No telemetry values are in this repository.** `docs/data` holds one score byte per test time step for each of three detectors, the labelled anomaly ranges, the channel names and the split. The code is MIT licensed (see LICENSE). The files in `docs/data` are derived from NASA/JPL telemetry and have their own, separate terms. If the maintainers state different terms, or you want something removed, open an issue on this repository and I will change it.

### Provenance and rebuild

`tools/fetch.sh` downloads the 165 files used (82 train and 82 test channel arrays plus the labels file) from the pinned mirror commit, checks each against `tools/mirror-sha256.txt` (the hashes also equal the mirror's own LFS ids, which proves the download, not that the mirror matches NASA), and runs `tools/build.py`. I re-ran it from scratch and every file in `docs/data` and `tests/expected.json` came out byte for byte identical. The build also stops if any channel's test length differs from `num_values` in the labels file or any labelled range falls outside the test series; none did.

## What this is

- **Data.** 82 channels in the mirror (55 SMAP, 27 MSL). The label file lists 105 anomalies on 81 channels: P-2 appears twice with overlapping ranges, which I merged, giving 104 labelled anomalies; channel T-10 has no label row and is left out. Each channel has a train series (assumed free of anomalies) and a test series. Values are anonymised and scaled by the dataset's authors; the first column is the telemetry value and 24 more are command flags.
- **Detectors.** Ridge autoregression: predict the next value from the last 48 values and the command flags, fitted on the first 70% of train; the score is the smoothed absolute error in robust units (median and MAD of the last 30% of train). Persistence predicts the previous value. Distance from the train median uses no prediction. All three use the same smoothing and units, so one threshold means the same thing in each.
- **What counts as detected.** An alert is a run of steps with score above the threshold for at least a minimum number of steps. A labelled anomaly is detected if any alert step lies inside its range. A false alert touches no labelled range. Recall is detected over labelled; precision is alerts touching a range over all alerts. This is stricter than point-adjusted scoring, which credits a whole range for one hit.
- **Dev and held-out channels.** A seeded shuffle splits the 81 channels into 40 dev and 41 held-out channels. Window (4, 16, 48), smoothing (5, 20, 60), threshold (2 to 24) and minimum run (1, 5, 20) were chosen on dev channels only, by event F1. Held-out numbers use those settings. Every threshold is also shown on held-out channels (table 5) but was not used to choose.

What is not here: the dataset authors' LSTM and dynamic threshold, a comparison with their published numbers, any claim about what a channel measures, or any use of the command flags beyond the ridge input.

## Run it

Needs Node 20 or newer.

```bash
git clone https://github.com/Aditya2375/residualwatch && cd residualwatch
make test            # unit, parity locks, static checks
make serve           # http://localhost:8000
make py-test         # needs python3 and numpy
npm ci --ignore-scripts && npx playwright install chromium && make browser-test   # optional browser E2E
bash tools/fetch.sh  # rebuild docs/data from the pinned mirror (needs numpy, about 170 MB download)
```

## Results

Computed by `docs/eval.js` from `docs/data`, locked in `tests/parity.mjs` against a separate Python implementation in `tools/build.py`, and recomputed live on the Results tab.

### Read this first: small samples and what is by construction

The held-out channels hold 52 labelled anomalies, 20 of them contextual, so every percentage moves by about two points per anomaly. The dev-chosen ridge settings sit at the top of both the window and smoothing grids, so a larger window or smoothing might do better; I did not try. The train and test series are not fully separate: 16 channels have a test series that starts where the train series ends, and 720 of 25,465 test windows (20 values each, over the mirror's 82 channels) repeat a train window exactly, in 8 channels (`tools/leakage.py`). Nothing was tuned on held-out channels, but I looked at the held-out numbers while building the evaluation.

### 1. Dev and held-out channels

| Group | Channels | Labelled anomalies | Point | Contextual | Test steps |
|---|---|---|---|---|---|
| dev | 40 | 52 | 29 | 23 | 265770 |
| held | 41 | 52 | 32 | 20 | 243785 |

### 2. Settings tried on dev (computed offline)

| Detector | Window | Smoothing span | Best threshold | Best min run | Dev F1 % |
|---|---|---|---|---|---|
| ridge autoregression | 4 | 5 | 8 | 1 | 39.4 |
| ridge autoregression | 4 | 20 | 24 | 5 | 48.3 |
| ridge autoregression | 4 | 60 | 8 | 20 | 65.8 |
| ridge autoregression | 16 | 5 | 8 | 20 | 32.3 |
| ridge autoregression | 16 | 20 | 12 | 5 | 58.8 |
| ridge autoregression | 16 | 60 | 8 | 20 | 67.3 |
| ridge autoregression | 48 | 5 | 16 | 5 | 55 |
| ridge autoregression | 48 | 20 | 16 | 1 | 55.2 |
| ridge autoregression | 48 | 60 | 16 | 5 | 67.8 |
| previous value (persistence) | none | 5 | 8 | 1 | 31.7 |
| distance from the train median | none | 5 | 3 | 1 | 16.9 |
| previous value (persistence) | none | 20 | 12 | 1 | 57.2 |
| distance from the train median | none | 20 | 6 | 20 | 52.7 |
| previous value (persistence) | none | 60 | 4 | 20 | 58.4 |
| distance from the train median | none | 60 | 8 | 20 | 61.7 |

### 3. Held-out channels at the dev-chosen settings

| Detector | Labelled | Detected | Alerts | Alerts on a label | Recall % | Precision % | F1 % | False alerts per 100k steps |
|---|---|---|---|---|---|---|---|---|
| ridge autoregression | 52 | 26 | 54 | 38 | 50 | 70.4 | 58.5 | 6.6 |
| previous value (persistence) | 52 | 26 | 43 | 33 | 50 | 76.7 | 60.6 | 4.1 |
| distance from the train median | 52 | 26 | 42 | 25 | 50 | 59.5 | 54.3 | 7 |

Chosen settings: ridge window 48, span 60, threshold 16, min run 5; persistence span 60, threshold 4, min run 20; median distance span 60, threshold 8, min run 20. An all-normal detector detects nothing: recall 0.

All three detectors find 26 of the 52 held-out anomalies, which is a coincidence of counts, not the same anomalies: ridge and persistence both find 23, ridge and median distance both find 22, all three find 20, and 30 anomalies are found by at least one of them. They also differ in how many alerts they raise and how many of those touch a label; table 7 shows those differences are not distinguishable from zero here.

The ridge got more tuning than the baselines: 216 settings tried on dev (window, smoothing, threshold, minimum run) against 72 for each baseline. That favours the ridge on dev (table 2), and it still shows no clear edge on held-out channels.

### 4. Random placement of the ridge alerts

| Baseline | Recall % | Precision % |
|---|---|---|
| same alerts at a random shift (mean of 200) | 15.8 | 25.8 |

Moving each channel's ridge alerts to a random place keeps their number and length. The real alerts find about three times as many labelled anomalies, so the detector is finding something that is there.

### 5. Threshold sweep, ridge, held-out (not used to choose)

| Threshold | Alerts | Detected | Recall % | Precision % | F1 % |
|---|---|---|---|---|---|
| 2 | 393 | 41 | 78.8 | 15 | 25.2 |
| 3 | 200 | 36 | 69.2 | 22 | 33.4 |
| 4 | 82 | 33 | 63.5 | 40.2 | 49.3 |
| 6 | 47 | 31 | 59.6 | 70.2 | 64.5 |
| 8 | 36 | 29 | 55.8 | 88.9 | 68.5 |
| 12 | 38 | 27 | 51.9 | 81.6 | 63.5 |
| 16 | 54 | 26 | 50 | 70.4 | 58.5 |
| 24 | 45 | 23 | 44.2 | 86.7 | 58.6 |

### 6. Point and contextual anomalies, ridge, held-out

| Class | Labelled | Detected | Recall % |
|---|---|---|---|
| point | 32 | 25 | 78.1 |
| contextual | 20 | 1 | 5 |

Point anomalies are the ones simple alarms should catch; contextual ones need the signal's history. This detector finds almost none of the contextual ones. I did not investigate why.

### 7. Is the ridge better? F1 difference with a channel bootstrap

| Comparison | Difference, points | 95% low | 95% high |
|---|---|---|---|
| ridge minus persist | -2.1 | -17.2 | 11.3 |
| ridge minus level | 4.1 | -13.4 | 19.1 |

1000 resamples of the 41 held-out channels. Both intervals contain 0, so the ridge is not distinguishable from either baseline here.

## Checks

- `tests/unit.mjs`: hand-made worlds with known answers for alerts, overlap rules, the scores, the random baseline, the bootstrap and the file checks. The same vectors are checked in Python by `tools/test_build.py`.
- `tests/parity.mjs`: sha256 of every shipped data file, every table computed in JavaScript against the Python build, data shape, and every README table row and required sentence.
- `tests/browser.mjs`: the page in a real browser, every Results table against Node, cold deep links, the playground against Node, no overflow at 390 and 320 px, same-origin requests only.
- CI: Node 20, 22 and 24, the Python vectors, the browser test, gitleaks, and rules against innerHTML, eval and any network call other than the page's own `data/` files.

## Licence

Code: MIT, see LICENSE. Data in docs/data: separate terms, see above.
