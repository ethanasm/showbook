#!/usr/bin/env bash
# Keep the newest N production web images on this machine and delete the rest.
# Only touches showbook-web images tagged with a full commit SHA, so :latest,
# :rollback and other apps' images stay. The deployed SHA always stays and
# counts towards N.
#
#   scripts/prune-web-images.sh <keep> <deployed sha>
set -euo pipefail

KEEP="${1:?usage: prune-web-images.sh <keep> <deployed sha>}"
DEPLOYED="${2:?usage: prune-web-images.sh <keep> <deployed sha>}"
REPO=ghcr.io/ethanasm/showbook-web

[[ "$KEEP" =~ ^[1-9][0-9]{0,3}$ ]] || { echo "keep must be a whole number from 1 to 9999, got: $KEEP" >&2; exit 1; }
[[ "$DEPLOYED" =~ ^[0-9a-f]{40}$ ]] || { echo "not a full commit SHA: $DEPLOYED" >&2; exit 1; }

# `docker images` lists the newest build first. Reading it into a variable
# first makes a docker failure stop the script.
images="$(docker images "$REPO" --format '{{.Tag}}')"
old="$(awk -v keep="$KEEP" -v deployed="$DEPLOYED" \
  '/^[0-9a-f]+$/ && length($0) == 40 && $0 != deployed && ++n >= keep' <<<"$images")"
[ -n "$old" ] || { echo "nothing to delete, keeping up to $KEEP image(s)"; exit 0; }

failed=0
while IFS= read -r tag; do
  # No --force: docker refuses to remove the last tag of an image a container
  # is using. If the image has another tag, only this tag goes.
  docker rmi "$REPO:$tag" || failed=1
done <<<"$old"
exit "$failed"
