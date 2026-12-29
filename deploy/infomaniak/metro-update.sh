#!/usr/bin/env bash
set -euo pipefail

registry=${REGISTRY:-ghcr.io/bonustrack}
dir=/srv/metro
exec 9>"$dir/.update.lock"
flock -n 9 || exit 0

docker pull --quiet "$registry/metro-api:latest" >/dev/null
commit=$(docker image inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$registry/metro-api:latest")
[[ $commit =~ ^[0-9a-f]{40}$ ]] || { echo "metro-update: metro-api:latest carries no commit label" >&2; exit 1; }
[ "$(cat "$dir/.commit" 2>/dev/null || true)" != "$commit" ] || exit 0
for name in api mcp gateway web; do
  docker pull --quiet "$registry/metro-$name:$commit" >/dev/null 2>&1 || { echo "metro-update: metro-$name:$commit is not pushed yet, trying again in a minute"; exit 0; }
done

work=$(mktemp -d)
files=$(docker create "$registry/metro-api:$commit")
trap 'docker rm "$files" >/dev/null; rm -rf "$work"' EXIT
docker cp "$files:/app/deploy/infomaniak/." "$work/"
install -m 644 "$work/compose.yml" "$dir/"
cat "$work/Caddyfile" >"$dir/Caddyfile"
install -m 755 "$work/deploy.sh" "$dir/"
echo "$commit" >"$dir/.commit"
echo "metro-update: deploying $commit; a failure is not retried, run deploy.sh by hand or push a fix"
bash "$dir/deploy.sh" "$commit"
