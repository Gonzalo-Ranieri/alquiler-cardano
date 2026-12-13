#!/usr/bin/env bash
# Refresh the blueprint copy the Vercel build uses.
#
# Why this file exists: `blueprint/plutus.json` is a build artifact and is
# gitignored, but the deployed frontend needs the compiled validators bundled
# into the off-chain package, and Vercel has no Aiken toolchain. So the
# deployed build reads this committed copy instead.
#
# Run it after any change to a validator, and commit the result:
#
#   just build && deploy/sync-blueprint.sh
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source_file="$repo_root/blueprint/plutus.json"
target_file="$repo_root/deploy/plutus.json"

if [ ! -f "$source_file" ]; then
  echo "missing $source_file — run 'just build' first" >&2
  exit 1
fi

cp "$source_file" "$target_file"
echo "synced $target_file ($(wc -c < "$target_file") bytes)"
