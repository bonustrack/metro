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
wait_most=21600

say() {
  [ "$(cat "$state/$1" 2>/dev/null || true)" != "$2" ] || return 0
  printf '%s\n' "$2" >"$state/$1"
  echo "metro-runners: $2"
}

health() {
  local port
  port=$(docker port "agent-$1" 8420/tcp 2>/dev/null | head -n 1) || return 0
  [[ $port =~ ^127\.0\.0\.1:[0-9]{5}$ ]] || return 0
  curl -fsS -m 5 --max-filesize 4096 "http://$port/health" 2>/dev/null \
    | jq -r '[(.version | strings), (.working == true)] | select(length == 2) | "\(.[0]) \(.[1])"' 2>/dev/null || true
}

have() {
  docker image inspect "$runners:$1" >/dev/null 2>&1 || timeout 20m docker pull --quiet "$runners:$1" >/dev/null 2>&1
}

held() {
  local since=$state/$1.since
  [ -s "$since" ] || date +%s >"$since"
  [ $(($(date +%s) - $(cat "$since"))) -lt "$wait_most" ]
}

keep() {
  local name=$1 installed running working version current failed
  [ "$(docker inspect -f '{{.State.Running}}' "agent-$name" 2>/dev/null)" = true ] || return 0
  if ! installed=$(timeout 30 "$agent" version "$name" 2>&1); then
    say "$name" "$name has no CLI version to run: ${installed##*$'\n'}"
    return 0
  fi
  read -r running working <<<"$(health "$name")" || true
  current=$(docker inspect -f '{{index .Config.Labels "org.opencontainers.image.version"}}' "runner-$name" 2>/dev/null) || current=none
  wanted+=("$runners:$installed")
  version=$installed
  if [[ $running =~ ^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}-beta\.[0-9]{1,6}$ ]]; then
    version=$running
    wanted+=("$runners:$version")
  elif [ "$current" != none ]; then
    [ "$current" = "$installed" ] || say "$name" "$name does not say which version it runs, so runner-$name stays on $current for now"
    return 0
  fi
  [ "$installed" = "$version" ] || have "$installed" || true
  [ "$current" != "$version" ] || { rm -f "$state/$name" "$state/$name.since"; return 0; }
  if ! have "$version"; then
    say "$name" "$runners:$version cannot be pulled for $name yet; trying again every minute"
    return 0
  fi
  if [ "$current" != none ] && [ "$working" = true ] && held "$name"; then
    say "$name" "$name works in a chat, so runner-$name moves from $current to $version once it is quiet, 6 hours at most"
    return 0
  fi
  if failed=$(timeout 5m "$agent" runner "$name" "$version" 2>&1 >/dev/null); then
    say "$name" "runner-$name runs $version (was $current)"
    rm -f "$state/$name.since"
    changed=yes
  else
    wanted+=("$runners:$current")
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
in_use=$(docker ps -a --format '{{.Image}}')
mapfile -t -O "${#wanted[@]}" wanted <<<"$in_use"
docker image ls --format '{{.Repository}}:{{.Tag}}' "$runners" | while read -r picture; do
  printf '%s\n' "${wanted[@]}" | grep -qxF -- "$picture" || docker image rm "$picture" >/dev/null 2>&1 || true
done
