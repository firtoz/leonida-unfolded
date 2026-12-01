#!/usr/bin/env bash
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
output="$(realpath -m "${1:?Output build directory required}")"
if [[ -e "$output" ]]; then
  echo 'Choose a new directory for the replay build.' >&2
  exit 1
fi
snapshot="$(mktemp -d)"
trap 'rm -rf -- "$snapshot"' EXIT
cd "$repo"
git archive HEAD | tar -xf - -C "$snapshot"
git diff --binary HEAD -- src index.html | git -C "$snapshot" apply --allow-empty
ln -s "$repo/node_modules" "$snapshot/node_modules"
bun "$here/prepare-replay-build.ts" "$snapshot"
cd "$snapshot"
TERRAIN_ATLAS_DIST="$output" bun scripts/build.ts
