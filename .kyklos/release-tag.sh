#!/usr/bin/env bash
# Create the annotated release tag v<version> on HEAD — locally only; pushing is
# an operator step. Idempotent: an existing tag on HEAD is fine, a tag on another
# commit fails.
#
# Usage: release-tag.sh <project-dir> <version>
set -euo pipefail

project="${1:?usage: release-tag.sh <project-dir> <version>}"
version="${2:?missing version}"
tag="v${version}"

if git -C "$project" rev-parse -q --verify "refs/tags/${tag}" >/dev/null; then
    if [ "$(git -C "$project" rev-list -n 1 "$tag")" = "$(git -C "$project" rev-parse HEAD)" ]; then
        echo "tag ${tag} already on HEAD"
        exit 0
    fi
    echo "tag ${tag} exists on another commit" >&2
    exit 1
fi

git -C "$project" tag -a "$tag" -m "projektXD Connector ${version}"
echo "created tag ${tag} on $(git -C "$project" rev-parse --short HEAD) (not pushed)"
