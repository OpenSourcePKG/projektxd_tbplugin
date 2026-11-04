#!/usr/bin/env bash
# Freeze the tested XPI for the release: copy built/projektXD-<version>.xpi to
# release/<version>/, record its SHA-256 and extract the CHANGELOG section as
# release notes. Every later release step verifies against this checksum, so the
# file that is uploaded is the file that was tested.
#
# Idempotent: re-running with the identical XPI is fine; a different XPI for an
# already frozen version is refused.
#
# Usage: release-freeze.sh <project-dir> <version>
set -euo pipefail

project="${1:?usage: release-freeze.sh <project-dir> <version>}"
version="${2:?missing version}"

xpi="${project}/built/projektXD-${version}.xpi"
out="${project}/release/${version}"
frozen="${out}/projektXD-${version}.xpi"

[ -f "$xpi" ] || { echo "missing $xpi" >&2; exit 1; }
mkdir -p "$out"

if [ -f "$frozen" ]; then
    if cmp -s "$xpi" "$frozen"; then
        echo "already frozen (identical): $frozen"
    else
        echo "release ${version} is already frozen with a different XPI — refusing to overwrite $frozen" >&2
        exit 1
    fi
else
    cp "$xpi" "$frozen"
fi

(cd "$out" && sha256sum "projektXD-${version}.xpi" > "projektXD-${version}.xpi.sha256")

# Release notes = the CHANGELOG section of this version (without its heading).
awk -v v="## [${version}]" '
    index($0, v) == 1 { on = 1; next }
    on && /^## \[/ { exit }
    on { print }
' "${project}/CHANGELOG.md" | sed -e '/./,$!d' > "${out}/release-notes.md"

cat "${out}/projektXD-${version}.xpi.sha256"
echo "release notes: ${out}/release-notes.md ($(wc -l < "${out}/release-notes.md") lines)"
