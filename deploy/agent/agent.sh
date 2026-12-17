#!/usr/bin/env bash
set -euo pipefail

usage() {
  echo "usage: agent.sh start <name> <node name> <memory, for example 3g>" >&2
  echo "       agent.sh own <name>    (after copying a server's files in: give them to metro and agent)" >&2
  exit 2
}
action=${1:-}; name=${2:-}
image=${AGENT_IMAGE:-ghcr.io/bonustrack/metro-agent:latest}
domain=${AGENT_DOMAIN:-agents.metro.box}
caddy=${CADDY_CONTAINER:-metro-caddy-1}
sites=/etc/metro/agents
[[ $action =~ ^(start|own)$ ]] || usage
[[ $name =~ ^[a-z0-9][a-z0-9-]{0,30}$ ]] || { echo "agent: the name must be lowercase letters, digits and dashes" >&2; exit 2; }
[ "$(id -u)" = 0 ] || { echo "agent: run as root" >&2; exit 2; }
[[ $domain =~ ^[a-z0-9][a-z0-9.-]{1,100}[a-z0-9]$ ]] || { echo "agent: AGENT_DOMAIN does not look like a domain" >&2; exit 2; }
home=/srv/agents/$name

ids() { docker run --rm --entrypoint id "$image" -u "$1" | tr -d '\n'; printf ':'; docker run --rm --entrypoint id "$image" -g "$1"; }

seed() {
  docker run --rm --entrypoint tar "$image" -C "$2" -c . | tar -C "$home/$1" -x --skip-old-files
}

own() {
  chown -R "$(ids metro)" "$home/metro"
  chown -R "$(ids agent)" "$home/agent"
  chmod 711 "$home/metro" "$home/agent"
  [ ! -f "$home/cron/crontabs/agent" ] || chown "$(ids agent | cut -d: -f1)" "$home/cron/crontabs/agent"
  rm -f "$home/metro/.metro/runtime/runtime.json" "$home/agent/.metro/sdk-runner/runner.json"
}

port_of() {
  local port
  if [ -s "$home/port" ]; then cat "$home/port"; return; fi
  port=20001
  while grep -qsx "$port" /srv/agents/*/port || ss -Hltn "sport = :$port" | grep -q .; do port=$((port + 1)); done
  echo "$port" >"$home/port"
  echo "$port"
}

site() {
  install -d -m 755 "$sites"
  printf '%s {\n\treverse_proxy 127.0.0.1:%s {\n\t\tflush_interval -1\n\t}\n}\n' "$1" "$2" >"$sites/$name.caddy.tmp"
  mv "$sites/$name.caddy.tmp" "$sites/$name.caddy"
  if [ "$(docker inspect -f '{{.State.Running}}' "$caddy" 2>/dev/null)" = true ]; then
    docker exec "$caddy" caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
  else
    echo "agent: Caddy is not running yet; it serves https://$1 once it starts" >&2
  fi
}

if [ "$action" = own ]; then
  own
  echo "agent: $home belongs to metro and agent again"
  exit 0
fi

node=${3:-}; memory=${4:-}
[[ $node =~ ^metro-[a-z0-9-]{1,40}$ ]] || { echo "agent: the node name looks like metro-abc123" >&2; exit 2; }
[[ $memory =~ ^[0-9]+[mg]$ ]] || { echo "agent: the memory looks like 3g or 512m" >&2; exit 2; }
if [ "$(docker inspect -f '{{.State.Running}}' "agent-$name" 2>/dev/null)" = true ]; then
  echo "agent: agent-$name is running; stop it first (docker stop -t 60 agent-$name), then start it again" >&2
  exit 1
fi

fresh=no
[ -d "$home" ] || fresh=yes
install -d -m 700 "$home"
for dir in metro agent cron units; do install -d "$home/$dir"; done
seed units /etc/systemd/system
seed cron /var/spool/cron
[ "$fresh" = no ] || own
install -m 644 /run/systemd/resolve/resolv.conf "$home/resolv.conf"
address=$node.$domain
port=$(port_of)
printf 'https://%s\n' "$address" >"$home/public-url"
chmod 644 "$home/public-url"

docker rm "agent-$name" >/dev/null 2>&1 || true
docker run -d \
  --name "agent-$name" \
  --hostname "$node" \
  --runtime runsc-agent \
  --cap-add SYS_ADMIN --cap-add NET_ADMIN \
  --network agents \
  --publish "127.0.0.1:$port:8420" \
  --restart always \
  --memory "$memory" --memory-swap "$memory" \
  --tmpfs /run --tmpfs /run/lock \
  -v "$home/metro:/var/lib/metro" \
  -v "$home/agent:/home/agent" \
  -v "$home/cron:/var/spool/cron" \
  -v "$home/units:/etc/systemd/system" \
  -v "$home/resolv.conf:/etc/resolv.conf:ro" \
  -v "$home/public-url:/etc/metro-public-url:ro" \
  "$image" >/dev/null
site "$address" "$port"
echo "agent: agent-$name runs $image with $memory at https://$address (127.0.0.1:$port)"
