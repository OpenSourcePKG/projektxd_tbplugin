#!/usr/bin/env bash
# Start a throwaway Thunderbird container of a given version for the
# compatibility checks (tb.compat-*). It uses the same Dockerfile as the main
# test container, a fresh profile (anonymous /data volume, so no profile
# downgrade/upgrade issues) and the current dist/ build.
#
# Usage: compat-container.sh <project-dir> <name> <host-port> <thunderbird-tarball-url>
#   e.g. compat-container.sh /path/to/project min 8081 https://.../thunderbird-140.0esr.tar.xz
#
# The image is cached per tarball URL (docker build cache), so only the first
# run per version downloads Thunderbird. Remove with:
#   docker rm -f -v projektxd_tb_<name>
set -euo pipefail

project="${1:?usage: compat-container.sh <project-dir> <name> <host-port> <tb-url>}"
name="${2:?missing name}"
port="${3:?missing host port}"
url="${4:?missing Thunderbird tarball URL}"

image="projektxd_tb_compat:${name}"
container="projektxd_tb_${name}"

docker build -q -t "$image" --build-arg "TB_URL=${url}" "${project}/thunderbird"
docker rm -f -v "$container" >/dev/null 2>&1 || true
docker run -d --name "$container" \
    -p "127.0.0.1:${port}:8080" \
    -v "${project}/dist:/data/projektxd:ro" \
    "$image"

# Wait until the add-on build is visible and noVNC answers.
for _ in $(seq 1 30); do
    if docker exec "$container" test -f /data/projektxd/manifest.json \
        && curl -sf "http://127.0.0.1:${port}/" >/dev/null; then
        echo "${container} up on http://127.0.0.1:${port} ($(basename "$url"))"
        exit 0
    fi
    sleep 1
done

echo "${container} did not come up" >&2
exit 1
