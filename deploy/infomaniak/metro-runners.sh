#!/usr/bin/env bash
set -euo pipefail

agent=${METRO_AGENT:-/usr/local/sbin/metro-agent}
runners=${RUNNER_REPO:-ghcr.io/bonustrack/metro-runner}
state=/run/metro-runners
[ "$(id -u)" = 0 ] || { echo "metro-runners: run as root" >&2; exit 2; }
install -d -m 700 "$state"
exec 9>"$state/.lock"
flock -n 9 || exit 0

wanted=()
changed=no

say() {
  [ "$(cat "$state/$1" 2>/dev/null || true)" != "$2" ] || return 0
  printf '%s\n' "$2" >"$state/$1"
  echo "metro-runners: $2"
}

keep() {
  local name=$1 version current failed
  [ "$(docker inspect -f '{{.State.Running}}' "agent-$name" 2>/dev/null)" = true ] || return 0
  if ! version=$(timeout 30 "$agent" version "$name" 2>&1); then
    say "$name" "$name has no CLI version to run: ${version##*$'\n'}"
    return 0
  fi
  wanted+=("$runners:$version")
  current=$(docker inspect -f '{{index .Config.Labels "org.opencontainers.image.version"}}' "runner-$name" 2>/dev/null) || current=none
  [ "$current" != "$version" ] || { rm -f "$state/$name"; return 0; }
  if ! timeout 20m docker pull --quiet "$runners:$version" >/dev/null 2>&1; then
    say "$name" "$runners:$version cannot be pulled for $name yet; trying again every minute"
    return 0
  fi
  if failed=$(timeout 5m "$agent" runner "$name" "$version" 2>&1 >/dev/null); then
    say "$name" "runner-$name runs $version (was $current)"
    changed=yes
  else
    say "$name" "runner-$name could not start $version: ${failed##*$'\n'}"
  fi
}

for home in /srv/agents/*/; do
  name=$(basename "$home")
  [[ $name =~ ^[a-z0-9][a-z0-9-]{0,30}$ ]] || continue
  [ -f "$home/runner-on" ] || continue
  keep "$name"
done

[ "$changed" = yes ] || exit 0
docker image ls --format '{{.Repository}}:{{.Tag}}' "$runners" | while read -r picture; do
  printf '%s\n' "${wanted[@]}" | grep -qxF -- "$picture" || docker image rm "$picture" >/dev/null 2>&1 || true
done
