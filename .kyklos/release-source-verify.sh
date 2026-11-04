#!/usr/bin/env bash
# Rebuild the add-on from the source archive exactly as an ATN reviewer would,
# and compare the result with the frozen (tested) XPI file by file.
#
# Uses `npm ci` with the committed package-lock.json, as BUILD.md tells the
# reviewer to.
#
# Fails when the frozen XPI or the archive no longer matches its recorded
# checksum, when the build from source fails, or when the rebuilt add-on differs
# from the frozen one (the diff shows where).
#
# Usage: release-source-verify.sh <project-dir> <version>
set -euo pipefail

project="${1:?usage: release-source-verify.sh <project-dir> <version>}"
version="${2:?missing version}"

out="${project}/release/${version}"
name="projektXD-${version}-source"

(cd "$out" && sha256sum -c "projektXD-${version}.xpi.sha256" && sha256sum -c "${name}.zip.sha256")

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

unzip -q "${out}/${name}.zip" -d "$work"
(
    cd "$work/$name/projektxd_tbplugin"
    npm ci --no-fund --no-audit --loglevel=error
    node node_modules/grunt/bin/grunt >/dev/null
)

mkdir "$work/frozen" "$work/rebuilt"
unzip -q "${out}/projektXD-${version}.xpi" -d "$work/frozen"
unzip -q "$work/$name/projektxd_tbplugin/built/projektXD-${version}.xpi" -d "$work/rebuilt"

if diff -r "$work/frozen" "$work/rebuilt" > "$work/diff.txt"; then
    echo "rebuilt from source: identical to the frozen XPI ($(find "$work/frozen" -type f | wc -l) files)"
else
    echo "rebuilt add-on differs from the frozen XPI:" >&2
    head -50 "$work/diff.txt" >&2
    exit 1
fi
