#!/usr/bin/env bash
# Keep the newest N pre-migration dumps in a directory and delete the rest.
# Only touches files named pre-migrate-*.dump directly inside it.
#
#   scripts/prune-pre-migrate-backups.sh <dir> <keep>
set -euo pipefail

DIR="${1:?usage: prune-pre-migrate-backups.sh <dir> <keep>}"
KEEP="${2:?usage: prune-pre-migrate-backups.sh <dir> <keep>}"

[[ "$KEEP" =~ ^[1-9][0-9]{0,3}$ ]] || { echo "keep must be a whole number from 1 to 9999, got: $KEEP" >&2; exit 1; }
[ -d "$DIR" ] || { echo "not a directory: $DIR" >&2; exit 1; }

shopt -s nullglob
dumps=("$DIR"/pre-migrate-*.dump)
if [ "${#dumps[@]}" -le "$KEEP" ]; then
  echo "${#dumps[@]} pre-migration dump(s), keeping up to $KEEP: nothing to delete"
  exit 0
fi

# Names are pre-migrate-<sha or UTC stamp>.dump, so they hold no newlines.
ls -1td -- "${dumps[@]}" | tail -n "+$((KEEP + 1))" | while IFS= read -r file; do
  rm -- "$file"
  echo "deleted $file"
done
