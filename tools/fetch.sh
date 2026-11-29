#!/bin/bash
# Downloads the files this project uses from the third-party Hugging Face mirror mumubai1021/telemanom at a pinned
# commit, checks every file against tools/mirror-sha256.txt, then rebuilds docs/data (needs python3 and numpy).
# The labels file is byte-identical to labeled_anomalies.csv in github.com/khundman/telemanom (commit 2e6c5b6c) as of this writing.
set -euo pipefail
REV=df0070adc291439501774134690c4386e42c2f77
BASE=https://huggingface.co/datasets/mumubai1021/telemanom/resolve/$REV
DIR=${1:-mirror}
mkdir -p "$DIR/data/data/train" "$DIR/data/data/test"
while read -r sum path; do
  [ -f "$DIR/$path" ] || curl -sfL -o "$DIR/$path" "$BASE/$path"
done < tools/mirror-sha256.txt
(cd "$DIR" && sha256sum -c --quiet ../tools/mirror-sha256.txt) && echo "all files match the pinned list"
python3 tools/build.py "$DIR" docs/data_new
echo "rebuilt into docs/data_new; compare with docs/data (cmp) and tests/expected.json"
