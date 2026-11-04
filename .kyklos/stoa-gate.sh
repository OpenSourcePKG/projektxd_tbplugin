#!/usr/bin/env bash
# stoa gate for the projektXD add-on — fails (exit 1) when stoa reports any
# finding for the given source directory.
#
# `stoa analyze` exits 0 whenever the analysis completes, regardless of
# findings, so it is not a quality gate on its own. This wrapper turns "number
# of findings" into an exit code Kyklos can gate on.
#
# Usage: stoa-gate.sh <source-dir>
#
# The path comes in as an argument (resolved from ${PROJECT_PATH} in the check
# params) so the script does not depend on how the runner sets up the child
# environment.
set -euo pipefail

src="${1:?usage: stoa-gate.sh <source-dir>}"

json="$(stoa analyze "$src" --typecheck --dead-exports --solid --format json)"
count="$(printf '%s' "$json" | node -e 'let s="";process.stdin.on("data",d=>{s+=d;}).on("end",()=>{const r=JSON.parse(s);const f=(r.report&&r.report.findings)||r.findings||[];process.stdout.write(String(f.length));});')"

echo "stoa findings: $count"
[ "$count" = "0" ]
