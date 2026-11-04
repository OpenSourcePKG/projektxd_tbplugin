#!/usr/bin/env bash
# Rebuild the add-on from the source archive exactly as an ATN reviewer would,
# and require the result to be byte-identical to the frozen (tested) XPI. The
# Gruntfile packs the XPI reproducibly (fixed entry timestamps and permissions),
# so the same sources and Node.js version give the same bytes.
#
# Uses `npm ci` with the committed package-lock.json, as BUILD.md tells the
# reviewer to.
#
# Fails when the frozen XPI or the archive no longer matches its recorded
# checksum, when the build from source fails, or when the rebuilt XPI is not
# byte-identical to the frozen one (a file-by-file diff shows whether the
# content or only the archive metadata differs).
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

frozen_xpi="${out}/projektXD-${version}.xpi"
rebuilt_xpi="$work/$name/projektxd_tbplugin/built/projektXD-${version}.xpi"
frozen_sum="$(sha256sum "$frozen_xpi" | cut -d' ' -f1)"
rebuilt_sum="$(sha256sum "$rebuilt_xpi" | cut -d' ' -f1)"

if [ "$frozen_sum" = "$rebuilt_sum" ]; then
    echo "rebuilt from source: byte-identical to the frozen XPI (sha256 $frozen_sum)"
    exit 0
fi

echo "rebuilt XPI is not byte-identical to the frozen XPI" >&2
echo "  frozen:  $frozen_sum" >&2
echo "  rebuilt: $rebuilt_sum" >&2

mkdir "$work/frozen" "$work/rebuilt"
unzip -q "$frozen_xpi" -d "$work/frozen"
unzip -q "$rebuilt_xpi" -d "$work/rebuilt"

if diff -r "$work/frozen" "$work/rebuilt" > "$work/diff.txt"; then
    echo "  the unpacked files are identical — only archive metadata differs (Node.js/zlib version?)" >&2
else
    echo "  the content differs:" >&2
    head -50 "$work/diff.txt" >&2
fi
exit 1
