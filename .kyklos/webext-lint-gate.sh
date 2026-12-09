#!/usr/bin/env bash
# webext-linter gate for the packaged add-on: Thunderbird's own linter, which
# checks against Thunderbird's annotated API schemas and the ATN review policies
# (https://github.com/thunderbird/webext-linter).
#
# Fails like the linter does: exit 1 on any error-severity finding, exit 2 when
# the tool itself fails (it needs the network once a day for its schemas). The
# review items it hands to a human ATN reviewer are not findings and do not fail
# the gate.
#
# The linter extracts the XPI into a folder beside it, so the XPI is reviewed
# from a temporary copy; its download cache lives in .kyklos/webext-linter-cache.
#
# Optional <accepted-checks>: comma-separated IDs of checks with a known,
# accepted finding (e.g. "experiment-not-allowed"). They are skipped
# (--checks-skip), so every other check still runs and still fails the gate.
# The release gate passes none.
#
# Usage: webext-lint-gate.sh <webext-linter-dir> <xpi-path> <cache-dir> [<accepted-checks>]
set -euo pipefail

linter="${1:?usage: webext-lint-gate.sh <webext-linter-dir> <xpi-path> <cache-dir> [<accepted-checks>]}"
xpi="${2:?missing xpi path}"
cache="${3:?missing cache dir}"
accepted="${4:-}"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

cp "$xpi" "$work/"
mkdir -p "$cache"

set +e
skip=()
if [ -n "$accepted" ]; then
    skip=(--checks-skip "$accepted")
    echo "webext-linter: skipping accepted check(s): $accepted"
fi

(cd "$cache" && node "$linter/verify.js" "$work/$(basename "$xpi")" --report-format json "${skip[@]}") > "$work/report.json"
status=$?
set -e

if [ "$status" -ge 2 ] || [ ! -s "$work/report.json" ]; then
    echo "webext-linter failed (exit $status)" >&2
    exit 2
fi

node -e '
const r = require(process.argv[1]);
for (const f of r.findings) {
    console.log(`${String(f.severity || f.verdict || "?").toUpperCase()} ${f.ruleId || f.check || f.rule || ""}${f.file ? ` (${f.file})` : ""}: ${f.title || f.message || JSON.stringify(f)}`);
}
const s = r.summary;
console.log(`webext-linter (${r.meta.schemaBranch}, Thunderbird ${r.meta.applicationVersion}, ${r.meta.checksRun.length} checks): ${s.error} error(s), ${s.hold} hold, ${s.warning} warning(s), ${s.info} info`);
' "$work/report.json"

exit "$status"
