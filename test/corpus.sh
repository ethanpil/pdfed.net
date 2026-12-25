#!/bin/sh
# Round-trip every PDF in a folder, one file per process, one process per core.
# Usage: test/corpus.sh <folder>
dir=$(cd "$1" && pwd) && cd "$(dirname "$0")/.." || exit 1
npx vite build --ssr test/corpus.ts --outDir test/out --logLevel error || exit 1
find "$dir" -name '*.pdf' -print0 | xargs -0 -n1 -P"$(nproc)" timeout 40 node test/out/corpus.js > test/out/log.txt 2>&1
grep -v '^--' test/out/log.txt | sort
grep -h SLOW test/out/log.txt | grep '^--'
awk '/^--/ {f+=$2; p+=$4} END {print f " files saved, " p " pages checked"}' test/out/log.txt
