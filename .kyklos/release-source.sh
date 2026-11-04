#!/usr/bin/env bash
# Build the source-code archive ATN requires for bundled (webpack) add-ons.
#
# The add-on depends on mozilla-webext-types via "file:../mozilla-webext-types",
# so the archive carries both repositories side by side, each exported from git
# (committed state only), plus BUILD.md with the reviewer's build steps.
#
# The committed package-lock.json pins every dependency, and BUILD.md uses
# `npm ci`, and the Gruntfile packs the XPI reproducibly (fixed entry timestamps
# and permissions), so the reviewer's build is byte-identical to the tested XPI
# (verified by release-source-verify.sh). Without a tracked lock file this
# script refuses.
#
#
#   projektXD-<version>-source/
#     BUILD.md
#     projektxd_tbplugin/      (git archive of the release commit)
#     mozilla-webext-types/    (git archive of its current HEAD)
#
# Usage: release-source.sh <project-dir> <version> <mozilla-webext-types-dir>
set -euo pipefail

project="${1:?usage: release-source.sh <project-dir> <version> <mozilla-webext-types-dir>}"
version="${2:?missing version}"
types="${3:?missing mozilla-webext-types dir}"

out="${project}/release/${version}"
name="projektXD-${version}-source"
zipfile="${out}/${name}.zip"

[ -z "$(git -C "$types" status --porcelain)" ] || { echo "mozilla-webext-types has uncommitted changes" >&2; exit 1; }

git -C "$project" ls-files --error-unmatch package-lock.json >/dev/null 2>&1 \
    || { echo "package-lock.json is not committed — the source build would not be reproducible" >&2; exit 1; }

# BUILD.md states the frozen XPI's checksum — release.freeze must have run.
[ -f "${out}/projektXD-${version}.xpi.sha256" ] \
    || { echo "no frozen XPI checksum in ${out} — run release-freeze.sh first" >&2; exit 1; }

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/$name" "$out"

git -C "$project" archive --format=tar --prefix=projektxd_tbplugin/ HEAD | tar -x -C "$work/$name"
git -C "$types" archive --format=tar --prefix=mozilla-webext-types/ HEAD | tar -x -C "$work/$name"

cat > "$work/$name/BUILD.md" <<MD
# Building projektXD ${version} from source

Source of: projektxd_tbplugin $(git -C "$project" rev-parse --short HEAD),
mozilla-webext-types $(git -C "$types" rev-parse --short HEAD)
(https://github.com/OpenSourcePKG/projektxd_tbplugin,
https://github.com/OpenSourcePKG/mozilla-webext-types).

Requirements: Node.js $(node --version | sed 's/^v//') (any current LTS should work) and npm.

\`\`\`bash
cd projektxd_tbplugin
npm ci               # exact versions from package-lock.json;
                     # mozilla-webext-types comes from ../mozilla-webext-types
npx grunt            # production webpack build
\`\`\`

The add-on is written to \`projektxd_tbplugin/built/projektXD-${version}.xpi\`
(unpacked copy in \`projektxd_tbplugin/dist/\`).

The build is reproducible: every XPI entry gets a fixed timestamp and fixed
permissions (see \`Gruntfile.js\`). With the Node.js version above, the result is
byte-identical to the uploaded add-on:

\`\`\`
$(cut -d' ' -f1 "${out}/projektXD-${version}.xpi.sha256")  projektXD-${version}.xpi
\`\`\`

With a different Node.js version the compressed bytes may differ (zlib); the
unpacked files are still identical.
MD

rm -f "$zipfile"
(cd "$work" && zip -qr -X "$zipfile" "$name")
(cd "$out" && sha256sum "${name}.zip" > "${name}.zip.sha256")
echo "source archive: $zipfile ($(du -h "$zipfile" | cut -f1))"
