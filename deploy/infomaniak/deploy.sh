#!/usr/bin/env bash
set -euo pipefail

tag=${1:?usage: deploy.sh <image tag>}
[[ $tag =~ ^[A-Za-z0-9_.-]{1,128}$ ]] || { echo "deploy: the tag does not look right" >&2; exit 2; }
cd "$(dirname "$0")"
export TAG=$tag

healthy() {
  local id state
  id=$(docker compose ps -q "$1")
  for _ in $(seq 1 90); do
    state=$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$id" 2>/dev/null || echo missing)
    [ "$state" = healthy ] && return 0
    sleep 2
  done
  echo "deploy: $1 is not healthy after 3 minutes, stopping here; the copy before it keeps serving" >&2
  return 1
}

running() { [ -n "$(docker compose ps -q --status running "$1")" ]; }

prune() {
  local registry=${REGISTRY:-ghcr.io/bonustrack} name old
  for name in api mcp gateway web; do
    docker images "$registry/metro-$name" --format '{{.CreatedAt}}|{{.Tag}}' \
      | { grep -v -e '|latest$' -e '|<none>$' -e "|$tag\$" || true; } \
      | sort -r | tail -n +3 | cut -d'|' -f2 \
      | while read -r old; do
          docker rmi "$registry/metro-$name:$old" >/dev/null 2>&1 || echo "deploy: metro-$name:$old could not be removed" >&2
        done
  done
}

free() { df -h --output=avail,pcent "${IMAGE_STORE:-/var/lib}" | tail -n 1 | xargs; }

prune_unused() {
  local agent=${REGISTRY:-ghcr.io/bonustrack}/metro-agent week old
  week=$(date -d '7 days ago' '+%Y-%m-%d %H:%M:%S')
  echo "deploy: the system disk has $(free) (free, used) before the unused images go"
  docker images "$agent" --format '{{.CreatedAt}}|{{.Tag}}' \
    | { grep -v -e '|latest$' -e '|<none>$' || true; } \
    | awk -F'|' -v week="$week" 'substr($1, 1, 19) < week { print $2 }' \
    | while read -r old; do
        [ -z "$(docker ps -aq --filter "ancestor=$agent:$old")" ] || continue
        docker rmi "$agent:$old" >/dev/null 2>&1 || echo "deploy: metro-agent:$old could not be removed" >&2
      done
  docker image prune -f | tail -n 1
  echo "deploy: the system disk has $(free) (free, used) after"
}

swap() {
  local new=$1-a old=$1-b
  if running "$1-a"; then new=$1-b old=$1-a; fi
  docker compose up -d --no-deps "$new"
  healthy "$new"
  sleep 10
  docker compose rm -sf "$old"
}

docker compose pull --quiet api-a mcp-a gateway-a web-a migrate
echo "deploy: migrating the database with $tag"
docker compose --profile migrate run --rm migrate
swap api
for service in mcp gateway; do
  for copy in a b; do
    docker compose up -d --no-deps "$service-$copy"
    healthy "$service-$copy"
  done
done
swap web
docker compose up -d --no-deps caddy
docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile
echo "deploy: $tag is live"
prune || echo "deploy: the old images stay, removing them failed" >&2
prune_unused || echo "deploy: the unused images stay, removing them failed" >&2
